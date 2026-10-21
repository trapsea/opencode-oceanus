# 基础设施域：MCP / Permission / Storage / VCS / Shell / WebSearch / Reference / Integration / AISDK / Experimental

> 版本基线：`@opencode/plugin@2.1.1` + schema 2.1.1（2026-10-21 复核；2.0.3 之后增量为 `PermissionDomain.assert`（2.0.29）、`Context.credential`（2.0.28）、`IntegrationDomain.connection.status`/`external`（2.0.20/2.0.25）、`VcsDefinition.init`（2.0.23），见 §2/§5/§6）
> 证据源：tarball `promise/{mcp,permission,storage,vcs,shell,websearch,reference,integration,aisdk}.d.ts`、根级 `storage.d.ts`、`vcs.d.ts`；schema `{mcp,permission,vcs,websearch,persistent-pty}.d.ts`。
> **beta-19242 变化**：`*Draft` 更名 `*Editor`（方法签名不变）；`Plugin.vcs` 字段移除，VCS 注册统一收口 `ctx.vcs.transform`；worktree 管理拆分到 `ctx.worktree`。

## 1. MCPDomain

```ts
interface MCPEditor {
  list(): readonly [string, DeepMutable<Mcp.ServerConfig>][]
  get(name: string): DeepMutable<Mcp.ServerConfig> | undefined
  set(name: string, config: Mcp.ServerConfig): void
  update(name: string, update: (config) => void): void
  remove(name: string): void
}
interface MCPDomain extends Pick<McpApi, "list"> {
  readonly transform: Transform<MCPEditor>
  readonly reload: () => Promise<void>
}
```

- beta-18230 为 `Omit<McpApi, "resource">`，beta-18721 收窄为 `Pick<McpApi, "list">`——插件 MCP 域只剩 list + transform + reload。
- 注入方式：`ctx.mcp.transform(d => d.set("my-mcp", config))` 后 `await ctx.mcp.reload()`。

### Mcp.ServerConfig（schema `mcp.d.ts`）

```ts
type ServerConfig =
  | LocalConfig:  { type: "local"; command: string[]; cwd?; environment?; disabled?; codemode?: boolean; timeout? }
  | RemoteConfig: { type: "remote"; url: string; headers?; oauth?: OAuthConfig | false; disabled?; codemode?: boolean; timeout? }
```

**`codemode?: boolean`（两分支均有）**：MCP server 整体可声明仅进 Code Mode catalog（同 Tool.Options.codemode 语义）。缺省 undefined 时进会话工具目录；`true` 限制为 Code Mode。

OAuth：`{ clientId, clientSecret, scope }`，支持 Dynamic Client Registration（RFC 7591）；CLI 侧 `opencode2 mcp auth/list/logout/debug <name>` 管理。

## 2. PermissionDomain

```ts
interface PermissionEvaluation {
  readonly sessionID: Session.ID
  readonly agent?: Agent.ID
  readonly action: string
  readonly resources: ReadonlyArray<string>
  readonly metadata?: Record<string, unknown>
  readonly source?: Permission.Source
  effect: Permission.Effect          // 可变："allow" | "deny" | "ask"
  message?: string                   // 可变
}
interface PermissionDomain = Pick<PermissionApi, "list" | "get" | "reply" | "rules"> & {
  readonly hook: Hooks<{ evaluate: PermissionEvaluation }>
}
```

- `hook("evaluate")` 在权限判定时触发，改写 `effect` 即可覆盖判定结果。
- **2.0 变化（beta-19507）**：Pick 集合新增 `"rules"`——插件可读取当前权限规则集（与会话级 `session.permissions` 配套，见 `06-session-and-events.md` §4）。
- 配置层权限面（官方 permissions 页）：action 键含 read/edit/glob/grep/bash/task/skill/webfetch/websearch/external_directory/lsp/question/doom_loop；细粒度对象语法（如 `bash: {"git *": "allow", "rm *": "deny"}`）；`--auto` 自动批准非 deny。
- `reply` 用于程序化回应挂起的权限请求（配合 `/api/permission/request` 路由）。
- **2.0.29 新增 `assert`（根级 `permission.d.ts`）**：

```ts
interface AssertInput {
  readonly sessionID: Session.ID
  readonly agent?: Agent.ID
  readonly action: string
  readonly resources: string[]
  readonly save?: string[]
  readonly metadata?: Record<string, unknown>
  readonly source?: { type: "tool"; messageID: string; id: string }
}
// PermissionDomain.assert(input: AssertInput): Promise<void>
```

评估会话权限规则，需批准时弹窗并等待回复：允许则 resolve；deny 或带反馈的拒绝以 `Tool.Error`（携带原因）reject；普通拒绝以“结束当前 step”的错误 reject——**必须 rethrow，不能当作工具输出返回**。本插件未调用（插件自身写配置发生在 setup/命令内），如需为插件发起的破坏性操作加确认门，可探测 `typeof ctx.permission.assert === "function"`。

## 3. StorageDomain（插件持久化）

```ts
interface StorageDomain {
  readonly get: (key: string) => Promise<Json | undefined>
  readonly set: (key: string, value: Json) => Promise<void>
  readonly remove: (key: string) => Promise<void>
  readonly scan: (options: StorageScanOptions) => Promise<StorageScanResult>
}
interface StorageScanOptions { prefix: string; after?: string; limit?: number }
interface StorageScanResult { entries: readonly { key: string; value: Json }[]; next?: string }
```

JSON 值 KV，`scan` 前缀分页遍历。存储位置与插件实例绑定（宿主数据目录）。TUI 侧另有独立 `Storage`（durable store / ephemeral memory 双轨，见 08）。

## 4. VcsDomain

```ts
interface VcsDomain extends Omit<VcsApi, "init"> {     // 2.0.23：域上不再暴露 init
  readonly transform: Transform<VcsEditor>
  readonly reload: () => Promise<void>
}
interface VcsEditor {
  add(definition: VcsDefinition): void
  readonly default: { get(): string | undefined; set(selection: string): void }
}
interface VcsDefinition {
  readonly id: string
  readonly name: string
  init?(input: VcsScope, { signal }): Promise<void>          // 2.0.23 新增：后端初始化（如创建仓库）
  info(input: VcsScope, { signal }): Promise<Vcs.Info>
  base?(input: VcsScope, { signal }): Promise<Vcs.Base | null>      // beta-18721 新增
  branches(input: VcsBranchesInput, { signal }): Promise<Vcs.BranchList>
  status(input: VcsScope, { signal }): Promise<readonly Vcs.FileStatus[]>
  diff(input: VcsDiffInput, { signal }): Promise<readonly FileDiff.Info[]>
}
interface VcsScope { directory; worktree; canonical; store? }
interface VcsDiffInput extends VcsScope { mode: Vcs.Mode; base?: string; context: number; maxOutputBytes: number }
```

- 插件可注册完整自定义 VCS 后端（经 `ctx.vcs.transform`；`Plugin.vcs: VcsDiscovery` 声明通道已于 beta-19242 移除）。
  - **beta-19242 变化**：根级 `vcs.d.ts`/`VcsDiscovery` 删除；`VcsDraft` 更名 `VcsEditor` 并新增 `default.get()/set()` 显式默认后端选择；worktree 管理拆分到新 `ctx.worktree: WorktreeDomain`（`WorktreeEditor.add(WorktreeDefinition)`，create/remove/list + AbortSignal；schema `worktree.d.ts` 的 `strategy`/`directory` 变 optional，`ListInput` 改为 `ListEntry { directory, type: "root"|"worktree" }`）。
- `diff` 的 `base?` 与 `base()` 方法为 beta-18721 新增（基准 ref 查询/对比）。
- HTTP 路由：`/api/vcs`、`/api/vcs/{base,branches,diff,status}`（实测存在）。

## 5. ShellDomain

```ts
interface ShellDomain {
  readonly hook: Hooks<{ "create.before": ShellCreateBefore }>
}
interface ShellCreateBefore {
  command: string                                    // 可变
  cwd: string                                        // 可变
  timeout: number                                    // 可变
  shell: string                                      // 可变
  env: Record<string, string | undefined>            // 可变
}
```

宿主执行 shell（shell 工具；beta 宿主名 bash）前触发；可改写命令、目录、超时与环境。

## 6. WebSearchDomain

```ts
interface WebSearchEditor {
  add(definition: WebSearchDefinition): void
  readonly default: { get(): string | false | undefined; set(selection: string | false): void }
}
interface WebSearchDefinition {
  readonly id: string
  readonly name: string
  execute(input: WebSearch.ProviderInput, { signal }): Promise<readonly WebSearch.Result[]>
}
interface WebSearchDomain extends WebSearchApi {
  readonly transform: Transform<WebSearchEditor>
  readonly reload: () => Promise<void>
}
```

注册自定义搜索 provider；`default.set(id | false)` 设默认或禁用搜索。HTTP 路由：`/api/websearch`、`/api/websearch/provider`。2.0 宿主内置 provider 见 `10-builtin-inventory.md`（exa/firecrawl/parallel/tavily/tinyfish 等 `opencode.websearch.*` builtin 插件；TinyFish 为 2.0.2 新增）。

## 7. ReferenceDomain

```ts
interface ReferenceEditor {
  add(name: string, source: ReferenceLocalSource | ReferenceGitSource): void
  remove(name: string): void
  list(): readonly (readonly [string, Source])[]
}
```

注册 `@别名` 文件引用：本地目录（`{ path }`）或 Git 仓库（`{ repository, branch? }`）。官方口径：别名不得含 `/`、空白、反斜杠逗号；Git 引用异步克隆；带 description 的 reference 自动进入 agent 上下文。

## 8. IntegrationDomain

```ts
interface IntegrationDomain extends Omit<IntegrationApi, "wellknown"> {
  readonly transform: Transform<IntegrationEditor>
  readonly reload: () => Promise<void>
  readonly connection: {
    readonly active: (integrationID: string) => Promise<ConnectionInfo | undefined>
    readonly resolve: (connection: ConnectionInfo) => Promise<Credential.Value | undefined>
    /** 2.0.25：上报连接运行时问题（如需要重新登录）；传 undefined 清除。 */
    readonly status: (input: {
      readonly integrationID: string
      readonly connection: ConnectionInfo
      readonly status: Connection.Status | undefined   // { status: "needs_auth"; message; url? }
    }) => Promise<void>
  }
}
```

`IntegrationEditor`：integration 增删改 + `method.update(IntegrationMethodRegistration)` 注册认证方法，四种：

| 方法 | 字段 |
|---|---|
| OAuth | `{ type: "oauth", id, label, form? }` + `authorize(answer) → { mode: "auto" \| "code", callback, url, instructions }` + `refresh?` |
| Command | `{ type: "command", id, label, command: string[] }` |
| Key | `{ type: "key", label?, form? }` |
| Env | `{ type: "env", names: string[] }` |
| External（2.0.20/2.0.25） | `{ type: "external", id, label, form? }`——凭证由 OpenCode 之外托管，仅保存引用；对应路由 `/api/integration/{id}/connect/external` |

## 9. AISDKDomain

```ts
interface AISDKDomain { readonly hook: ModelHooks<AISDKHooks> }
interface AISDKHooks {
  sdk:      { readonly model: Model.Info; readonly package: string; readonly options: Record<string, any>; sdk?: any }
  language: { readonly model: Model.Info; readonly sdk: any; readonly options: Record<string, any>; language?: LanguageModelV3 }
}
```

按 `package`（如 `@ai-sdk/openai`）拦截 SDK 装配：`sdk` hook 替换 SDK 实例，`language` hook 直接给出 `LanguageModelV3`（`@ai-sdk/provider`）。两者均接受 `ModelHookOptions.providerID` 限定。

## 10. Experimental

```ts
readonly experimental: {
  readonly terminal: Pick<OpenCodeClient["experimental"]["persistentPty"], "read">
}
```

持久 PTY 读取（beta-18721 新增）。PersistentPty schema 字段含 command/args/cwd/env/cols/data/cursor/checkpoint/exitCode/attachmentID 等。相关路由：`/api/experimental/persistent-pty/*`、`/api/experimental/integration/wellknown`、`/api/experimental/migration/v1`、`/api/experimental/session/:id/*`（实测存在）。

## 11. 版本兼容锚点（18230 → 2.0.3）

| 事实 | 状态 |
|---|---|
| MCPDomain 方法面 | 18721 收窄：`Omit<McpApi,"resource">` → `Pick<McpApi,"list">`；至 2.0.3 不变（2.0.3 实测 `ctx.mcp.transform/reload` 注册 CBM server → connected） |
| Mcp.ServerConfig.codemode | 两版均存在（optional boolean）；2.0.3 builtin `opencode.mcp.codemode.exclusion` 插件佐证机制延续 |
| PermissionDomain | beta-19507 新增 `rules` 读取；`evaluate` hook 结构不变 |
| VcsDiffInput.base / VcsDefinition.base | 18721 新增；VcsEditor.default beta-19242 新增 |
| WorktreeDomain | beta-19242 新增（从 vcs 拆出） |
| `VcsDefinition.init` / `VcsDomain` 移除 `init` | 2.0.23 |
| `Context.credential`（`activate`） | 2.0.28 新增；路由 `/api/credential/{id}/activate` |
| `IntegrationDomain.connection.status` + `ExternalMethod` | 2.0.20（schema `Connection.Status`）/ 2.0.25（plugin 写入 + external 方法） |
| `PermissionDomain.assert` | 2.0.29 新增；顶层 `config.policies` 同版本落地 |
| 其余域 | 至 2.1.1 无签名变化（归一化 diff，见 changelog） |
