# 注册类域：Agent / Skill / Command / Provider / Model

> 版本基线：`@opencode/plugin@2.1.1` + `@opencode/schema@2.1.1`（2026-10-21 复核；`AgentDomain`/`SkillDomain`/`CommandDomain`/`provider`/`model` 在 2.0.5 → 2.1.1 区间无签名变化）。
> **2.0.3 → 2.0.5 破坏性变化**：`Skill.Info.location` 重命名为必填 `path`；`catalog` 域移除并拆为独立 `provider`/`model` 域。`SkillEditor` 的 `list/get/add/update/remove` 方法不变。
> 证据源：2.0.3/2.0.5 tarball `promise/{context,skill}.d.ts`、schema `skill.d.ts` 全量 diff；官方 V2 plugins/skills 页。

## 1. AgentDomain

```ts
interface AgentEditor {
  list(): readonly DeepMutable<Agent.Info>[]
  get(id: string): DeepMutable<Agent.Info> | undefined
  default(id: string | undefined): void        // 设置默认 agent
  update(id: string, update: (agent: DeepMutable<Agent.Info>) => void): void
  remove(id: string): void
}
interface AgentDomain extends AgentApi {
  readonly transform: Transform<AgentEditor>
  readonly reload: () => Promise<void>
}
```

注意：AgentEditor **没有 `add()`**——插件注册 agent 的方式是 `update(id, ...)` 一个尚不存在的 id 时创建（upsert 语义；官方 V2 文档同口径"插件不能新增 agent，只能修改/移除/设默认"，实测 upsert 注册有效，本仓库与 2.0.3 宿主均以此注册 9 agent）。宿主先加载配置文件/markdown agent，插件经 transform 补充或改写；改完调用 `reload()` 生效。

### Agent.Info（schema `agent.d.ts`）

```ts
interface Info {
  id: Agent.ID
  name: Agent.Name
  model?: { id: Model.ID; providerID: Provider.ID; variant?: Model.VariantID }  // 单个 ModelRef，非数组
  request: {
    settings: Record<string, any>   // 模型参数（temperature 等）
    headers: Record<string, string>
    body: Record<string, any>
  }
  system?: string                   // 系统提示词
  description?: string
  mode: "subagent" | "primary" | "all"
  hidden: boolean
  color?: string                    // TUI 显示色
  steps?: number                    // 最大迭代步数
  permissions: Array<{ action: string; resource: string; effect: "allow" | "deny" | "ask" }>
}
```

默认值：`mode: "primary"`、`hidden: false`、`request: {settings:{}, headers:{}, body:{}}`。

**适配注意**：`model` 是单个 ModelRef；配置中的模型数组只能取首项。权限为 `action/resource/effect` 三元组数组（`resource` 支持 glob 模式，如 `task` 子代理调用控制——官方 agents 页口径，与 schema 一致）。

## 2. SkillDomain

```ts
interface SkillEditor {
  list(): readonly DeepMutable<Skill.Info>[]
  get(id: string): DeepMutable<Skill.Info> | undefined
  add(skill: Skill.Info): void
  update(id: string, update: (skill: DeepMutable<Skill.Info>) => void): void
  remove(id: string): void
}
interface SkillDomain extends SkillApi {
  readonly transform: Transform<SkillEditor>
  readonly reload: () => Promise<void>
}
```

### Skill.Info（schema `skill.d.ts`）

```ts
interface Info {
  id: Skill.ID
  name: Skill.Name                 // 官方约束：1-64 字符，小写字母数字+连字符
  description?: string             // 1-1024 字符（官方）
  slash?: boolean                  // 是否注册为 /命令
  autoinvoke?: boolean
  path: AbsolutePath               // skill 内容文件的绝对路径（宿主按需读取）
  content: string                  // SKILL.md 正文内容
}
```

- 插件注册 skill：`draft.add({ id, name, description, content, path, ... })`，**不要依赖未公开的 `source()`**。2.0.5 不再接受 `location`：缺少 `path` 会令宿主报 `SchemaError: Missing key at ["path"]` 并禁用该插件。
- skill 通过宿主 `skill` 工具暴露给 agent；`slash: true` 的 skill 同时出现在命令目录（实测宿主 command 列表中 skill 与 command 混排）。
- 文件系统 skill 目录：`.opencode/skills/<name>/SKILL.md`（frontmatter：name/description/license/compatibility/metadata）；宿主兼容 `.claude/`、`.agents/` 路径（官方 skills 页）。
- 变更事件：`skill.updated`（schema skill.d.ts Event）。

## 3. CommandDomain

```ts
interface CommandInvocation {
  readonly sessionID: Session.ID
  readonly prompt: PromptInput.Prompt       // 可变：构造发送给会话的提示词
  readonly delivery: SessionInbox.Delivery  // 投递方式
}
interface CommandDefinition {
  readonly name: string
  readonly description?: string
  readonly execute: (input: CommandInvocation) => Promise<void>
}
interface CommandEditor { add(definition: CommandDefinition): void }
interface CommandDomain extends Pick<CommandApi, "list"> {
  readonly transform: Transform<CommandEditor>
  readonly reload: () => Promise<void>
}
```

- 命令执行 = 往 session 投递 prompt：在 `execute` 内组装 `input.prompt` 与 `input.delivery`（官方 v1 文档的 `$ARGUMENTS`/`$1`/`!`shell``/`@file` 模板语法属于 **markdown 命令文件**机制，位于 `.opencode/commands/*.md`，与插件命令并行，不适用于 `CommandDraft`）。
- 官方 commands 页 frontmatter（description/agent/model/subtask）同样属于 markdown 命令文件口径。

## 4. ProviderDomain / ModelDomain（2.0.5 起由 `catalog` 拆分）

```ts
interface ProviderRecord {
  readonly provider: Provider.Info
  readonly models: ReadonlyMap<string, Model.Info>
  readonly sourceConnection?: ConnectionInfo   // 该清单来源的连接（如 OAuth 账户）
}
interface ProviderEditor {
  list(): readonly ProviderRecord[]              // 含未激活 provider
  get(providerID: string): ProviderRecord | undefined
  add(input: { info: Provider.Info; models: readonly Model.Info[]; sourceConnection?: ConnectionInfo }): void
  update(providerID: string, update: (provider: DeepMutable<Provider.Info>) => void): void
  remove(providerID: string): void
  readonly models: {
    set(providerID: string, models: readonly Model.Info[]): void
    update(providerID: string, modelID: string, update: (model: DeepMutable<Model.Info>) => void): void
    remove(providerID: string, modelID: string): void
  }
}
interface ProviderDomain extends ProviderApi {
  readonly transform: Transform<ProviderEditor>
  readonly reload: () => Promise<void>
}

interface ModelEditor {
  list(providerID?: string): readonly DeepMutable<Model.Info>[]   // 含被前序 transform 禁用的模型
  get(providerID: string, modelID: string): DeepMutable<Model.Info> | undefined
  update(providerID: string, modelID: string, update: (model: DeepMutable<Model.Info>) => void): void
  remove(providerID: string, modelID: string): void
  readonly default: {
    get(): { providerID: string; modelID: string } | undefined
    set(providerID: string, modelID: string): void
  }
  /** 不可变的 provider 输入（含未激活模板），位于 model transform 之前。 */
  readonly provider: {
    list(): readonly ProviderRecord[]
    get(providerID: string): ProviderRecord | undefined
  }
}
interface ModelDomain extends ModelApi {
  readonly transform: Transform<ModelEditor>
  readonly reload: () => Promise<void>
}
```

- 用途：改写/隐藏 provider 与 model 元数据（名称、上下文限制、能力位）、设置默认模型。
- **2.0.5 breaking**：旧 `Context.catalog` / `CatalogEditor` 已不存在；迁移为 `ctx.provider` 与 `ctx.model` 两个独立域（本仓库 `03-plugin-context.md` 速查表同步）。
- `Model.Capabilities` 在 2.0.31 新增可选 `temperature`（模型是否接受采样温度）；`Model.Compatibility` 于 2.0.28 拆到 `model-compatibility`（`cacheFormat`/`supportsThinkingBlockBinding`/`supportsEffortUpdates` 等）。
- 本插件不修改 provider/model 目录，只用 `Model.Ref.parse` 解析 `provider/model#variant`（`Model.Ref` 结构自 2.0.3 至 2.1.1 未变）。

## 5. 版本兼容锚点

| 事实 | 状态 |
|---|---|
| AgentEditor / SkillEditor / CommandEditor | beta-19242 由 `*Draft` 更名（签名不变）；至 2.1.1 无进一步变化 |
| `catalog` → `provider` + `model` | 2.0.5 breaking；`ProviderEditor.add`/`models.*` 为 2.0.5 形态，至 2.1.1 未变 |
| AgentEditor 无 `add`，`update` 对不存在 id 为 upsert | beta 时代即如此；2.0.3 实测本仓库 9 agent 全量注册成功 |
| Agent.Info（mode/steps/hidden/permissions） | 2.0.22 起 `request.settings` 增 `headerTimeout`/`encoding`，`chunkTimeout` 支持 `false` |
| Skill.Info | 无变化（prompt 附件中的 skills 数组新增 optional `text` 字段，属消费侧）；官方 V2 口径 skill 含 `autoinvoke` |
| markdown agent/command 文件机制 | 官方文档口径，类型层无直接体现；2.0.3 内置命令经 `opencode.command` builtin 插件组织 |
