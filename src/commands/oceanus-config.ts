import type { CommandDefinition, CommandInvocation } from './types';
import {
  describeVendorBlueprint,
  listVendorBlueprints,
  type VendorBlueprint,
} from '../config/vendor-blueprints';
import {
  loadLiveModelCatalog,
  type LiveModelCatalog,
  type ModelCatalogLoader,
  type ModelListProvider,
} from '../config/model-catalog';

/**
 * `/oceanus-config` server command（v2 命令通道，模式同 /git-commit）。
 *
 * 对话式配置生成：把「识别当前 OpenCode 可用模型 → 确认厂商/模型 →
 * 逐个生成 preset → 可选激活」的工作流指令注入当前会话并触发 LLM turn。
 * 写入动作由 oceanus_config_generate 工具确定性完成，不让 LLM 手写 JSON。
 */
export interface OceanusConfigCommandHandlers {
  /** 注入用户消息并触发 LLM turn。 */
  prompt: (sessionID: string, text: string, delivery: 'steer' | 'queue') => Promise<void>;
  /** 无 LLM turn 的降级回执。 */
  reply: (sessionID: string, text: string) => Promise<void>;
  /**
   * 可选：加载实时模型目录（通常由入口组合 models.dev API 与宿主
   * `ctx.model.list()` 注入）。提供时 `/oceanus-config` 按当前可用厂商
   * 生成；缺失或读取失败时回退内置厂商 blueprint。
   */
  loadCatalog?: ModelCatalogLoader;
  /**
   * 兼容旧调用：仅提供宿主模型目录查询。需要 models.dev 实时目录时
   * 使用 `loadCatalog`，或直接调用 `loadLiveModelCatalog`。
   */
  listModels?: ModelListProvider;
}

/**
 * 默认初始化厂商集合顺序：即维护者当前配置文件中的厂商组合。
 * 实时模型目录可用时，仅生成其中当前实际可用的厂商；都不可用时使用
 * 当前检测到的全部厂商。其余厂商仍可通过补充要求显式指定生成。
 */
export const DEFAULT_INIT_VENDORS: readonly string[] = [
  'zai',
  'openai',
  'deepseek',
  'ollama-cloud',
  'opencode-go',
];

/** 默认激活的 preset（维护者当前配置）。 */
export const DEFAULT_ACTIVE_PRESET = 'zai';

export interface LiveVendorSelection {
  /** 按 DEFAULT_INIT_VENDORS 顺序命中的当前可用厂商。 */
  defaultVendors: string[];
  /** 当前可用但不在默认集合中的厂商。 */
  extraVendors: string[];
  /** 推荐激活的 preset（zai 可用时优先 zai，否则默认集合首个）。 */
  recommendedPreset: string;
  /** 展示顺序：默认集合在前，其余厂商在后。 */
  orderedVendors: VendorBlueprint[];
}

/** 从实时模型目录中挑出默认初始化集合、额外厂商与推荐激活项。 */
export function selectLiveVendorSet(catalog: LiveModelCatalog): LiveVendorSelection {
  const byName = new Map(catalog.vendors.map((vendor) => [vendor.name, vendor] as const));
  const defaults = DEFAULT_INIT_VENDORS.filter((name) => byName.has(name));
  const defaultVendors = defaults.length > 0 ? [...defaults] : catalog.vendors.map((vendor) => vendor.name);
  const defaultSet = new Set(defaultVendors);
  const extraVendors = catalog.vendors
    .map((vendor) => vendor.name)
    .filter((name) => !defaultSet.has(name));
  const recommendedPreset = defaultVendors.includes(DEFAULT_ACTIVE_PRESET)
    ? DEFAULT_ACTIVE_PRESET
    : defaultVendors[0] ?? '';
  const orderedVendors = [
    ...defaultVendors.map((name) => byName.get(name)).filter((vendor): vendor is VendorBlueprint => Boolean(vendor)),
    ...extraVendors.map((name) => byName.get(name)).filter((vendor): vendor is VendorBlueprint => Boolean(vendor)),
  ];
  return { defaultVendors, extraVendors, recommendedPreset, orderedVendors };
}

function staticInstruction(argument: string, note?: string): string {
  const vendorLines = listVendorBlueprints().map((v) => `- ${describeVendorBlueprint(v)}`);
  const defaultVendors = DEFAULT_INIT_VENDORS.join('、');
  const lines = [
    '用户请求初始化 Oceanus 的模型厂商 preset，请按以下流程执行：',
    '',
    ...(note ? [`> 注意：${note}`, ''] : []),
    '## 步骤一：检测现有配置（必须先执行）',
    '读取用户级配置文件 ~/.config/opencode/opencode-oceanus.jsonc（或 .json），',
    '检查文件是否存在、presets 是否已有内容，然后分两路：',
    '',
    '### 路线 A：文件不存在或 presets 为空（真实用户的常见情况）',
    `直接按默认初始化集合生成：${defaultVendors}（不询问、不覆盖），`,
    '逐个调用 `oceanus_config_generate`（入参 vendor）。不要生成该集合之外的厂商。',
    '',
    '### 路线 B：文件存在且 presets 非空',
    '必须先用 question 工具询问用户（单选）：',
    `1. **初始化默认集合**：生成 ${defaultVendors}；对已存在的同名 preset 以 overwrite=true 覆盖`,
    '   （会丢失 jsonc 注释，提示用户可先备份），用户配置中的其他 preset 保留不动',
    '2. **取消**：不做任何修改',
    '用户未选择前不得写任何配置。',
    '',
    '## 步骤二：调用 oceanus_config_generate 工具生成 preset',
    '对确定要生成的每个厂商调用 `oceanus_config_generate`（路线 B 已确认覆盖时传 overwrite=true）。',
    '- 返回 status=conflict 且用户未确认过覆盖时：用 question 再次确认后以 overwrite=true 重试。',
    '- 返回 status=unknown-vendor / error 时：向用户报告原因并停止该厂商的处理。',
    '',
    '## 内置厂商 blueprint 数据源（默认集合之外的厂商仅通过补充要求显式指定时才生成）',
    ...vendorLines,
    '',
    '用户明确要求自定义厂商时（不在此默认流程内）：用 question 收集自定义厂商的',
    'provider 前缀、主力模型和轻量模型，再组装 preset（结构：agent 名 → { model, variant? }，',
    'agent 分层：主力档 oceanus/sisyphus/prometheus/oracle（prometheus 与 oceanus 同模型），',
    '轻量档 librarian/explorer，中间档 designer/fixer/observer），并直接写入用户级配置的',
    'presets 下（可用 write 工具编辑 ~/.config/opencode/opencode-oceanus.jsonc，',
    '或复用项目提供的配置写入方式）。',
    '',
    '## 步骤三：询问是否激活',
    '初始化完成后，若配置中没有激活的 preset（顶层 preset 字段缺失），用 question 询问用户：',
    `1. 激活默认推荐 ${DEFAULT_ACTIVE_PRESET}（oceanus_config_generate 的 activate=true）`,
    '2. 激活其他刚生成的 preset（用户指定名称）',
    '3. 暂不激活（之后可用 /preset 切换）',
    '已有激活 preset 时保持不动，不必询问。',
    '',
    '## 步骤四：输出摘要',
    '用中文输出每个生成 preset 的摘要：每个 agent 一行（`agent → model[, variant=...]`），',
    '并提示：模型配置仅是声明，需在 OpenCode 侧配置对应 provider 的凭证才会实际可用；',
    '当前会话立即切换可用 `/preset <name>`。',
    '',
    '## 约束',
    '- 不手工编辑用户级配置 JSON 来生成内置厂商 preset（必须走 oceanus_config_generate）。',
    '- 不删除用户已有的其他 preset；覆盖前必须经用户确认。',
    '- 全程使用中文与用户交互。',
  ];
  if (argument) {
    lines.push('', '## 补充要求', argument);
  }
  return lines.join('\n');
}

function liveInstruction(argument: string, catalog: LiveModelCatalog): string {
  if (catalog.vendors.length === 0) {
    const lines = [
      '用户请求初始化 Oceanus 的模型厂商 preset，但当前 OpenCode 没有检测到可用的聊天模型。',
      '',
      '请直接向用户说明：请先在 OpenCode 中配置至少一个 provider 的凭证与模型，然后再运行 `/oceanus-config`；',
      '本次不写入任何配置，也不要回退到内置固定模型 ID。',
      '',
      '## 约束',
      '- 不调用 oceanus_config_generate 写入配置。',
      '- 不手工编辑用户级配置 JSON。',
      '- 全程使用中文与用户交互。',
    ];
    if (argument) lines.push('', '## 补充要求', argument);
    return lines.join('\n');
  }

  const selection = selectLiveVendorSet(catalog);
  const defaultVendors = selection.defaultVendors.join('、');
  const recommended = selection.recommendedPreset;
  const vendorLines = selection.orderedVendors.map((vendor) =>
    vendor.displayName && vendor.displayName !== vendor.name
      ? `- ${vendor.name} — ${vendor.displayName}`
      : `- ${vendor.name}`,
  );
  const extraLine = selection.extraVendors.length > 0
    ? [`其余可用厂商：${selection.extraVendors.join('、')}（可通过补充要求显式指定生成）`]
    : [];
  const lines = [
    '用户请求初始化 Oceanus 的模型厂商 preset，请按以下流程执行：',
    '',
    '## 当前检测到的可用厂商（由实时模型目录匹配得到）',
    ...vendorLines,
    `默认初始化集合：${defaultVendors}`,
    ...extraLine,
    '（具体模型不在此处指定：`oceanus_config_generate` 每次调用时都会请求 models.dev API（https://models.dev/api.json）实时解析当前最新主力/轻量模型；失败时回退宿主模型目录或内置厂商 blueprint。）',
    '',
    '## 步骤一：检测现有配置（必须先执行）',
    '读取用户级配置文件 ~/.config/opencode/opencode-oceanus.jsonc（或 .json），',
    '检查文件是否存在、presets 是否已有内容，然后分两路：',
    '',
    '### 路线 A：文件不存在或 presets 为空（真实用户的常见情况）',
    `直接按默认初始化集合生成：${defaultVendors}（不询问、不覆盖），`,
    '逐个调用 `oceanus_config_generate`（入参 vendor）。不要生成该集合之外的厂商（除非补充要求中指定）。',
    '',
    '### 路线 B：文件存在且 presets 非空',
    '必须先用 question 工具询问用户（单选）：',
    `1. **初始化默认集合**：使用当前检测到的最新模型生成 ${defaultVendors}；对已存在的同名 preset 以 overwrite=true 覆盖`,
    '   （会丢失 jsonc 注释，提示用户可先备份），用户配置中的其他 preset 保留不动',
    '2. **取消**：不做任何修改',
    '用户未选择前不得写任何配置。',
    '',
    '## 步骤二：调用 oceanus_config_generate 工具生成 preset',
    '对确定要生成的每个厂商调用 `oceanus_config_generate`（路线 B 已确认覆盖时传 overwrite=true）。',
    '- 若补充要求为“全部生成”或指定了额外厂商，对相应厂商同样调用 `oceanus_config_generate`（必要时传 overwrite=true）。',
    '- 工具会在调用时实时请求 models.dev API 并解析当前最新主力/轻量模型；不要在对话中自行写死或指定模型 ID。',
    '- 如用户明确指定了模型，可传可选参数 `primaryModel` / `lightModel`（`provider/model`，或当前厂商下的模型 id）；工具会按实时模型目录校验。',
    '- 返回 status=vendor-unavailable / no-models / model-unavailable 时：向用户报告原因并停止该厂商的处理，不得改用内置固定模型硬生成。',
    '- 返回 status=conflict 且用户未确认过覆盖时：用 question 再次确认后以 overwrite=true 重试。',
    '- 返回 status=unknown-vendor / error 时：向用户报告原因并停止该厂商的处理。',
    '',
    '用户明确要求自定义 preset 时：用 question 收集 preset 名称、主力模型和轻量模型',
    '（优先从当前检测到的模型列表选择，或指定 `provider/model`），然后调用 `oceanus_config_generate`',
    '（vendor=preset 名称，primaryModel、lightModel=所选模型）；工具会按当前模型目录校验并写入。',
    'agent 分层：主力档 oceanus/sisyphus/prometheus/oracle（prometheus 与 oceanus 同模型），',
    '轻量档 librarian/explorer，中间档 designer/fixer/observer。',
    '',
    '## 步骤三：询问是否激活',
    '初始化完成后，若配置中没有激活的 preset（顶层 preset 字段缺失），用 question 询问用户：',
    `1. 激活默认推荐 ${recommended}（oceanus_config_generate 的 activate=true）`,
    '2. 激活其他刚生成的 preset（用户指定名称）',
    '3. 暂不激活（之后可用 /preset 切换）',
    '已有激活 preset 时保持不动，不必询问。',
    '',
    '## 步骤四：输出摘要',
    '用中文输出每个生成 preset 的摘要：每个 agent 一行（`agent → model[, variant=...]`），',
    '并提示：模型由 models.dev 实时模型目录自动解析，重新运行 `/oceanus-config` 可跟进最新模型；',
    '模型配置仅是声明，需在 OpenCode 侧配置对应 provider 的凭证才会实际可用；',
    '当前会话立即切换可用 `/preset <name>`。',
    '',
    '## 约束',
    '- 不手工编辑用户级配置 JSON 来生成内置厂商 preset（必须走 oceanus_config_generate）。',
    '- 不删除用户已有的其他 preset；覆盖前必须经用户确认。',
    '- 不在对话中绕过工具自行指定模型 ID，也不改用内置固定模型。',
    '- 全程使用中文与用户交互。',
  ];
  if (argument) {
    lines.push('', '## 补充要求', argument);
  }
  return lines.join('\n');
}

/**
 * 构建 `/oceanus-config` 指令正文。
 *
 * - 未提供 catalog 或宿主不支持模型目录：沿用内置 blueprint 指令（向后兼容）。
 * - catalog 为 error：回退内置 blueprint 并注明读取失败原因。
 * - catalog 为 ok：使用实时识别的最新模型与厂商清单。
 */
export function buildOceanusConfigInstruction(
  argument: string,
  catalog?: LiveModelCatalog,
): string {
  if (!catalog || catalog.status === 'unsupported') {
    return staticInstruction(argument);
  }
  if (catalog.status === 'error') {
    return staticInstruction(
      argument,
      `读取实时模型目录失败（${catalog.error ?? '未知错误'}），本次回退到内置厂商 blueprint。`,
    );
  }
  return liveInstruction(argument, catalog);
}

export function createOceanusConfigCommand(handlers: OceanusConfigCommandHandlers): CommandDefinition {
  return {
    name: 'oceanus-config',
    description:
      '初始化 Oceanus 模型厂商 preset：调用时通过 models.dev API（失败回退宿主模型目录）识别当前可用厂商与最新模型，生成预设（无配置时生成默认可用厂商集合并推荐激活；已有配置时先询问是否覆盖同名 preset）；/oceanus-config [补充要求] 可指定其他厂商或自定义模型；旧宿主与离线时回退内置厂商 blueprint。',
    async execute(invocation: CommandInvocation) {
      const argument = invocation.prompt.text.trim();
      const catalog = handlers.loadCatalog
        ? await handlers.loadCatalog()
        : await loadLiveModelCatalog({
            ...(handlers.listModels ? { listHostModels: handlers.listModels } : {}),
          });
      const instruction = buildOceanusConfigInstruction(argument, catalog);
      try {
        await handlers.prompt(invocation.sessionID, instruction, invocation.delivery);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await handlers
          .reply(
            invocation.sessionID,
            `Oceanus-config command failed（配置指令注入失败）: ${message}；可改为直接发送上述配置要求。`,
          )
          .catch(() => undefined);
      }
    },
  };
}
