# opencode-oceanus 协作指南

## 项目定位

`opencode-oceanus` 是基于 OpenCode v2（2.0 正式版）插件 API 的 TypeScript/Bun 插件，当前包版本为 `1.4.3`。它注册 Oceanus 编排器、Sisyphus 六阶段工作流、专家 agents、内置 skills、工具、运行时 hooks、外部代码检索技能、TUI 入口、OpenCode Desktop GUI 设置页（contract 1.22）和自动更新能力。依赖 `@opencode/{plugin,schema}@2.6.4`（编译基线），运行期服务端入口只使用既有 API 并兼容旧宿主（2.0.10 … 2.5.1 实测；2.0 起宿主包族已迁 `@opencode/*` 新 scope；版本基线以 `docs/opencode-v2-compatibility.md` 为准）。

OpenCode 版本锁定、API 事实与验证边界集中记录在 [`docs/opencode-v2-compatibility.md`](docs/opencode-v2-compatibility.md)，变更 OpenCode 依赖或宿主 API 前必须先更新该文档。

## 代码地图

| 路径 | 职责 |
|---|---|
| `src/index.ts` | CLI 插件入口、`Plugin.define`、setup 阶段及 agent/skill/command/tool/hook/RPC 接线 |
| `src/tui.tsx` | TUI sidebar 插件入口与会话/模型展示 |
| `src/rpc.ts` | 桌面配置页服务端 RPC 契约（`opencode-oceanus`：snapshot/catalog/prompts/apply） |
| `src/gui/` | 桌面配置页服务端实现：`config-core.ts`（JSONC 校验/合并/局部编辑）、`config-store.ts`（两层路径/原子写/冲突）、`rpc-service.ts`（模型变体/运行时提示词/应用） |
| `gui/` | OpenCode Desktop GUI 插件文件夹：`plugin.toml`（contract 1.22，`capabilities=["server-rpc"]`）、`init.ts`（设置页与交互）、`config.ts`（前端纯逻辑）、`tsconfig.json` |
| `src/agents/` | 9 个 agent 定义、工厂与编排协议 |
| `src/skills/` | 12 个内置 skill：通用检索 `code-intelligence`、`opencode-oceanus`、6 个 Sisyphus 阶段、`oceanus-debugging`、视觉分析（`clipboard-image-observer`）与浏览器操作/验证（`browser` 统一入口、`agent-browser` CLI 手册） |
| `src/tools/` | 4 个核心工具（`ast_grep_search` / `ast_grep_replace` / `clipboard_image` / `oceanus_config_generate`） |
| `src/hooks/` | 工具输入输出、循环、敏感读取与规划文档保护、图片处理保护 |
| `src/config/` | Zod schema、配置加载、preset、默认值与路径、工具选择矩阵单一来源（`tool-matrix.ts`）、`model-catalog.ts`（实时模型目录与最新模型选取）、`vendor-blueprints.ts`（旧宿主回退 blueprint） |
| `src/runtime/` | 宿主桥接、setup 阶段编排（runOptionalStages）、workspace 解析与会话能力契约 |
| `src/review/` | Oracle 审查场景注册表与 graded 协议（scenes / protocol） |
| `src/smoke/` | ast-grep CLI 探测与 setup 接线 smoke 测试 |
| `src/browser/` | agent-browser 浏览器能力层：三级探测、确认门安装与 setup 接线（选择协议在 `browser` skill） |
| `src/update/` | npm 版本检查、OpenCode 安装上下文、staging 与原子更新 |
| `src/commands/` | 插件命令：`/preset`、`/git-commit`、`/ai-ratio`、`/oceanus-config` |
| `scripts/` | 构建产物和 skill 一致性验证 |
| `docs/` | 产品、运行时、CBM 与工作流说明 |
| `.oceanus/` | 媒体产物目录（`media/`）；SDD 开启时各阶段产物（spec/plan/progress/review）才写入对应子目录；全部子目录均被 gitignore，不入库 |

## Agent 与职责

- 主 agent：`oceanus`（默认 agent，颜色 `#0FFFFF`）、`sisyphus`（六阶段工作流）、`prometheus`（方案研究与规划，颜色 `#FF8A3D`，受限 primary）。
- 只读 subagent：`explorer`、`librarian`、`oracle`、`observer`。
- 写入/设计 subagent：`designer`、`fixer`。
- `observer` 默认启用，需要视觉模型，可经 `disabled_agents` 显式禁用；只读 subagent（`explorer` / `librarian` / `oracle` / `observer`）不写任何文件、不委派、不执行 task；调研结果在回复中按角色输出契约结构化返回并在会话内复用，不落盘。
- `prometheus` 是首个带显式受限权限的主 agent：写路径与 `skill` 全部 deny（产物纯回复交付、不落盘），`question` allow；不委派任何 subagent（`task`/`subagent` 沿用只读表整体 deny，全部研究自查——宿主 task 工具按裸 agent 名评估权限，前缀式资源级白名单 `task.explorer` 已实测永不匹配并移除，见 `docs/opencode-v2-compatibility.md`）；与 `oceanus`/`sisyphus`/`oracle` 同属 vendor preset 主力档（blueprint 固定分配主力模型；未配置 preset 时跟随会话模型，可用 `agents.prometheus.model` 单独指定）；用户显式 `agents.prometheus.permission` 会整体替换默认权限表（非合并）。
- 复杂任务遵循 `intake → discuss → plan → execute → review → finish`；执行配置由 Intake 前置的一次 question 单选执行预设确认：默认精简（推荐；SDD/TDD/Review 循环执行全关，前端 browser_verify 关）、质量增强（SDD/TDD/Review 循环执行开，前端且有能力时 browser_verify 开）、自定义（仅此时再展开逐项确认 SDD/TDD/Review 循环执行及前端 browser_verify，多工具浏览器渲染验证协议见 `browser` skill 与 `docs/agent-browser.md`）；**默认推荐全部关闭**；仅实现类任务批问，调研/查询/方案设计等非实现类任务跳过批问并按默认关闭记录（not_asked: non-implementation）；漏答回落默认精简并记录、不补问，Trivial 实现任务亦完成一次单选确认。Oracle 在 Review 阶段执行正式只读审查（graded：PASS/WARN/FAIL，BLOCKER 触发 Execute 回退）；consult/analysis 仅为按需 advisory，不构成门禁。Review 发现 BLOCKER 后按「Review 循环执行」开关分流：开启时自动修复并重新 Review（复审闭环最多 3 轮，通过才进入 Finish）；关闭（默认）时一次性修复全部 BLOCKER 并取得当前状态验证证据后直接进入 Finish，不重新 Review；UNCERTAIN 在任何模式下都阻塞并请求用户决策。

## 修改与协作边界

1. 先读取相关入口、配置、测试和现有文档，再决定修改范围；不要凭 README 推断源码事实。
2. 保持 TypeScript strict、ESM 和现有模块边界；公共 API、宿主 API、配置契约变更要检查调用方与类型。
3. 只读 agent 不得写文件、运行 shell 或委派；`designer` 负责用户可见的布局/交互，`fixer` 负责明确且有界的机械实现。
4. 共享工作区中并行任务必须拥有完全不重叠的文件范围；worker 不得 `git add`、commit、reset、切分支或改动声明范围外文件。
5. 当前工作区可能包含用户未提交改动。开始前和结束后都检查 `git status --short`，不要重排、恢复或覆盖无关 diff。
6. 不把 mock、类型检查、skip 或降级结果表述为真实 OpenCode Host 已验证；宿主能力不足时按 fail-open 口径记录。

## 常用验证

```bash
bun install
bun run typecheck
bun run typecheck:gui
bun test
bun run build
bun run check:dist
bun run check
```

文档-only 变更至少检查相对链接、文件范围和 `bun run typecheck`；CI 对 Markdown 和 `docs/**` 有路径忽略，不能单独依赖 CI 作为文档验收证据。桌面 GUI 变更还必须运行 `bun run typecheck:gui` 与 `bun run check`；真实 OpenCode Desktop GUI 宿主端到端不要用 mock 测试或类型检查替代。

## 重要文档

- [`README.md`](README.md)：安装、配置、功能概览；遇到与源码不一致时以源码、类型和锁文件为准。
- [`docs/opencode-v2-compatibility.md`](docs/opencode-v2-compatibility.md)：OpenCode v2（含 2.0 正式版）兼容矩阵与升级清单。
- [`docs/tooling-and-runtime.md`](docs/tooling-and-runtime.md)：工具与运行时保护。
- [`docs/codebase-memory-mcp.md`](docs/codebase-memory-mcp.md)：外部工具迁移与权限说明。
- [`docs/agent-browser.md`](docs/agent-browser.md)：浏览器验证（browser_verify）安装、配置、批问语义与降级。
- [`docs/prompt-workflow-review-2026-08.md`](docs/prompt-workflow-review-2026-08.md)：工作流审查记录。
- `.oceanus/spec/` / `.oceanus/plan/` / `.oceanus/review/`：SDD 开启时才生成的阶段产物目录（当前仓库实际仅存在 `media/`）；与 `progress/`、`media/` 一同被 gitignore，SDD 产物一律不入库；新增 SDD 文档前确认用户选择开启 SDD。
