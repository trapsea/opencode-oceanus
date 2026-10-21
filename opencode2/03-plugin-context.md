# Plugin Context 域速查

> 版本基线：`@opencode/plugin@2.1.1`（2026-10-21 复核；2.0.3 之后的域面增量为 `credential`、`provider`/`model`（由 `catalog` 拆分）、`SessionDomain` 扩容与 `PermissionDomain.assert`，均见 §3 与 `versions/changelog.md`）
> 证据源：npm tarball 类型声明全量（2.0.3）；`Registration` 原语见 `dist/promise/registration.d.ts`。
> 命名注意：beta-19242 起 `*Draft` 全部更名 `*Editor`（方法签名不变）；下表已用 Editor 命名。

## 1. Context 全貌

```ts
export interface Context {
  readonly app: App                                   // { name, version, channel }
  readonly location: Location.Info                    // 项目位置（含 directory）
  readonly options: PluginOptions                     // 插件自定义配置（Record<string, any>）
  readonly agent: AgentDomain
  readonly aisdk: AISDKDomain
  readonly command: CommandDomain
  readonly credential: { activate(...): Promise<unknown> }   // 2.0.28 新增（Pick<CredentialApi, "activate">）
  readonly event: EventDomain
  readonly experimental: { terminal: ... }            // persistentPty read（实验）
  readonly integration: IntegrationDomain
  readonly mcp: MCPDomain
  readonly generate: GenerateApi                      // 直接生成能力
  readonly model: ModelDomain                         // 2.0.5 起由 catalog 拆分
  readonly permission: PermissionDomain
  readonly plugin: Pick<PluginApi, "list">            // beta-19242 收窄
  readonly provider: ProviderDomain                   // 2.0.5 起由 catalog 拆分
  readonly reference: ReferenceDomain
  readonly rpc: RpcDomain                             // beta-18721 新增
  readonly session: SessionDomain
  readonly shell: ShellDomain
  readonly skill: SkillDomain
  readonly storage: StorageDomain
  readonly tool: ToolDomain
  readonly vcs: VcsDomain
  readonly websearch: WebSearchDomain
  readonly worktree: WorktreeDomain                   // beta-19242 新增
}
```

## 2. 注册原语（`registration.d.ts`）

```ts
interface Registration { dispose(): Promise<void> }

// transform：一次性修改某域的 draft（add/update/remove 等），返回 Registration
type Transform<Input> = (cb: (input: Input) => void) => Promise<Registration>

// hook：订阅事件型回调
type Hooks<Spec> = <N extends keyof Spec>(name: N, cb: (input: Spec[N]) => Promise<void> | void) => Promise<Registration>

// ModelHooks：仅当 hook 输入含 model 字段（如 model.request/sdk/language）才接受第三参
type ModelHooks<Spec> = <N extends keyof Spec>(
  name: N, cb: (input: Spec[N]) => Promise<void> | void,
  options?: Spec[N] extends { readonly model: unknown } ? ModelHookOptions : never
) => Promise<Registration>

interface ModelHookOptions { providerID?: string }    // 限定单一 provider
```

## 3. 域速查表

| 域 | 能力 | Editor / Hook | reload | 详见 |
|---|---|---|---|---|
| `agent` | 增删改 agent、设默认 | `AgentEditor`：`list/get/default(id)/update(id,fn)/remove(id)` | ✅ | 04 |
| `skill` | 注册 skill | `SkillEditor`：`list/get/add(Skill.Info)/update(id,fn)/remove(id)` | ✅ | 04 |
| `command` | 注册 slash 命令 | `CommandEditor`：`add({name, description?, execute})`；执行收 `CommandInvocation{sessionID, prompt: PromptInput.Prompt, delivery: SessionInbox.Delivery}`（官方 V2 文档：delivery 含 `"steer"|"queue"`） | ✅ | 04 |
| `provider` | provider 目录与覆盖 | `ProviderEditor`：`list/get/update/remove` + 模板/连接（2.0.5 起独立域） | ✅ | 04 |
| `model` | model 目录与默认模型 | `ModelEditor`：`list(providerID?)/get/update/remove` + `default.{get,set}` + `provider.{list,get}` | ✅ | 04 |
| `tool` | 注册/改写工具 + 工具 hook | `ToolEditor`：`list/get/add/update(id,fn)/remove(id)` + `namespace(Tool.Namespace)`（beta-19242 新增）；`hook("execute.before"/"execute.after")` | ✅ | 05 |
| `session` | 会话操作 + 会话 hook | `Pick<SessionApi, "list"/"create"/"get"/"remove"/"switchAgent"/"switchModel"/"prompt"/"generate"/"command"/"compact"/"synthetic"/"interrupt"/"update"/"move"/"wait"/"context">`（`remove`/`compact` 为 2.0.22 新增，`list` 为 2.1.0 新增）+ `hook`：`prompt/context/compaction/generate/title/model.request/http.request/http.response/experimental.ws.*/retry` | — | 06 |
| `event` | 全局事件订阅 | `Pick<EventApi, "subscribe">` | — | 06 |
| `rpc` | 注册 RPC 端口（server↔TUI 通信） | `register(definition, handlers)` → `{dispose, events.emit}` | — | 06 |
| `generate` | 直接调 LLM 生成 | `GenerateApi` | — | 06 |
| `mcp` | 注入 MCP server 配置 | `MCPEditor`：`list/get/set(name,config)/update/remove`；`Pick<McpApi,"list">` | ✅ | 07 |
| `permission` | 权限决策 hook | `hook("evaluate")`；`Pick<PermissionApi,"list"/"get"/"reply"/"rules">`（`rules` 为 beta-19507 新增）；`assert(AssertInput)` 为 2.0.29 新增（评估+必要时弹窗等待） | — | 07 |
| `storage` | 插件持久化 KV | `get/set/remove/scan`（JSON 值） | — | 07 |
| `vcs` | git 集成 | `VcsEditor`：`info/status/diff/branches/base?` + `add(VcsDefinition)/default.{get,set}`；`VcsDefinition.init?` 为 2.0.23 新增（域上不再暴露 `init`） | ✅ | 07 |
| `shell` | shell 执行 hook | `hook("create.before")`：改写 command/cwd/timeout/shell/env | — | 07 |
| `websearch` | 注册搜索 provider | `WebSearchEditor`：`add({id,name,execute})`、`default.{get,set}`（`set(false)` 禁用） | ✅ | 07 |
| `reference` | 注册文件引用别名 | `ReferenceEditor`：`add(name, local/git source)/remove/list` | ✅ | 07 |
| `integration` | 第三方集成（OAuth/key/env/command/external） | `IntegrationEditor` + `method.update(IntegrationMethodRegistration)`、`connection.{active,resolve,status}`（`status` 2.0.25；`external` 方法 2.0.25） | ✅ | 07 |
| `aisdk` | AI SDK 适配 hook | `ModelHooks<AISDKHooks>`：`sdk`（换 SDK 实例）、`language`（换 LanguageModelV3） | — | 07 |
| `worktree` | 自定义 worktree 策略 | `WorktreeEditor.add(WorktreeDefinition)`（create/remove/list + AbortSignal）；后注册者成为默认 | — | 07 |
| `plugin` | 插件自身 | `Pick<PluginApi, "list">`（beta-19242 收窄：不能经 ctx 安装/更新插件） | — | 02 |
| `credential` | 凭证激活 | `Pick<CredentialApi, "activate">`（2.0.28） | — | 07 |
| `experimental` | 实验能力 | `terminal`：`OpenCodeClient["experimental"]["persistentPty"]` 的 `read` | — | 07 |

## 4. 域的四种形态

1. **Transform 型**（agent/skill/command/catalog/tool/mcp/reference/websearch/integration）：`transform(draft => {...})` 一次性改 draft，多数配 `reload()` 让宿主重载该域。
2. **Hook 型**（session/permission/shell/aisdk）：`hook(name, cb)` 订阅可变输入（hook 输入对象中的非 readonly 字段可改写以影响宿主行为，如 `SessionRetry.decision`）。
3. **直接 API 型**（session/generate/event/storage/rpc/plugin）：`Pick<...Api>` 子集直接调用。
4. **混合型**（tool/mcp/catalog 等）同时具备 transform + hook/reload。

## 5. 版本兼容锚点（beta-18230 → 2.0.3）

| 事实 | 状态 |
|---|---|
| `Context.location` | beta-18721 正式声明（18230 未声明，需探测） |
| `Context.rpc` / `Context.experimental.terminal` | beta-18721 新增 |
| `Context.worktree` | beta-19242 新增（worktree 策略注册从 vcs 域拆出） |
| `Context.plugin` | beta-19242 收窄为 `Pick<PluginApi, "list">` |
| `PermissionDomain.rules` | beta-19507（GA 线）新增 |
| `ModelHooks` 第三参约束 | beta-18721 收紧：仅含 `model` 字段的 hook 接受 `ModelHookOptions` |
| `Context.credential` | 2.0.28 新增（`Pick<CredentialApi, "activate">`） |
| `PermissionDomain.assert` | 2.0.29 新增（`AssertInput` 见根级 `permission.d.ts`） |
| `catalog` → `provider` + `model` | 2.0.5 breaking（旧 `catalog` 域名不再存在） |
| 其余域结构 | beta-18721 → 2.1.1 无签名变化（`SessionDomain` Pick 集合扩为 2.1.0 形态） |
