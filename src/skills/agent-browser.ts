import type { SkillDefinition } from './types';

const AGENT_BROWSER_SKILL: SkillDefinition = {
  name: 'agent-browser',
  category: 'support',
  description:
    'agent-browser CLI 专用手册：选定 CLI 后的探测、安装确认、隔离会话和操作命令。',
  slash: true,
  content: `---
name: agent-browser
category: support
description: agent-browser CLI 专用手册：选定 CLI 后的探测、安装确认、隔离会话和操作命令。
---

# agent-browser CLI

直接进入本手册时先加载 browser skill，已由其选中 CLI 时无需重复路由。遵循其 browser_verify 门控、权限、会话和证据协议。严禁未经用户确认静默安装。

## 探测（≤10 秒）
依次定位候选，实际执行 --version 成功才算命中，后续使用命中的路径。
1. \`command -v agent-browser\`（PATH）→ 候选，source=path
2. 插件配置 \`agentBrowser.binaryPath\` 显式指定且文件存在 → 候选，source=binary-path
3. \`npm ls -g agent-browser --depth=0\`（npm global）→ 候选，source=npm-global
4. 三级都无且确需安装 CLI（无合适替代或用户已指定） → 用 \`question\` 询问用户是否安装（**不得静默安装**；Chrome for Testing 体积大、Linux 还需系统依赖）：
   - 同意 → \`npm install -g agent-browser && agent-browser install\`；Linux 服务器/容器追加 \`agent-browser install --with-deps\`；完成后 \`agent-browser doctor\` 自检并读取结论
   - 拒绝 → 记录原因并按 browser 协议降级，不重复询问。
5. 已安装但行为异常 → \`agent-browser doctor --json\` 读取诊断；仍异常按 fail-open 降级并记录原因

## 目标绑定（先区分已有目标与新建会话）

- 用户指定已有会话或标签页：先只读确认目标和授权。确认能够安全附着后，复用原会话与标签页，先取快照核对状态；不得为初始化执行 open、刷新或重导航，不关闭借用会话。
- 无法安全附着或目标不唯一：停止并请求用户确认或恢复连接，不新建替代页面，不重放提交。
- 仅在没有指定已有目标且需要新页面时，新建任务专属隔离会话。每条命令使用同一 --session <id>，先 open <url>，再等待关键元素。结束仅用 agent-browser --session <id> close 关闭自建会话。

### 操作命令映射
| 目的 | 命令 |
|---|---|
| 就绪/导航等待 | \`wait --url <url>\`、\`wait --load domcontentloaded\`、\`wait <selector>\` |
| 页面结构 | \`snapshot\`（取 @eN refs）→ \`find role …\` / \`find label …\` 定位 |
| 交互实验 | \`click <ref>\` / \`fill <ref> <text>\` / \`hover <ref>\`；状态复核 \`wait --fn <js>\` 或再次 \`snapshot\` |
| 计算值核对 | \`get styles <sel>\` / \`get box <sel>\`（JSON，调用方直接消费） |
| 诊断 | \`console\` / \`errors\`（控制台消息与未捕获异常） |
| 环境模拟 | \`set viewport <w> <h>\` / \`set device <name>\` / \`set media dark\` |
| 取证截图 | \`screenshot <path>\`（全页 \`--full\`；带元素编号标注 \`--annotate\`）；多命令用 \`batch\` 合并 |
| 可选证据源 | \`a11y\`（axe-core 审计）、\`vitals\`（Web Vitals：LCP/CLS/INP） |

- 优先 \`--json\` 输出供程序化判断；多命令用 \`batch\` 合并（一次进程调用完成等待→操作→断言），减少上下文占用与进程启动开销。
- 选择器优先 snapshot 的 @eN refs，其次语义定位（\`find role …\`/\`find label …\`），最后才是 CSS 选择器。
- 不确定子命令是否存在时先 \`agent-browser --help\` 核对，不臆造命令。

### 验证场景 → 命令映射
| 场景 | 命令 |
|---|---|
| 渲染截图 | \`agent-browser screenshot <path>\`（全页 \`--full\`；带元素编号标注 \`--annotate\`） |
| 视觉像素 diff | \`agent-browser diff screenshot --baseline <基准图>\`（阈值 \`-t 0.2\`） |
| token 精确核对 | \`agent-browser get styles <sel>\` / \`get box <sel>\`（计算样式与包围盒） |
| 交互断言 | \`snapshot\`（取 @eN refs）→ \`click\`/\`fill\`/\`hover\` → \`wait --fn\` 或再次 \`snapshot\` 复核状态 |
`,
};

export { AGENT_BROWSER_SKILL };
