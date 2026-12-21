# OpenCode v2 兼容性记录

## 适用范围

本文记录 `opencode-oceanus` 当前依赖和实际代码针对的 OpenCode v2 API。OpenCode 2 已发布正式版（`@opencode/*@2.0.x`）；本文同时记录 beta 锁定现状与 2.0 正式版实测结论。它不是对所有 OpenCode v2 版本的兼容承诺，也不从 build 号推断宿主应用版本号。

## 当前版本基线

| 项目 | 当前值 | 证据 |
|---|---|---|
| 插件包 | `opencode-oceanus@1.4.3` | `package.json:2-4` |
| OpenCode 插件 API | `@opencode/plugin@2.6.4`，精确锁定（编译基线；含 GUI contract 1.22 类型与 RPC 类型） | `package.json`、`bun.lock` |
| OpenCode schema | `@opencode/schema@2.6.4`，精确锁定 | `package.json`、`bun.lock` |
| OpenCode client（类型） | `@opencode/client@2.6.4`，显式 devDependency（`tui.tsx` 的 `SessionStatus` 类型消费） | `package.json`、`bun.lock` |
| 正式版包族 | npm `latest` 已核实为 `@opencode/{plugin,schema,client}@2.6.4`；本机服务端实测宿主为 **`opencode v2.5.1`**（隔离 `serve`，以 `dist` 目录加载插件：`/api/plugin` → `opencode-oceanus` active、`features={server:true,tui:true}`；RPC 实测见下） | npm registry / tarball；隔离 `opencode serve`（2026-12-19） |
| 桌面 GUI 宿主 | **OpenCode Desktop GUI 插件 contract 1.22**（`./gui-experimental` → `gui/plugin.toml` 文件夹格式；能力仅 `server-rpc`） | `@opencode/plugin@2.6.4` 的 `gui-experimental/plugin.schema.json` 与官方 GUI 插件文档；真实 Desktop 宿主端到端仍待复测 |
| 实测宿主 | `@opencode/cli@2.0.5`：升级前发布包在 `skill.transform` 报 `SchemaError: Missing key at ["path"]`，宿主将插件标为 `failed`；修复后在隔离 Host 加载本仓库 `dist`，`/api/plugin` 返回 `opencode-oceanus: active`（server+tui），`/api/skill` 返回全部 10 个 Oceanus skills，均有 `path`。`opencode v2.5.1` 另实测插件 active 与桌面配置 RPC（见下）。 | `~/.local/share/opencode/log/opencode.log`、隔离 `opencode serve` + `/api/{plugin,skill,rpc}`（2026-09-17、2026-12-19） |
| 2.0.3 → 2.0.5 类型面差异（对本插件） | `Skill.Info.location` → 必填 `path`【本插件受影响，已迁移】；`catalog` 拆为 `provider`/`model`、`Session.rename` → `update`、`Vcs.branches` → `Vcs.branch.list`、`PermissionDomain.rules` 移除、`websocket` → `transport`。其余均未被本插件消费。 | plugin/schema 2.0.3/2.0.5 tarball 全量 diff，见 [`../opencode2/versions/changelog.md`](../opencode2/versions/changelog.md) |
| 可选 peer | `@opentui/solid >=0.5.10`、`solid-js >=1.9.0`、`zod ^4.0.0`；前两者 optional。devDep 已随编译基线抬至 `@opentui/{core,solid}@^0.9.19`（类型编译用，运行期由宿主提供） | `package.json` |
| 构建目标 | Bun build，Node/ESM；OpenCode plugin、schema、OpenTUI 和 Solid 外部化；`jsonc-parser` 以 ESM 入口打包内联（避免 UMD 动态 require 在单文件产物中缺失） | `package.json` build 脚本、`src/gui/config-core.ts` |
| 入口 | 服务端 CLI `dist/index.js`，TUI `dist/tui.js`，Desktop GUI `gui/plugin.toml`（`exports["./gui-experimental"]`） | `package.json` exports、`gui/plugin.toml` |

锁定版本不是宿主版本号映射。升级时应同时检查 `package.json`、`bun.lock`、安装后的类型声明和真实 OpenCode Host，而不是只替换 beta 编号；**升 2.0 正式版需整体迁 `@opencode/*` 新 scope**（包坐标 + import 路径）。

## 1.4.1 → 1.4.2：Desktop GUI 重新读取配置按钮（2026-12-20）

- **新增顶部“重新读取配置”入口**：`gui/init.ts` 在配置范围工具条新增 `oceanus-reload` 按钮（文案“重新读取配置”），点击调用 `refreshAll` 重新读取用户/项目配置并刷新模型目录与运行时提示词；有未保存修改或忙碌时禁用，并给出原因提示。移除底部操作栏中重复的“重新读取”按钮，错误页的重试按钮继续保留。
- **测试**：`src/gui/gui-plugin.test.ts` 新增顶部按钮文案、可用状态以及点击后再次调用 `snapshot` RPC 的断言。
- **流程修复**：包含 `oceanus-discuss` 澄清流程的章节编号修正（`src/skills/oceanus-discuss.ts`）。
- **验证**：`bun run check` 通过（732 项测试、3404 次断言，类型检查、构建与 dist 校验通过）。

## 1.4.2 → 1.4.3：`/oceanus-config` 通过 models.dev API 解析最新模型（2026-12-21）

- **models.dev 实时目录**：`oceanus_config_generate` 在调用时请求 `https://models.dev/api.json`（`OCEANUS_MODELS_DEV_URL` 可覆盖），解析 `release_date` / `reasoning_options`（→ variants）/ `tool_call` / `status`，按 provider 自动选取最新主力 / 轻量模型并生成用户级 preset；`/oceanus-config` 指令只列当前可用厂商，不携带具体模型 ID，不再依赖 `src/config/vendor-blueprints.ts` 的固定模型 ID。
- **宿主模型目录合并**：通过 `ctx.model.list()` 限定当前可用 provider；对 `models.dev` 中未收录的自定义 provider（如 `company`）及宿主独有模型条目（如 fast 派生模型）回退宿主目录补齐。`models.dev` 不可用/超时时回退宿主目录；两者都不可用或旧宿主无此 API 时回退内置 blueprint（fail-open）。
- **模型字段解析**：真实 `Model.Info` 中 `id` 是可选择的模型标识（例如 `gpt-6.3-astra-fast`），`modelID` 可能是基础模型 ID（`gpt-6.3-astra`）；宿主目录解析以 `id` 优先，避免 fast 变体与基础模型被去重合并。按 `type`、`enabled`、`status`、`capabilities.tools` 过滤可用聊天模型。
- **显式模型覆盖**：`oceanus_config_generate` 支持可选 `primaryModel` / `lightModel`（`provider/model` 或当前厂商下模型 id）校验并覆盖自动选取结果；自定义 preset 名称可用显式模型创建。
- **GUI 设置页未变更**：`catalog` RPC 仍调用 `ctx.model.list()` 读取模型与 variants；本次仅影响命令与生成工具。
- **验证**：`bun run check` 通过（774 项测试、3617 次断言，类型检查、构建与 dist 校验通过）。

## 1.4.0 → 1.4.1：Desktop GUI 设置页输入框修复（2026-12-19）

- **修复设置页输入框无法点击/编辑**：`gui/init.ts` 中 `renderSettingsPage` 的 `view.Memo("oceanus-settings", memoVersion, ...)` 版本串此前只包含 `changed.Version()` 与状态字段，未纳入编辑器实例版本；宿主缓存命中时不会重渲染，导致焦点、选区或输入法状态变化无法生效。现把 9 个 `ctx.CreateEditor` 实例的 `editor.Version()` 纳入 `memoVersion`，并按 `@opencode/plugin@2.6.4` 的 `Editor` 类型契约（`Version()` 随文本、选区、输入法组合与焦点变化，同时注册宿主响应式依赖）使缓存正确失效。
- **测试**：`src/gui/gui-plugin.test.ts` 的模拟宿主 `Memo` 改为按 `version` 缓存，新增焦点/选区变化缓存失效断言与编辑器文本修改重渲染断言；`bun run check` 通过（732 项测试、3401 次断言）。

## 1.3.0 → 1.4.0：OpenCode Desktop GUI 与 2.6.4 基线（2026-12-19）

- **新增 OpenCode Desktop GUI 配置页**：`package.json` 增加 `exports["./gui-experimental"] = "./gui/plugin.toml"`、`files` 加入 `gui/`；`gui/plugin.toml` 使用官方新文件夹格式（`contract = "1.22"`、`entry = "init.ts"`、`capabilities = ["server-rpc"]`），不再使用已弃用的旧 Electron `.cjs` GUI bundle。
- **GUI 与服务端协作**：GUI 文件夹（`gui/init.ts`、`gui/config.ts`）通过 `Server.RpcAsync` 调用服务端插件 RPC（id `opencode-oceanus`，方法 `snapshot` / `catalog` / `prompts` / `apply`）；服务端 RPC 实现位于 `src/rpc.ts`、`src/gui/{config-core,config-store,rpc-service}.ts`。`src/index.ts` 新增可选 `gui-rpc` setup 阶段，仅在宿主存在 `ctx.rpc.register` 时注册并在 cleanup 时释放；旧宿主没有 `ctx.rpc` 时 fail-open 跳过，不影响 CLI/TUI。
- **JSONC 与预览/冲突语义**：`src/gui/config-core.ts` 复用 openchamber-oceanus 的字段语义、JSONC 局部编辑、预制/独立覆盖/工作流校验与 `assertFresh` 冲突检测；`config-store.ts` 以原子临时文件 + rename 写入、保留既有权限；`apply` 支持 `dryRun` 预览与真实保存。GUI 端不直接读写文件，因此不需要 `workspace-write` 或 `process` 能力。
- **模型变体与运行时提示词**：`catalog` 调用服务端 `ctx.model.list()`（过滤非 `chat` 模型，返回 `provider/model` 与 variants），`prompts` 调用服务端 `ctx.agent.list()` 返回 Oceanus 角色的当前 `system`；GUI 在打开模型/提示词页签时懒加载，失败时保留手动值并显示错误。
- **真实服务端 RPC 实证（`opencode v2.5.1`，隔离 `XDG_*` + `OPENCODE_SERVER_PASSWORD`）**：在临时项目 `/tmp/.../project` 与全局 `opencode.jsonc` 指向本仓库 `dist` 后，创建会话触发惰性加载完成，`/api/plugin?location[directory]=...` 返回 `opencode-oceanus` `state.status="active"`、`features={server:true,tui:true}`（共 109 条 inventory）；经真实 HTTP 调用 `POST /api/rpc/opencode-oceanus/{snapshot,catalog,prompts,apply}` 均返回 `{"output":{"ok":true,...}}`：`snapshot` 返回用户（含注释文本）与项目两层配置；`catalog` 返回当前模型目录与 variants；`prompts` 返回 `oceanus`/`oracle` 等当前 system 文本；`apply` 实际写入项目配置并保留注释（dryRun 不改文件）。另确认：没有 location 路由时 RPC 返回 `rpc.unavailable`，因此 GUI 在无项目目录时会显示错误提示（需打开项目会话）。
- **构建修正**：`jsonc-parser` 的 UMD 入口被 Bun 打包后遗留 `require("./impl/format")`（真实宿主加载报 `Cannot find module './impl/format'`）；改为导入 `jsonc-parser/lib/esm/main.js` 后单文件产物完整自包含，`verify:dist:*` 通过。
- **验证**：`bun run check` 通过（`tsc --noEmit`、`tsc --noEmit -p gui/tsconfig.json`、732 项 `bun test` 含新增 GUI/服务端/清单测试、`bun run build`、`verify:dist:auto-update`、`verify:dist:skills`）。此外通过模拟宿主执行 `gui/init.ts`（mock `@opencode/plugin`/`@opencode/ui` + 真实服务端 RPC handlers）覆盖加载、作用域切换、独立覆盖模型/变体/提示词预览保存、工作流特性/阶段/自定义阶段保存、预设新建/激活/删除与最终生效概览。
- **未验证/边界**：真实 OpenCode Desktop GUI 宿主（contract 1.22）加载 `gui/plugin.toml`、实际窗口渲染与交互未在本机复测；`@opencode/*@2.6.4` 对应新宿主上的 `opencode` 服务端运行也未复测（本机真实服务端为 2.5.1）。因此 GUI 部分不得表述为“真实 Desktop 已验证”；后续升级桌面端时应按 `opencode-desktop --plugin-index` / Settings → Extensions → Plugins 与设置页人工验收补证。
- **兼容策略**：服务端编译基线抬到 `@opencode/{plugin,schema}@2.6.4`，但运行期只使用旧宿主也存在的 API，新增能力（`ctx.rpc`、`ctx.model.list`、`ctx.agent.list`）全部经 `typeof` 检测；GUI 部分明确要求 Desktop contract 1.22 与同版本服务端插件（RPC 不可用时给出可操作错误）。

## 2.0.18 → 2.1.1 兼容性审查（2026-10-21）

- 宿主 OpenCode 已升级到 **`opencode v2.1.1`**（npm `@opencode/{plugin,schema,client}` `latest` 同为 2.1.1，2026-10-20 发布）。覆盖 2.0.19 … 2.0.32、2.1.0、2.1.1 共 15 个 `dist` 的逐版全量 diff（版本归属见 [`../opencode2/versions/changelog.md`](../opencode2/versions/changelog.md) 的矩阵）：**零 breaking、零必需适配**。
- plugin 侧区间内全部实质变化，均不在本插件消费面：
  - 2.0.20/2.0.25 `IntegrationDomain.connection.status` 与 `external` 方法（本插件不注册 integration）；
  - 2.0.22 `SessionDomain` 新增 `remove`/`compact`（新增能力，本插件未调用）；
  - 2.0.23 `Keymap.layer(factory)` 语义收紧与 `DialogSelect.search/actions`（本插件 TUI 只用 `ui.slot`，不注册 keymap/dialog）；
  - 2.0.25 `@opencode/plugin/runtime` 新导出 + `source.bun.js` 的 `provides()` 短路（宿主开始向插件注入 `@opencode/*` 运行时模块；本插件构建 external 的 `@opencode/plugin` 因此始终解析到宿主实现）；
  - 2.0.28 `Context.credential`、2.0.29 `PermissionDomain.assert`（可选新能力，本插件未调用）；
  - 2.1.0（官方 `Breaking changes`，PR #57260）provider 回放数据统一为 `native`：`SessionCompactionResult.providerState` → `native`、`SessionMessage.ProviderState` → `Native`、`providerContext` → `native.messages`、删除 `session.compacted` 事件、`Credential.Key.configuration` → `metadata`、compaction `recent` → `metadata.keepID`；同时 `SessionDomain` 新增 `list`、新增 `session.archived/unarchived`、事件 `data.sessionID` 统一位置。本插件 `src/` 对这些旧符号零命中，只读 `SessionHooks.prompt/retry`（形状未变）与自动更新触发事件名（全部仍存在），**无需改动**；
- schema 侧唯一**配置级 breaking** 是 2.0.25 `config.policies.action` 由 `"provider.use" | "permission"` 改为 `"provider.use" | "tool.use" | "integration.use"`；本插件不读写 policies，零命中。其余为新增字段（`headerTimeout`/`encoding`、`Model.Capabilities.temperature`、`Project.Time.archived`、`experimental.todo`、`session.archived/unarchived`）与 `model-compatibility` 拆分。
- 编译实证：本仓库全量 `src`（含 `tui.tsx`）在 `@opencode/{plugin,schema,client}@2.1.1` + `@opentui/solid@0.6.6` 下 `tsc --noEmit` 零错误；`bun test` 1006 pass / 0 fail；`bun run build` + `bun run check:dist` 通过。
- 运行时实证：本机 `opencode v2.1.1` 服务（`~/.local/state/opencode/service.json`，内联 password）实测——`/api/info` → `{"version":"2.1.1","capabilities":{"persistentPty":true}}`；`/api/plugin` → 90 条（89 builtin + 1 local），本插件 `state.status="active"`、`features={server:true,tui:true}`；`/api/agent` → 14（9 插件 + 5 内置，无 build/plan）；`/api/skill` → 12（10 插件 + 2 内置）；OpenAPI 119 条路径含 `POST /api/plugin/check` 与 `POST /api/plugin/update`（后者行为与 2.0.x 一致：targets 不在 inventory 时 400）。
- **TUI 侧栏显示问题（已修复，2026-10-21，两个独立原因）**：
  1. `tui.tsx` 把 `context.theme.text`（宿主 `ResolvedTheme` 里是**颜色 token 组** `{ base, muted, faint, action, ... }`，不是颜色值）直接传给 `<text fg>`，并使用不存在的 `theme.textMuted`。2.0.x 宿主时代侧栏可正常渲染（历史实测），但 **OpenTUI 0.6.6（宿主 2.1.1）在创建元素时因非法 `fg` 中断整棵面板子树**，症状是侧栏完全空白（同一产物、同一代码，仅宿主/OpenTUI 版本不同）。修复：新增 `resolveThemeText()` 显式取 `text.base`/`text.muted`，兼容旧扁平形状（`text` 直接是颜色），并拒绝把 token 组/非颜色对象当 `fg`；`tui.test.ts` 的主题桩改为宿主真实形状并新增 3 个回归用例。真实 `opencode v2.1.1` + tmux 端到端复测：侧栏正确渲染 `Oceanus / preset / 9 个 agent + 模型`。
  2. `renderPanel()` 曾用插件侧 solid 的 keyed `Show`（`dynamic()`）包裹整棵面板树；**`opencode v2.0.18` + OpenTUI 0.5.12 实测该 Show 被宿主渲染树消费为空子树**（静态构建同一 state 可正常渲染）。修复：渲染改为静态构建当前 state，刷新统一走宿主 slot 的 re-claim + `requestRender`，`observe` 把宿主 store 变化转成一次合并 flush；`bump`/`dynamic` 仅保留为兼容 API。修复后在 `opencode v2.1.1` 触发真实 run，`● sisyphus` 正常点亮并在结束后熄灭（验证刷新链路）。
- **旧宿主回归（2026-10-21，`opencode v2.0.18`）**：用本仓库按 2.1.1 编译的 `dist` 在隔离 `opencode v2.0.18` serve 上实测——`/api/info` 版本 2.0.18；创建会话后 `/api/agent` = 14（9 插件 + 5 内置，build/plan 已被插件隐藏）、`/api/skill` = 12、`/api/command` = 6；2.0.18 TUI 进程内 tmux 捕获侧栏完整渲染（标题 / preset / 9 行 agent + 模型）。结论：**当前产物运行期兼容 2.0.18 与 2.1.1**。
- 干净宿主实证（2026-10-21）：临时 `XDG_{STATE,DATA,CONFIG}_HOME` + 独立端口 `opencode2 serve`，全局 config 的 `plugins` 指向本仓库 `dist`。首次查询（插件尚未惰性加载）`/api/agent` = 7 且**含 `build`/`plan`**（复现 2.0.7 的纯内置观测，佐证 `draft.remove('build'/'plan')` 仍需保留）；创建会话触发加载后 `/api/agent` = 14（build/plan 已被插件隐藏）、`/api/skill` = 12、`/api/command` = 6（`init`/`review` + 本插件 4 命令），与主服务结论一致。该隔离模式下 `/api/plugin` inventory 返回空数组（宿主侧 inventory 未填充，内置项同样为空），因此以 agent/skill/command 注册面作为加载证据。
- 兼容策略（同时兼容旧宿主）：编译基线抬到 2.1.1，但**运行期只使用 2.0.x 已存在的 API**；所有可选能力继续用 `typeof`/可选链探测。2.0.25 之前宿主由自身模块图解析 `@opencode/*`，2.0.25 起经 `provides()` 注入，两条路径都不使用插件 `node_modules` 内的宿主包副本，因此同一产物可运行于 2.0.10 … 2.1.1 宿主。
- 依赖锁定决策：**升级并精确锁定 `@opencode/{plugin,schema}@2.1.1`**；新增显式 devDependency `@opencode/client@2.1.1`（此前经 `@opencode/plugin` 传递获得，属隐式依赖）；`@opentui/solid` devDep 抬至 `^0.6.6`，peer 下限保持 `>=0.5.10`。
- 未采纳项（有意）：`permission.assert`、`credential.activate`、`session.list/remove/compact`、`ui.model`、`/api/plugin/check`、`ToolContext.signal` 的取消转发（长任务工具接入 `AbortSignal`）均无当前产品需求，不引入；后续接入时按运行时探测/可选参数写，避免抬高最低宿主版本。

## 2.0.15 → 2.0.18 兼容性审查（2026-09-28）

- 宿主 OpenCode 已升级到 `opencode v2.0.18`（npm `@opencode/{plugin,schema}` latest 同为 2.0.18，2026-09-25 发布；该区间含 2.0.16/2.0.17/2.0.18 三个 stable）。四版 tarball dist 全量 diff + GitHub compare（三段：63/73/4 commits）结论：**零 breaking、零必需适配**。plugin 2.0.15→2.0.16 与 2.0.17→2.0.18 dist 逐字节全等（第 3、4 个连续零变化区间），2.0.16→2.0.17 唯一 plugin 新增为 TUI `ui.model` 域（#51101，`current()`/`variant.list()`/`variant.set()`；`src/tui.tsx` 未消费）；schema 仅 2.0.17 `Shell.Info` 新增 optional `signal`（#51145，本插件不消费，唯一 import `Tool` 未变）；client 2.0.16 增强 `ClientError` detail、2.0.17 新增 server 一次性配对 `pair`/`connect`（#50970，本插件仅类型消费 `SessionStatus`，声明未变）；2.0.18 无类型面变化。详见 [`../opencode2/versions/changelog.md`](../opencode2/versions/changelog.md)。
- 编译实证：全量 src（含 `tui.tsx`）在 `@opencode/{plugin,schema,client}@2.0.18` + `@opentui/{core,solid}@0.5.12` 下 `tsc --noEmit` 零错误（typescript 7.0.2，与项目 `^7.0.0` 同基线；临时目录验证，未改动本仓库依赖）。注意 plugin 2.0.17 起 peer `@opentui/*` 由 `>=0.5.10` 提升至 `>=0.5.12`，若升级锁定需同步抬本插件 peer/devDep 基线（当前 2.0.10 锁定无需改动）。
- 运行时实证：临时 XDG 目录 + `OPENCODE_CONFIG` 的 `plugin` 指向本仓库 **`dist` 目录** + 独立端口起隔离 `opencode serve`——`/api/plugin` 返回 `opencode-oceanus: active`（`features: {server: true, tui: true}`，local `dist/index.js`）；14 个 agent（oceanus 系 9 个全注册）、12 个 skill 全注册；setup 阶段 fail-open 路径正常（agent-browser 探测 available 0.26.0、auto_update 走到决策、CBM 未安装 fail-open）。另：当前 oceanus 会话本身运行于 2.0.18 宿主（会话内实测）。首查 `/api/plugin` 空快照的惰性加载时序复现，二次查询即得完整状态。TUI 侧栏进程内渲染端到端仍属未复测项（口径同前）。
- 依赖锁定决策：**维持 `@opencode/{plugin,schema}@2.0.10` 精确锁定**（2.0.18 无本插件必需的新能力）；plugin 包自 2.0.12 起零变化使升级锁定为可选维护动作，不阻塞交付。若升级，`@opentui/*` 基线需随 2.0.17 的 peer 提升一并抬到 `>=0.5.12`。

## 2.0.12 → 2.0.14 兼容性审查（2026-09-23）

- 宿主 OpenCode 已升级到 `opencode v2.0.14`（npm `@opencode/{plugin,schema}` latest 同为 2.0.14，2026-09-22 发布）。三版 tarball dist 全量 diff + GitHub compare（47 commits）结论：**plugin 2.0.12 → 2.0.14 dist 逐字节全等（GA 以来首个 plugin 零变化区间）**；schema/client 唯一类型变化为 2.0.13 的 `Connection.CredentialInfo` 新增 required `method: "key" | "oauth"`（#50267 浏览器 OAuth 登录），本插件对 schema 的唯一 import 是 `Tool` 类型、对 client 仅消费 `SessionStatus`（声明未变），零命中。详见 [`../opencode2/versions/changelog.md`](../opencode2/versions/changelog.md)。
- 编译实证：全量 src（含 `tui.tsx`）在 `@opencode/{plugin,schema,client}@2.0.14` 下 `tsc --noEmit` 零错误（typescript 7.0.2，与项目 `^7.0.0` 同基线；临时目录验证，未改动本仓库依赖）。
- 运行时实证（证据形态升级，补上 2.0.12 条目遗留的隔离 serve 缺口）：临时 XDG 目录 + 固定密码起隔离 `opencode serve`——`/api/plugin` 返回 `opencode-oceanus: active`（server+tui，local dist）；9 个 oceanus agents 全注册（prometheus `mode: primary`）；11 个 Oceanus skills 全注册；setup 阶段 fail-open 路径正常（agent-browser 探测、auto_update、CBM 预热）。另：当前 oceanus 会话本身运行于 2.0.14 宿主（会话内实测）。TUI 侧栏进程内渲染端到端仍属未复测项（口径同前）。首查 `/api/plugin` 空快照的惰性加载时序复现，二次查询即得完整状态。
- 宿主行为项：Console-managed policies 叠加层（#49729，不改变本地 `evaluate` 语义，启用环境的权限面只会更收紧）；subagent prompt cache 亲和共享（#50495，派发性能利好）；codemode 运行时大修仅影响 `codemode: true` 工具（本插件全部工具 `codemode: false`）。均无需插件改动。
- 依赖锁定决策：**维持 `@opencode/{plugin,schema}@2.0.10` 精确锁定**（2.0.14 无本插件必需的新能力）；plugin 包自 2.0.12 起零变化使未来升级风险趋近于零，升级锁定为可选维护动作，不阻塞交付。

## 2.0.14 → 2.0.15 兼容性审查（2026-09-24）

- 宿主 OpenCode 已升级到 `opencode v2.0.15`（npm `@opencode/{plugin,schema}` latest 同为 2.0.15，2026-09-23 发布）。三版 tarball dist 全量 diff + GitHub compare（42 commits / 250 文件）结论：**plugin 2.0.14 → 2.0.15 dist 逐字节全等（继 2.0.12→2.0.14 之后第二个连续零变化区间，仅 package.json 版本号与 `@opencode/*` 依赖/peer 跟随 bump）**；schema 两处变化为新增 durable 事件 `session.metadata.updated`（#50025，session metadata 由「创建时固化」升级为「运行时可更新」）与 `Project.Time` 新增 required `active: Int`（#50790，项目按近期活动排序）；client 类型面同源同步、`SessionStatus` 未变、`pty-handoff-*` chunk 重组为 `service-*`。均不在本插件消费面（`Tool`/`SessionStatus`/plugin 全域未变），零命中。详见 [`../opencode2/versions/changelog.md`](../opencode2/versions/changelog.md)。
- 编译实证：全量 src（含 `tui.tsx`）在 `@opencode/{plugin,schema,client}@2.0.15` 下 `tsc --noEmit` 零错误（typescript 7.0.2，与项目 `^7.0.0` 同基线；临时目录验证，未改动本仓库依赖）。
- 运行时实证：临时 XDG 目录 + `OPENCODE_CONFIG` 指向本仓库 `dist` + 独立端口起隔离 `opencode serve`——`/api/plugin` 返回 `opencode-oceanus: active`（server+tui，local dist）；14 个 agent（oceanus 系 9 个全注册）、12 个 skill 全注册；setup 阶段 fail-open 路径正常（agent-browser 探测 available、auto_update skipped、CBM 未安装 fail-open）。另：当前 oceanus 会话本身运行于 2.0.15 宿主（会话内实测）。首查 `/api/plugin` 空快照的惰性加载时序复现，二次查询即得完整状态。TUI 侧栏进程内渲染端到端仍属未复测项（口径同前）。
- 依赖锁定决策：**维持 `@opencode/{plugin,schema}@2.0.10` 精确锁定**（2.0.15 无本插件必需的新能力）；plugin 包自 2.0.12 起零变化使升级锁定为可选维护动作，不阻塞交付。

## 2.0.10 → 2.0.12 兼容性审查（2026-09-22）

- 宿主 OpenCode 已升级到 `opencode v2.0.12`（npm `@opencode/{plugin,schema}` latest 同为 2.0.12）。三版 tarball dist 全量 diff + GitHub compare 结论：**零 breaking**——plugin 包仅 3 处实质变化：2.0.11 `tui/context.d.ts` 的 `ToastOptions.sessionID`（optional，本插件 TUI 不消费 Toast）、2.0.12 promise 层 `ToolContext.signal: AbortSignal`（接收方字段 + Promise 工具取消转发修复，官方 #50190）、adapter 内部重命名（#50195，无形状变化）；schema 包 2.0.10 → 2.0.12 dist 全等。详见 [`../opencode2/versions/changelog.md`](../opencode2/versions/changelog.md)。
- 宿主行为项：2.0.11 起 session permissions 与工具快照同口径收窄 skill 与 MCP 发现（#50015）——对只读 subagent 与 prometheus deny 表是收紧方向的语义利好，无需改动。
- 实测证据形态更新：此前"真实 Host 尚待复测"的缺口已部分覆盖——本插件（按 `@opencode/*@2.0.10` 构建）在 `opencode v2.0.12` 宿主上会话内实测 active：oceanus 会话、subagent 派发（librarian）、shell/read 等工具调用正常（2026-09-22）。隔离 serve API 级复测与 TUI 渲染端到端仍待执行，相关结论维持"未验证"口径。
- 依赖锁定决策：**维持 `@opencode/{plugin,schema}@2.0.10` 精确锁定**（2.0.12 无本插件必需的新能力）；`ToolContext.signal` 协作取消可在未来接入长任务工具时随升级一并评估，升级锁定为可选维护动作，不阻塞交付。

## 2.0.7 → 2.0.10 兼容性审查（2026-09-20）

- `ToolEditor.list()` 是唯一 plugin 声明新增面；Oceanus 只通过 `ctx.tool.transform` 注册工具，不枚举宿主工具，**无需代码调整**。
- provider/model/agent 请求设置的 schema 收敛：`compaction` 由顶层 `{ mode: "local" } | { mode: "provider"; threshold? }` 改为 `settings.compaction: { type: "summary" } | { type: "native" }`，`transport` 同样迁入 `settings`。自定义 options 保留在 `request.settings`；采样参数改写入 agent `request.body`。OpenCode V2 官方文档注明 agent 请求覆盖当前不会随模型请求发送，因此不能将采样参数配置展示视为实际生效；需要生效时应在支持该参数的 provider/model/variant 层配置。`steps` 为 agent 顶层字段，会实际限制模型步骤。
- `@opencode/client` 的 `SessionStatus` 声明未变，`src/tui.tsx` 的类型消费安全；`EnsureTiming.attempts` 移除及 shell status 联合重排均未命中 Oceanus。
- 本次升级仅已完成静态兼容性审查。真实 `@opencode/cli@2.0.10` 中的插件加载、agent/skill/tool/hook 注册、更新桥接与 TUI sidebar 仍是交付前运行时复测项；不得将类型、mock 或构建通过表述为真实 Host 通过。

## 2026-09-20 审查修复记录

- `/preset` 会话模型切换的 `#variant` 解析修复：原先手工 `slice(slash+1)` 会把 `provider/model#variant` 字符串中的 `#variant` 误并入 model id；现统一经宿主 `Model.Ref.parse` 语义解析（`src/config/presets.ts` 的 `resolveSessionModelRef`），与 `src/agents/index.ts` 的配置解析口径一致，并补齐数组对象项 variant 与优先级语义的单测。
- 更正：`draft.remove('build'/'plan')` **保留**（此前记录称其为死代码）。2.0.7 观测显示纯内置状态下 `/api/agent` 可能重新出现 `build`/`plan`（见 [`../opencode2/10-builtin-inventory.md`](../opencode2/10-builtin-inventory.md)），该分支是面向旧宿主的防御性隐藏；2.1.1 实测无这两个 agent，执行时为空操作，无副作用。
- 配置 schema 补齐 `tools.clipboard_image` / `tools.oceanus_config_generate` 与 `hooks.image_materializer` / `hooks.image_error_hint`：此前结构化写法会被 `.strict()` 拒绝，进而使整份配置在 loader 侧失效回落全默认，与 hooks/tools 实际查询的键不一致（README 已先行文档化这些键）。
- preset-watcher 注册 cleanup 后 `hasCleanup` 置 true：无其他 cleanup 来源时 `runSetup` 也会向宿主返回 cleanup，卸载/重载时可释放 2s 轮询与 fs.watch。
- 文档台账同步：直接工具数为 5（非 9）、版本基线统一 2.0.10、`src/*.ts` 行号引用改为符号引用（行号随代码演进漂移，符号引用更稳定）。

## 已核实的 v2 API 约束

| API/行为 | 当前代码依赖或防御 | 证据与状态 |
|---|---|---|
| `Plugin.define({ id, setup })` | CLI 和 TUI 使用 v2 插件定义；`Plugin.tui` 字段已于 beta-18721 移除，CLI 不再声明，TUI 入口经 `exports["./tui"]` 结构性声明 | `src/index.ts`、`src/tui.tsx`（`Plugin.define` 声明处）；类型/mock 已验证 |
| `ctx.tool.transform` + `Tool.Options.codemode` | 4 个核心直接工具（`DIRECT_TOOL_NAMES`：`ast_grep_search` / `ast_grep_replace` / `clipboard_image` / `oceanus_config_generate`）在注册包装层注入 `codemode: false` 进入会话直接工具目录。宿主 registry 实证（beta-18230 二进制）：`codemode !== false`（含缺省）只进 Code Mode catalog，仅 `execute` JS 运行时内 `tools.<name>` 可调；subagent 不走该路径（实测回退宿主原生 `edit`）。宿主原生 write/webfetch/websearch 均显式 `codemode: false` | `src/tools/index.ts`（DIRECT_TOOL_NAMES 注入）、`docs/tooling-and-runtime.md`、`docs/codebase-memory-mcp.md`；运行中宿主二进制反编译 + fixer 工具目录实测已验证 |
| `ctx.agent.transform` + `ctx.agent.reload` | 通过 transform 注册/更新 agent，并在 preset 切换后 reload | `src/index.ts`（applyAgentDefinitions / mergeAgentPermissions）；类型/mock 已验证 |
| `Context.location` 已正式声明（beta-18721+） | 目录解析仍统一经 `resolvePluginDirectory`：`ctx.location.directory` → 旧 `ctx.directory` → `process.cwd()`；探测链降级为运行时防御，不因类型声明移除 | `src/runtime/host-adapter.ts`、`src/runtime/types.ts`、`src/index.ts`（runSetup 内 resolvePluginDirectory 接线）；宿主 beta-18743 复测 |
| `SkillEditor` 使用 `list/add/update/remove` | 注册 skill 只调用官方 `draft.add()`，不依赖未公开的 `source()`；2.0.5 的 skill `path` 使用绝对路径 | `src/index.ts`（skills 阶段 ctx.skill.transform）；类型/mock 已验证，真实 Host 复测待执行 |
| TUI `SlotClaim.render` 是 Solid 组件一次性挂载（beta-18721+ 宿主反编译） | 宿主 SlotHost 以 `createComponent(claim.render, props)` 挂载，仅随 claim 集合/slot input（sidebar 仅 `{sessionID}`）变化重执行；`renderer.requestRender()` 只调度重绘帧、不重跑组件函数。面板刷新改为 tick 信号 + keyed Show 整树重建：宿主插件运行时把 `solid-js`/`@opentui/solid` 别名到宿主共享实例，插件信号参与宿主 reactive graph；solid-js 不可用时 fail-open 回退 requestRender 模式。另注意裸 `solid-js` 在 node 条件下解析为无响应式的 server 构建，真实响应式在 `solid-js/dist/solid.js`（`@opentui/solid` 同款路径），运行时按"裸名优先（宿主别名）、子路径兜底"探测，每个候选经响应式自检（server 构建被拒）。2026-09-11 起新增宿主 store 驱动刷新（beta-prime observer）：在共享 graph 内以 effect 读 `context.data.session.*`（宿主 solid store）自动 bump，封死事件丢失/静默窗口的面板冻结——沙箱实验（复刻宿主 loader 重写加载真实 dist）实证对照组重建 0 次、实验组双向传播；`observe` 随实例能力 fail-open 缺省 | `src/tui.tsx`（`loadPanelReactivity`/`PanelReactivity`/wirePanel observer 注释）、`src/tui.test.ts`（beta-prime observer 用例）；宿主 beta-18743 二进制反编译（SlotHost `Zl(a.render, Use(s))`、模块别名表 `"solid-js":QJ`）+ solid 1.9.15 源码（keyed Show 要求 `child.length > 0`）+ 2026-09-11 沙箱实验（Bun onLoad 重写 + build.module 注入，真实 dist/tui.js）；真实 TUI 端到端未复测（实施后按 T4-③ 日志判定重写生效） |
| `SessionDomain` 未暴露 `active` | 任务运行时探测宿主能力，并在缺失时降级到可用 session/registry 信息 | `src/runtime/types.ts`（SessionLike 契约）、`docs/tooling-and-runtime.md`（session 能力降级段）；真实 Host 未完整验证 |
| agent model 是单个 `ModelRef` | 配置数组只取首项，不能假设 Agent.Info 接受模型数组 | `src/agents/index.ts`（getPrimaryModelFromOverride）；源码已验证 |
| `plugins` 与 TUI 配置 | CLI 和 TUI 是两个入口；配置字段/加载差异应以当前宿主文档和真实 Host 复测 | `README.md`（「TUI sidebar 配置」段）；这是 README 声明，仓库代码未独立验证 |
| `plugins` 本地路径必须是含 index 入口的目录（宿主 `0.0.0-beta-18721` 实测） | 配置条目指向目录时宿主在目录内解析 `index` 入口文件（`dist/` 目录含 `index.js` 可正常加载）；指向单文件报 WARN `configured plugin path must be a directory`，指向无 index 文件的目录报 WARN `configured plugin directory has no index entrypoint`，两种情况插件均被整体跳过、所有 agent 不注册 | 2026-08-31 实测：`~/.local/share/opencode/log/opencode.log` 服务日志 + `opencode2 api get "/api/agent?location[directory]=…"` 验证三种写法仅目录形式注册出 oceanus/sisyphus 全量 agent；README 安装示例已同步为 `dist` 目录写法 |
| permission 对象形式（资源级规则）经 `toPermissions` 转换 | `prometheus` 主 agent 权限已收敛（2026-09-10）：`task`/`subagent` 整体 `deny`（不委派任何 subagent，全部研究自查）+ `skill: 'deny'`、`question: 'allow'`；对象形式仅剩 `shell` 模式表（继承只读表）。**注册层真实宿主已验证（beta-19296，2026-09-10，隔离 serve 实例 + 工作区 dist）**：prometheus 以 `mode: primary` 注册、temperature 0.3、system prompt 注入正确；宿主接受资源级规则并按"基线在前、插件规则在后"合并；宿主内置 build/plan 被移除。**运行时评估已实锤（2026-09-10 真实会话）**：宿主 task 工具以裸 agent 名评估权限——宿主 `tool/task.ts` `ctx.ask({ permission: 'task', patterns: [params.subagent_type] })`，`evaluate` 走 `Wildcard.match(裸名, rule.pattern)`，前缀式 resource（`task.explorer`）永不匹配、findLast 命中 `{'*': 'deny'}`，旧白名单 fail-closed 全拒（真实会话报「@explorer 不可用（白名单中的目标在权限层实际不存在）」属实）；处置：移除对象形式白名单，收敛为整体 deny + prompt 自查纪律。**仍待验证**：`question`（插件自定义工具）在受限 primary 会话的阻塞行为 | `src/config/constants.ts`（`PROMETHEUS_PERMISSION`）、`src/index.ts`（`toPermissions` 资源级转换）、`src/agents/prometheus.ts`；隔离实例 API 验证记录见本行（验证用临时 serve 已清理，未触碰用户全局配置与共享服务） |

## 宿主 Windows shell 事实矩阵（2026-09-11 源码核实；2026-09-14 经 `@opencode/core@2.0.3` 复核）

以下事实来自宿主源码直接阅读（`packages/core/src/shell.ts`、`packages/opencode/src/tool/shell.ts`、`tool/shell/id.ts`、`tool/shell/prompt.ts`、`permission/arity.ts`、`permission/index.ts`、`packages/cli/src/services/daemon.ts`），是插件跨平台适配（Windows 兼容修复）的依据：

| 事实 | 宿主行为 | 插件适配 |
|---|---|---|
| shell 工具权限键 | beta 宿主恒为 `'bash'`（`tool/shell/id.ts` 注释预告 2.0 改名）；**2.0（beta-19507+）已落地改名 `'shell'`**（`@opencode/core@2.0.3` 源码：`name = "shell"`、`permission.assert({action: name})`；v1 配置迁移层 `normalizeAction2` 将 bash→shell、task→subagent、write/patch→edit） | 只读 shell 护栏 `shell` + `bash` 双键（两代宿主均有效键在表）；2026-09-11 修复 + 2026-09-14 注释主次更新 |
| Windows 实际 shell 选择 | `core/src/shell.ts:98-106,119`：默认按 `pwsh → powershell → Git Bash → COMSPEC(cmd)` 选择；可配置覆盖 | 提示词不再默认 Unix 语法；明确"实际 shell 以 shell 工具描述（beta 宿主为 bash 工具）中的 OS/Shell 标注为准"（`constants.ts` 文件操作规则、`oceanus-plan` 计数验证） |
| 工具描述按 shell 动态渲染 | `tool/shell/prompt.ts`：PowerShell/cmd 有专门 commandSection（含 PowerShell 5.1 无 `&&` 提示、cmd 用 `%VAR%`、here-string/临时文件提交 PR body）；`shell.txt:3` 注入 `OS/Shell/tmp` | 插件提示词与宿主描述冲突时以宿主为准；`git-commit` 指令改用 `-F` 临时文件规避 PowerShell/cmd 中文消息编码与引号问题 |
| 权限 pattern 生成 | `tool/shell.ts:392-410`：tree-sitter 解析命令，`BashArity.prefix` 取前缀 token（cmdlet/cmd/未知名取首 token），管道两侧 command 节点分别生成 pattern（不含 `\|`） | deny 表用动词式规则即可覆盖管道右侧（`Out-File *` 拦 `\| Out-File`）；git/npm/bun 子命令跨 shell 同名继续生效 |
| `Wildcard.match` 大小写语义 | `core/src/util/wildcard.ts:13`：win32 大小写不敏感（`si`），其余平台敏感（`s`） | PowerShell cmdlet 规则 PascalCase + 小写双写（覆盖非 win32 平台 pwsh 场景）；cmd 动词惯例小写单写 |
| 宿主自维护跨 shell 写动词集 | `tool/shell.ts:29-64`：`FILES`（含 PowerShell cmdlet）+ `CMD_FILES`（cmd 内置）用于 external_directory 询问 | 插件 deny 表动词清单对齐该集合的写入子集（只读 cmdlet 不拦） |
| 宿主 daemon 注册协议 | `packages/cli/src/services/daemon.ts:39-41`：`<state>/opencode/server.json`（`{id?,version?,url,pid}`，无 password）+ 同目录 `password` 文本文件 | `src/update/host-update.ts` 按 `server.json → service.json` 双候选探测，password 从 JSON 内联（旧）→ 独立文件（新）解析 |

评估链完整语义（修复依据）：`toPermissions`（`src/index.ts`）生成 v2 `{action, resource, effect}` → 宿主映射为 v1 `{permission: action, pattern: resource, action: effect}` → `evaluate(permission='bash', pattern, ruleset)` 走 `Wildcard.match('bash', rule.permission) && Wildcard.match(pattern, rule.pattern)`、findLast 后声明优先（`permission/index.ts:28-38`）。语义级回归测试见 `src/config/shell-permission.test.ts`（复刻宿主 wildcard/evaluate 语义，宿主升级时需同步复刻函数）。

## 2.0.3 适配记录（2026-09-14）

依赖与代码已全量迁移到 OpenCode 2.0 正式版（`@opencode/{plugin,schema}@2.0.3`）：

1. **依赖坐标迁移**：`@opencode-ai/{plugin,schema}@0.0.0-beta-18743` → `@opencode/{plugin,schema}@2.0.3`；`src/{index.ts, agents/index.ts, tui.tsx, runtime/types.ts}` 共 5 处 import 随迁（含 `@opencode-ai/client` → `@opencode/client`，transitive 依赖确认存在）；build `--external` 更新为 `@opencode/{plugin,schema}`；peer `@opentui/solid` 提升至 `>=0.5.10`（对齐 2.0.3 plugin peerDeps）。typecheck + 972 测试零错误——插件消费面与 2.0.3 类型完全兼容（`SessionContext.options` 合并等 breaking 面本插件未消费，explorer 全量盘点 + 编译双确认）。
2. **权限 action 键改名落地**（宿主源码 `@opencode/core@2.0.3` 核实 + 当前 2.0.3 会话工具目录实证）：shell 工具 `bash→shell`、subagent 工具 `task→subagent`、edit/write/patch 工具统一 action `edit`（v1 配置迁移层 `normalizeAction2` 同口径）。本插件权限表双写（bash+shell、task+subagent、edit+write+apply_patch）在两代宿主下语义均正确，无需改表——仅更新注释主次（2.0 起 `shell`/`subagent` 为有效键，`bash`/`task` 为 beta 兼容保留）。`evaluate` 语义（findLast + 双 wildcard + 默认 ask）与 `Wildcard.match`（win32 大小写不敏感）经 2.0.3 源码复核与 beta 逐字一致，`shell-permission.test.ts` 复刻仍准确。
3. **提示词与 hook 工具名对齐**：agents 提示词中"bash 工具"表述全部改为"shell 工具"（`constants.ts` ×2、`tool-matrix.ts`、`git-commit.ts`；2.0.3 会话工具目录实证工具名为 `shell`/`subagent`）。**三处按宿主工具名键控的 hook 表同步双名键控**（Oracle 审查发现，2026-09-14 修复）：`json-error-recovery` 排除清单 +`shell`、`tool-loop-guard` 豁免表 +`subagent`（写工具表 +`patch`）、`apply-patch` hook 改 `APPLY_PATCH_TOOLS` 集合（`apply_patch`+`patch` 双键；2.0.3 会话目录实证两者均未直接暴露，双键保守覆盖两代宿主）——与权限表既有双写策略同构。
4. **事件 wire 双形态确认**：`ctx.event.subscribe` 的 2.0.3 wire 为 `{id, created, type, location, data:{sessionID, parentID?}, durable}`（隔离 serve SSE 实测），beta 为 `properties.info`；`src/update/index.ts` 消费代码本就双形态兼容读取（`properties.info ?? data`），仅注释更新；测试两种形态均覆盖。
5. **配置发现**：项目配置 2.0.3 实测需 `opencode.jsonc`（`.json` 不被识别）；插件本地路径必须目录（单文件 beta-18721 与 2.0.3 双实测一致）；README 已按实测修正（含 TUI 配置段——`plugins` 指向 `dist` 目录即可双入口加载，`cli.json` 为官方 V2 文档口径的 CLI-only 配置文件）。**宿主惰性加载时序注记**：serve 进程对某 location 的插件加载是异步的——进程启动后立即发出的首个 API 请求可能返回"未加载快照"（agents 仅宿主内置、插件条目缺失）；稍候重查或二次查询即得完整状态（2026-09-14 反复实测确认，非插件缺陷；排查插件加载问题时勿以首查快照下结论）。

## 插件侧版本与运行时边界

- setup 阶段不从 `ctx.session` 读取当前会话 ID：该对象是 `SessionDomain` API 域，不是会话实例；真实父会话 ID 只在工具/事件上下文中使用。参见 `src/runtime/types.ts`。
- `session.wait({ sessionID })`（后台调研同步门禁依赖）：`SessionLike.wait?` 类型契约见 `src/runtime/types.ts`，出处为官方 v2 插件文档 `SessionContext.wait(input)`（等待会话空闲/结束）；prompt 层已带宿主不可用时的 fail-open 兜底（discuss/plan skill 阶段入口）。真实宿主端到端未实证，升级宿主时需复测。
- `session.active`、`interrupt` 等真实 Host 能力在普通 `bun test` 中没有真实宿主；相关 smoke 会 skip 或使用 mock，不等价于真实 Host 通过。参见 `README.md` 与 `src/smoke/` 下测试。
- 图片 `prompt` / `retry` hook 属于运行时能力：beta-18721+ 类型联合已正式覆盖 `prompt`/`retry`，注册仍保留运行时能力探测并 fail-open（类型声明不等于运行时保证）；`retry` 不可用不得影响 `prompt`。参见 `src/hooks/index.ts`（image hooks 注册段）与 `src/hooks/image-*.ts`。
- AST 工具依赖真实 ast-grep CLI；OpenCode Host 不会替插件安装该 CLI。参见 [`tooling-and-runtime.md`](tooling-and-runtime.md)。

## 验证分层

### 已验证

- package manifest、lockfile 与当前安装依赖的版本声明一致（以当前工作区实际文件为证据）。
- TypeScript 类型、mock context 注册契约、工具/Hook/skill 注册测试可在 `bun test` 中验证。
- 构建、声明文件与 dist skill 一致性可用 `bun run check` 和 `bun run check:dist` 验证。

### 未验证或需真实宿主复测

- 真实 Host 中 `session.active`、`interrupt`、skill draft 形态、CLI/TUI 加载字段的最终行为。
- 真实 Host 是否接受图片 `prompt` / `retry` hook 名称，以及 `/builtin/...` skill location 是否要求可直接访问的物理文件。
- 兼容链路（截至 2026-10-21）：beta-18743 类型面 → beta-19271 零 breaking → beta-19507/2.0.0（session hooks 重构，本插件未消费面）→ 2.0.3（隔离 serve 实测，2026-09-14）→ 2.0.10（tarball 静态审查，2026-09-20）→ 2.0.12（会话内实测插件 active，2026-09-22）→ 2.0.14（编译实证 + 隔离 serve API 级实测插件 active + 会话内实测，2026-09-23）→ 2.0.15（tarball 全量 diff + 编译实证 + 隔离 serve + 会话内实测，2026-09-24）→ 2.0.18（四版 tarball 全量 diff + 编译实证 + 隔离 serve（`dist` 目录，`server+tui`）+ 会话内实测，2026-09-28）→ 2.1.1（15 版逐版 tarball diff + 编译实证（plugin/schema/client 2.1.1 + opentui 0.6.6）+ `opencode v2.1.1` 真实服务端实测，2026-10-21）。**TUI 侧栏（`tui.js`）渲染已在 `opencode v2.0.18` 与 `v2.1.1` 双宿主进程内实测**（tmux 捕获：侧栏标题、preset、9 agent 行与模型名正常；2.1.1 另验证 running 标记刷新；见上方 2.0.18 → 2.1.1 审查）。**待复测**：图片 hook（`session.prompt` 附件物化）、`session.retry` 提示的端到端行为，以及 2.0.19–2.0.32 中间版本。

## 升级检查清单

1. 读取目标 OpenCode 版本的官方 API/类型声明，确认 `Plugin`, `Context`, `Agent.Info`, `SkillEditor`, `SessionDomain` 的变化（本库事实台账：[`../opencode2/`](../opencode2/README.md) 各分篇 + [`../opencode2/versions/changelog.md`](../opencode2/versions/changelog.md)）。
2. 升级到 2.0 正式版时**先迁包坐标**：`@opencode-ai/{plugin,schema}` → `@opencode/{plugin,schema}`（import 路径全量随迁；旧 scope 无 2.x 版本）。核对 plugin peerDeps 新增的 optional `@opencode/theme`/`@opentui/core`。
3. 若消费 session `context` hook：迁移 `generation`/`providerOptions` → `options`（beta-19507 起的 breaking，本插件当前未消费）。
4. 更新 `package.json` 与 `bun.lock`，确认 plugin 与 schema 版本配套，并记录确切版本，不写未经证实的宿主版本号。
5. 检查 `src/index.ts`、`src/tui.tsx`、`src/runtime/`、`src/agents/` 的兼容性探测与 fallback。
6. 运行 `bun run typecheck`、`bun test`、`bun run build`、`bun run check:dist`。
7. 在真实 OpenCode Host 安装构建产物，分别验证 CLI agent/skill/tool/hook、TUI sidebar、session 能力和 task reuse；将 skip、degraded、失败与通过分别记录。项目配置使用 `opencode.jsonc`（2.0.3 实测 `.json` 不被识别）。
8. 若 API 变化影响公共接线，先更新本文件和 [`AGENTS.md`](../AGENTS.md)，再提交实现变更；不要把 README 的旧表述当作升级依据。
