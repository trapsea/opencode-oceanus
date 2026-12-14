# 浏览器操作与验证（browser_verify）

[opencode-oceanus](../README.md) 的 `browser` Skill 统一处理普通操作与前端验收。它指导代理使用当前会话已有的工具，不注册 MCP、不连接私有服务，也不要求升级宿主。`agent-browser` Skill 只负责 CLI 命令。

## 如何选工具

| 目标 | 选择与前提 |
|---|---|
| 隔离验证本地应用 | 优先使用 [agent-browser](https://github.com/vercel-labs/agent-browser) 的任务专属会话；仅有 CLI 时也可独立使用。 |
| 使用本人已登录的浏览器 | 授权后使用 Browse MCP，加载 `browse:browse`，检查 `status.connected`。仅有 Browse 且满足断言时无需 CLI。 |
| 操作 OpenChamber 内嵌页面 | 需会话实际暴露 [browser.* 控制操作](https://github.com/openchamber/openchamber/blob/main/packages/sdk/API.md)，仅有预览面板不够。 |
| 操作 OpenCode Desktop 页面 | 需桌面附着并暴露 [tools.browser](https://cdn.jsdelivr.net/npm/@opencode/plugin-browser@2.4.2/README.md)，用明确的 `tabID` 操作。旧版不保证提供。 |
| 其他工具 | 检查公开签名、权限、连接和所需能力；能导航不表示能取证。 |

指定工具或页面优先。指定已有 CLI 会话时只读确认并复用目标，不重新打开网址；无法安全附着时停止并请求确认，不能另开页面冒充。操作链固定工具与标签页，断连不重放提交，仅清理自建资源。真实登录、二次验证和付款确认交用户处理。

普通调试无需执行配置，不能替代交付验收。前端实现任务才询问 `browser_verify`，默认关闭。`agentBrowser.enabled=false` 时跳过 CLI、自动选工具与验收批问，记录 `not_available: disabled-by-config`；用户明确要求其他工具做普通操作时仍可按权限使用。`binaryPath`、`version`、`autoInstall` 只作用于 CLI。

## 前端范围判定（frontend_scope）

Intake 在批问前识别（≤10 秒），结果写入 `intake_report.frontend_scope`：

- **信号**（任一命中即涉前端）：`tech_context` 含前端框架/构建（React/Vue/Svelte/Next/Vite 等）；需求关键词含 UI/页面/组件/样式/布局/动效/交互/还原/设计稿；存在设计稿图片附件。
- **取值**：`ui-pixel`（像素敏感还原/品牌视觉，对应 observer L4）| `ui-standard`（常规页面/组件，对应 L3）| `interaction`（交互逻辑为主）| `none`（非前端）。
- 拿不准一律判涉前端（保守让批问项出现），默认推荐仍为关闭，由用户决定。

## 工作流融入点（browser_verify=on 时）

| 阶段 | 注入动作 |
|---|---|
| **Intake** | 能力探测登记（仅探测不安装）+ 前端范围判定 + 第四项批问 |
| **Plan** | 写明目标、所需能力、操作、预期状态和证据路径。 |
| **Execute** | 交互后重新取快照；子代理不能共享目标时由主会话取证。 |
| **Review** | CLI 记录命令和退出码；MCP/宿主记录调用、返回状态，退出码不适用。均附实测断言、时间与代码状态。 |
| **Finish** | 只读汇总。 |

截图只保存到获准且 observer 可读的位置。路径不可读、仅返回内联图片或不能执行所需像素比较时，逐项记录 `browser_verify: degraded`，不冒充通过；必需证据缺口按 `UNCERTAIN` 处理。实际断言不符则判失败。

## 安装（仅 CLI）

**推荐手动安装**（一次到位）：

```bash
npm install -g agent-browser
agent-browser install            # 下载 Chrome for Testing（首次）
# Linux 服务器/容器：
agent-browser install --with-deps
agent-browser doctor             # 自检
```

也可用 Homebrew（`brew install agent-browser`）或 Cargo。详见 [官方 README](https://github.com/vercel-labs/agent-browser)。

**自动安装**（显式 opt-in）：配置 `agentBrowser.autoInstall=true` 后，setup 探测缺失时自动执行上述安装（detached，不阻塞启动）。默认 `false`——npm 安装与 Chrome 下载体积大，需显式授权。运行时确需 CLI 且缺失时，agent 会经 `question` 确认后引导安装，**不存在静默安装**。

## 配置

用户级 `~/.config/opencode/opencode-oceanus.jsonc` 或项目级 `.opencode/opencode-oceanus.jsonc`：

```jsonc
{
  "agentBrowser": {
    "enabled": true,        // 能力总开关（默认 true）；false 时批问不出现第四项
    "autoInstall": false,   // 探测缺失时自动安装（默认 false，需显式授权）
    "version": "1.9.0",     // npm 安装时锁定版本（缺省 latest）
    "binaryPath": "/usr/local/bin/agent-browser" // 自带二进制（探测第 2 级）
  }
}
```

未知字段会被 `.strict()` schema 拒绝。默认值见 `src/config/utils.ts` 的 `DEFAULT_AGENT_BROWSER_CONFIG`。截图落盘目录由 browser skill 优先选用 `<workspace>/.oceanus/media/browser/<task-id>/`，不作为可配置项暴露。

## `src/browser/` 模块

- `detect.ts`：`detectAgentBrowser()` 三级探测（PATH → 配置 binaryPath → npm global 经 `npm ls -g` + `npm prefix -g` 推导 bin 并实际执行 `--version` 验证）；可选 `doctor --json` 健康检查，失败不推翻 available（fail-open）。只读、spawn 可注入、测试不触碰真实进程。
- `install.ts`：`installAgentBrowser()` 确认门 fail-closed（无 `confirm` 或返回 false 一律 `user_declined`）；两段安装（`npm install -g agent-browser[@version]` → `agent-browser install [--with-deps]`）；结构化错误码 `user_declined | npm_install_failed | chrome_install_failed | doctor_failed`。
- setup 接线：`src/index.ts` 的 `browser` 阶段在 `agentBrowser.enabled` 时后台探测（fail-open 只记日志）；`autoInstall=true` 视为显式授权，安装 detached 执行。运行时 agent 按 skill 文案自行探测，不依赖 setup 结果。

## 与 observer / L5 验收的关系

- 视觉核对仍走 `@observer`（主 Agent 不读原图）：渲染截图以绝对路径委派 observer，L5 验收复用当初分析设计稿的 observer 会话做基准图 vs 渲染截图比对。
- 像素 diff（`agent-browser diff screenshot --baseline`）与 observer 视觉 diff 互补：像素 diff 抗语义漂移、视觉模型抗渲染环境噪声；结论冲突以 observer 为准并记录像素 diff 数值。
- token 级核对（`get styles` 计算值）主 Agent 直接消费 JSON：颜色 ΔE ≤ 3、字号/间距/圆角 ±1px 视为一致；与 L4 估读值冲突以实测为准。

## 已知边界

- 渲染验证需要可达的目标 URL：需要本地服务时等待关键元素就绪，仅关闭自己启动的服务。
- CLI 在 headless Linux/CI 环境依赖 `agent-browser install --with-deps` 的系统库安装成功率，失败按 fail-open 降级，不阻塞任务。
- **启动开销**：能力默认 `enabled=true`，插件 setup 时后台探测（PATH 未命中时最多 3 个子进程，npm 命令冷启动可达数百毫秒）；detached 执行不阻塞启动，介意可用 `agentBrowser.enabled=false` 关闭能力层。
- **Windows**：npm global 的 `.cmd` shim 在无 shell 的 spawn 下能否执行未经真机验证；失败仅表现为探测落空并 fail-open 降级（不崩溃）。Windows 用户建议配置 `agentBrowser.binaryPath` 指向实际可执行文件以确保探测命中。
- 浏览器验证是 real-surface 证据的**补充**，不替代单元测试/typecheck；循环预算沿用既有 ≤3 轮约定。
- 截图优先落盘 `<workspace>/.oceanus/media/browser/<task-id>/`，对齐 image-materializer 的 `.oceanus/media/` 约定。
