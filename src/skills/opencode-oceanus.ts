import type { SkillDefinition } from './types';

/** Oceanus 配置与 preset 使用说明，由插件运行时注入。 */
const OPENCODE_OCEANUS_SKILL: SkillDefinition = {
  name: 'opencode-oceanus',
  category: 'configuration',
  description:
    '配置 Oceanus agent 和 preset，了解配置优先级，并使用 /preset 选择 agent preset。',
  slash: true,
  content: `---
name: opencode-oceanus
category: configuration
description: 配置 Oceanus agent 和 preset，了解配置优先级，并使用 /preset 选择 agent preset。
---

# opencode-oceanus 配置

## 配置文件

Oceanus 只读取自己的配置文件（JSONC，也支持 JSON）：

- 用户级：\`~/.config/opencode/opencode-oceanus.jsonc\`
- 项目级：\`.opencode/opencode-oceanus.jsonc\`

项目级配置覆盖用户级配置；项目配置适合固定当前项目的 agent 行为。

顶层可配置字段：

- \`preset\`：当前使用的 preset 名称。
- \`presets\`：preset 名称到 agent 配置覆盖对象的映射。
- \`agents\`：按 agent 名称配置的显式覆盖。
- \`disabled_agents\`：禁用的 agent 名称（\`oceanus\` 受保护，不能禁用）。
- \`disabled_tools\`：禁用的工具名称数组。
- \`workflow\`：Sisyphus 工作流配置，独立于 preset：
  - \`features\`：\`sdd\`、\`tdd\`、\`review_loop\`、\`browser_verify\` 的三态开关 \`ask\`（缺省，逐任务询问）、\`on\`（强制开启不询问）、\`off\`（关闭且不注入相关规则）。
  - \`stages\`：有序阶段列表；内置阶段为 \`intake\`、\`discuss\`、\`plan\`、\`execute\`、\`review\`、\`finish\`，可任意删减、重排；自定义阶段写为 \`{ "id", "name", "description?", "instructions", "output?" }\`，第一版由 Sisyphus 执行。
  - 缺省或删除 \`workflow\` 时保持六阶段与全部 \`ask\`。项目级 \`workflow\` 会覆盖用户级同名字段。
  - 运行时会把解析后的阶段顺序与特性状态注入 Sisyphus、阶段 Skill 与 Oracle 提示词；关闭特性时同时移除对应规则段落。

## 优先级与合并

配置按以下顺序合并，越靠后优先级越高：

1. 用户级配置；
2. 项目级配置（同名 \`agents\` 与 \`presets\` 递归合并）；
3. \`presets[preset]\` 作为当前 preset 的 agent 配置基础；
4. 显式 \`agents\` 覆盖 preset，同一 agent 的同一字段以显式配置为准。

如果 \`preset\` 不存在于 \`presets\`，插件会警告并仅使用显式 \`agents\`。项目级 \`preset\` 会覆盖用户级选择。

Agent 覆盖支持 \`model\`、\`steps\`、\`request.body.temperature\`、\`variant\`、\`prompt\`、\`promptContract\`、\`orchestratorPrompt\`、\`displayName\`、\`description\`、\`color\`、\`options\` 和 \`permission\` 等字段。

\`prompt\` 默认整段替换 \`system\`；\`promptContract\` 仅与 \`prompt\` 配合且对 subagent 生效：\`'none'\`（缺省）保持整段替换，\`'core'\` 在自定义 \`prompt\` 后追加最小返回契约与阻塞协议，主 agent 忽略该字段。

## OpenCode v2 限制

\`skills\` 和 \`mcps\` 虽然被 Oceanus schema 接受，但当前 OpenCode v2 的 \`Agent.Info\` 没有对应的直接字段，因此不会映射到 agent，并会输出警告。它们也不会替代插件注入的 \`sisyphus-*\` skills。

## 使用 /preset

\`/preset\` 是 TUI 插件提供的斜杠命令（与内建 \`/models\` 同一通道），不经过模型，不会创建新的 LLM turn。

- \`/preset\`：列出当前 preset 与可用 preset 列表（synthetic 回执，不触发 LLM turn）。
- \`/preset <name>\`：切换到指定 preset。

生效语义：切换会把 preset 名称原子写入用户级配置顶层 \`preset\`（保留其它字段），并且**立即生效**——当前会话模型同步切换，agent registry 立即重建，后续 subagent 直接使用新模型；无需重启 OpenCode。仅正在执行中的 subagent 不受影响（沿用启动时的模型），下一次委派即用新配置。
`,
};

export { OPENCODE_OCEANUS_SKILL };
