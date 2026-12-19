/**
 * OpenCode Desktop GUI 配置页共用的服务端配置校验、合并与 JSONC 局部编辑逻辑。
 *
 * 与 openchamber-oceanus 面板保持同一语义：
 * - 只校验并暴露桌面 GUI 会编辑的字段（preset/presets/agents/disabled_agents/workflow）；
 * - 文件中的其它字段（tools/hooks/agentBrowser 等）原样保留；
 * - 写入使用 jsonc-parser 局部编辑，保留注释、缩进、换行和尾逗号风格。
 */
import { applyEdits, getNodeValue, modify, parseTree, type Node, type ParseError } from 'jsonc-parser/lib/esm/main.js';

export const roles = {
  oceanus: '任务编排',
  sisyphus: '六阶段工作流',
  prometheus: '研究规划',
  explorer: '代码探索',
  librarian: '资料研究',
  oracle: '审查分析',
  observer: '视觉分析',
  designer: '界面设计',
  fixer: '代码修复',
} as const;

export type RoleName = keyof typeof roles;
export type Scope = 'project' | 'user';
export type Field = 'model' | 'variant' | 'prompt' | 'orchestratorPrompt';
export const fields: Field[] = ['model', 'variant', 'prompt', 'orchestratorPrompt'];

export const workflowFeatures = [
  { id: 'sdd', label: 'SDD', description: '文档驱动落盘（spec/plan/progress/review）' },
  { id: 'tdd', label: 'TDD', description: '测试先行（RED → GREEN → REFACTOR）' },
  { id: 'review_loop', label: 'Review 循环', description: 'Review 发现 BLOCKER 后自动修复并复审（最多 3 轮）' },
  { id: 'browser_verify', label: '浏览器验证', description: '前端任务执行 browser_verify' },
] as const;

export type WorkflowFeatureId = (typeof workflowFeatures)[number]['id'];
export const workflowPolicies = ['ask', 'on', 'off'] as const;
export type WorkflowPolicy = (typeof workflowPolicies)[number];

export const builtinWorkflowStages = [
  { id: 'intake', name: 'Intake', description: '收集需求、复杂度与执行配置' },
  { id: 'discuss', name: 'Discuss', description: '补齐事实、比较方案并取得方向批准' },
  { id: 'plan', name: 'Plan', description: '映射文件、依赖、验证命令与计划' },
  { id: 'execute', name: 'Execute', description: '按依赖实现并逐项验证' },
  { id: 'review', name: 'Review', description: '审查 diff、影响面、验收与证据' },
  { id: 'finish', name: 'Finish', description: '只读汇总交付状态与残余风险' },
] as const;

export type BuiltinWorkflowStageId = (typeof builtinWorkflowStages)[number]['id'];

export type WorkflowCustomStage = {
  id: string;
  name: string;
  description?: string;
  instructions: string;
  output?: string;
};
export type WorkflowStage = BuiltinWorkflowStageId | WorkflowCustomStage;

export type WorkflowConfig = {
  features?: Partial<Record<WorkflowFeatureId, WorkflowPolicy>>;
  stages?: WorkflowStage[];
};

export type WorkflowDraft = {
  features: Record<WorkflowFeatureId, WorkflowPolicy>;
  stages: WorkflowStage[];
};

export type ModelArrayItem = string | { id: string; variant?: string };
export type Model = string | ModelArrayItem[];

export type AgentOverride = {
  model?: Model;
  variant?: string;
  prompt?: string;
  orchestratorPrompt?: string;
  [key: string]: unknown;
};

export type Agents = Record<string, AgentOverride>;

export type Config = {
  agents?: Agents;
  preset?: string;
  presets?: Record<string, Agents>;
  disabled_agents?: string[];
  workflow?: WorkflowConfig;
};

export type Layer = {
  path: string;
  text: string | null;
  config: Config;
};

export type Files = Record<Scope, Layer>;

export type Change = { agent: string; field: Field; value?: string };

export type Edit = {
  scope: Scope;
  target?: string;
  create?: boolean;
  remove?: boolean;
  removeAgents?: string[];
  active?: string | null;
  changes: Change[];
  workflow?: WorkflowConfig | null;
};

const builtinStageIds = new Set<string>(builtinWorkflowStages.map((stage) => stage.id));
const customStageIdPattern = /^[a-z][a-z0-9-]{0,31}$/;
const featureIds = new Set<string>(workflowFeatures.map((feature) => feature.id));

const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

export function validateWorkflow(value: unknown): WorkflowConfig {
  const fail = (): never => {
    throw Error('配置结构错误，请检查 workflow');
  };
  if (!isObject(value)) return fail();
  if (Object.keys(value).some((key) => key !== 'features' && key !== 'stages')) return fail();
  if (value.features !== undefined) {
    if (!isObject(value.features)) return fail();
    for (const [key, policy] of Object.entries(value.features)) {
      if (!featureIds.has(key) || (policy !== 'ask' && policy !== 'on' && policy !== 'off')) return fail();
    }
  }
  if (value.stages !== undefined) {
    if (!Array.isArray(value.stages) || value.stages.length === 0) return fail();
    const seen = new Set<string>();
    for (const stage of value.stages) {
      if (typeof stage === 'string') {
        if (!builtinStageIds.has(stage) || seen.has(stage)) return fail();
        seen.add(stage);
        continue;
      }
      if (!isObject(stage)) return fail();
      if (Object.keys(stage).some((key) => !['id', 'name', 'description', 'instructions', 'output'].includes(key))) {
        return fail();
      }
      if (
        typeof stage.id !== 'string' ||
        !customStageIdPattern.test(stage.id) ||
        builtinStageIds.has(stage.id) ||
        seen.has(stage.id)
      ) {
        return fail();
      }
      if (typeof stage.name !== 'string' || !stage.name.trim() || stage.name.length > 64) return fail();
      if (typeof stage.instructions !== 'string' || !stage.instructions.trim()) return fail();
      if (
        stage.description !== undefined &&
        (typeof stage.description !== 'string' || !stage.description.trim() || stage.description.length > 240)
      ) {
        return fail();
      }
      if (
        stage.output !== undefined &&
        (typeof stage.output !== 'string' || !stage.output.trim() || stage.output.length > 64)
      ) {
        return fail();
      }
      seen.add(stage.id);
    }
  }
  return value as WorkflowConfig;
}

export function normalizeWorkflow(config?: WorkflowConfig): WorkflowDraft {
  const features = Object.fromEntries(
    workflowFeatures.map((feature) => [feature.id, config?.features?.[feature.id] ?? 'ask']),
  ) as Record<WorkflowFeatureId, WorkflowPolicy>;
  const stages =
    config?.stages !== undefined
      ? config.stages.map((stage) => (typeof stage === 'string' ? stage : { ...stage }))
      : (builtinWorkflowStages.map((stage) => stage.id) as WorkflowStage[]);
  return { features, stages };
}

export function isDefaultWorkflowDraft(draft: WorkflowDraft) {
  return (
    workflowFeatures.every((feature) => draft.features[feature.id] === 'ask') &&
    draft.stages.length === builtinWorkflowStages.length &&
    draft.stages.every((stage, index) => stage === builtinWorkflowStages[index].id)
  );
}

export function toWorkflowConfig(draft: WorkflowDraft): WorkflowConfig | null {
  if (isDefaultWorkflowDraft(draft)) return null;
  const features: Partial<Record<WorkflowFeatureId, WorkflowPolicy>> = {};
  for (const feature of workflowFeatures) {
    if (draft.features[feature.id] !== 'ask') features[feature.id] = draft.features[feature.id];
  }
  const stagesDefault =
    draft.stages.length === builtinWorkflowStages.length &&
    draft.stages.every((stage, index) => stage === builtinWorkflowStages[index].id);
  const config: WorkflowConfig = {};
  if (Object.keys(features).length) config.features = features;
  if (!stagesDefault) {
    config.stages = draft.stages.map((stage) =>
      typeof stage === 'string'
        ? stage
        : {
            id: stage.id,
            name: stage.name,
            ...(stage.description ? { description: stage.description } : {}),
            instructions: stage.instructions,
            ...(stage.output ? { output: stage.output } : {}),
          },
    );
  }
  return config;
}

export function sameWorkflowDraft(a: WorkflowDraft, b: WorkflowDraft) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function mergeWorkflowConfigs(user?: WorkflowConfig, project?: WorkflowConfig): WorkflowDraft {
  if (!project) return normalizeWorkflow(user);
  if (!user) return normalizeWorkflow(project);
  const merged: WorkflowConfig = {
    features: { ...(user.features ?? {}), ...(project.features ?? {}) },
    stages: project.stages !== undefined ? project.stages : user.stages,
  };
  return normalizeWorkflow(merged);
}

function checkKeys(node: Node) {
  const keys = new Set<string>();
  for (const child of node.children ?? []) {
    if (child.type === 'property') {
      const key = child.children![0].value;
      if (typeof key !== 'string') continue;
      if (keys.has(key)) throw Error(`存在重复字段：${key}`);
      keys.add(key);
    }
    checkKeys(child);
  }
}

function validAgents(agents: unknown): agents is Agents {
  return (
    isObject(agents) &&
    Object.values(agents).every(
      (a) =>
        isObject(a) &&
        (a.variant === undefined || typeof a.variant === 'string') &&
        (a.prompt === undefined || typeof a.prompt === 'string') &&
        (a.orchestratorPrompt === undefined || typeof a.orchestratorPrompt === 'string') &&
        (a.model === undefined ||
          typeof a.model === 'string' ||
          (Array.isArray(a.model) &&
            a.model.length > 0 &&
            a.model.every(
              (m) =>
                typeof m === 'string' ||
                (isObject(m) && typeof m.id === 'string' && (m.variant === undefined || typeof m.variant === 'string')),
            ))),
    )
  );
}

/** 解码 JSONC 配置文本，只返回 GUI 需要的字段子集；语法/结构错误直接抛出。 */
export function decode(text: string): Config {
  const errors: ParseError[] = [];
  const tree = parseTree(text, errors, { allowTrailingComma: true });
  if (errors.length || tree?.type !== 'object') {
    throw Error(`JSONC 格式错误，位置 ${errors[0]?.offset ?? 0}`);
  }
  checkKeys(tree);
  const raw = getNodeValue(tree) as unknown;
  if (!isObject(raw)) throw Error('JSONC 格式错误，位置 0');
  if (
    (raw.agents !== undefined && !validAgents(raw.agents)) ||
    (raw.presets !== undefined &&
      (!isObject(raw.presets) || !Object.values(raw.presets).every(validAgents))) ||
    (raw.preset !== undefined && typeof raw.preset !== 'string') ||
    (raw.disabled_agents !== undefined &&
      (!Array.isArray(raw.disabled_agents) || !raw.disabled_agents.every((x) => typeof x === 'string')))
  ) {
    throw Error('配置结构错误，请检查 agents、presets、preset 和 disabled_agents');
  }
  const config: Config = {};
  if (raw.preset !== undefined) config.preset = raw.preset as string;
  if (raw.presets !== undefined) config.presets = raw.presets as Record<string, Agents>;
  if (raw.agents !== undefined) config.agents = raw.agents as Agents;
  if (raw.disabled_agents !== undefined) config.disabled_agents = raw.disabled_agents as string[];
  if (raw.workflow !== undefined) config.workflow = validateWorkflow(raw.workflow);
  return config;
}

export function presetNames(files: Files, scope: Scope) {
  const names = new Set(Object.keys(files.user.config.presets ?? {}));
  if (scope === 'project') {
    for (const name of Object.keys(files.project.config.presets ?? {})) names.add(name);
  }
  return [...names].filter((name) => name.trim()).sort((a, b) => a.localeCompare(b));
}

export function selected(files: Files, scope: Scope) {
  return (scope === 'project' ? files.project.config.preset : undefined) ?? files.user.config.preset;
}

export function localAgent(files: Files, { scope, target, create }: Edit, agent: string) {
  if (create) return undefined;
  const config = files[scope].config;
  return target ? config.presets?.[target]?.[agent] : config.agents?.[agent];
}

export function resolve(files: Files, agent: string, edit?: Edit) {
  const u = files.user.config;
  const p = files.project.config;
  const preset = edit?.create ? edit.target : (edit?.target ?? selected(files, 'project'));
  const layers = [
    ['项目覆盖', edit?.target || edit?.create ? undefined : p.agents?.[agent]],
    ['用户覆盖', edit?.target || edit?.create ? undefined : u.agents?.[agent]],
    [
      '项目预设',
      preset && !edit?.create && !(edit?.target && edit.scope === 'user') ? p.presets?.[preset]?.[agent] : undefined,
    ],
    ['用户预设', preset && !edit?.create ? u.presets?.[preset]?.[agent] : undefined],
  ] as const;
  const m = layers.find(([, a]) => a?.model !== undefined);
  const v = layers.find(([, a]) => a?.variant !== undefined);
  const raw = m?.[1]?.model;
  const first = Array.isArray(raw) ? raw[0] : raw;
  const [model, inline] = (typeof first === 'string' ? first : (first?.id ?? '')).split('#');
  return {
    model,
    variant: model ? (v?.[1]?.variant ?? inline ?? '') : '',
    modelSource: m?.[0] ?? '跟随会话',
    variantSource: !model ? '跟随会话' : (v?.[0] ?? (inline ? m?.[0] : '模型默认')),
    disabled: agent !== 'oceanus' && (p.disabled_agents ?? u.disabled_agents ?? []).includes(agent),
    array: Array.isArray(raw),
    preset,
  };
}

export function configuredPrompt(
  files: Files,
  agent: string,
  field: 'prompt' | 'orchestratorPrompt',
  edit: Edit,
  includeLocal = true,
) {
  const u = files.user.config;
  const p = files.project.config;
  const preset = edit.create ? undefined : (edit.target ?? selected(files, 'project'));
  const layers =
    edit.target || edit.create
      ? ([
          ['项目预设', edit.scope === 'project' && preset ? p.presets?.[preset]?.[agent] : undefined],
          ['用户预设', preset ? u.presets?.[preset]?.[agent] : undefined],
        ] as const)
      : ([
          ['项目覆盖', p.agents?.[agent]],
          ['用户覆盖', u.agents?.[agent]],
          ['项目预设', preset ? p.presets?.[preset]?.[agent] : undefined],
          ['用户预设', preset ? u.presets?.[preset]?.[agent] : undefined],
        ] as const);
  const localSource =
    edit.target || edit.create
      ? edit.scope === 'project'
        ? '项目预设'
        : '用户预设'
      : edit.scope === 'project'
        ? '项目覆盖'
        : '用户覆盖';
  const found = layers.find(
    ([source, value]) => (includeLocal || source !== localSource) && value?.[field] !== undefined,
  );
  return { value: found?.[1]?.[field] ?? '', source: found?.[0] ?? '默认/未配置' };
}

export function formatJsonc(text: string) {
  const indent = text.match(/\n([ \t]+)"/)?.[1] ?? '  ';
  return {
    insertSpaces: !indent.includes('\t'),
    tabSize: indent.length,
    eol: text.includes('\r\n') ? '\r\n' : '\n',
  };
}

export function applyEdit(files: Files, edit: Edit) {
  const { scope, target, create, remove, removeAgents, active, changes, workflow } = edit;
  const file = files[scope];
  if (workflow !== undefined) {
    if (target || create || remove || removeAgents?.length || active !== undefined || changes.length) {
      throw Error('工作流配置只能单独保存');
    }
    if (workflow !== null) validateWorkflow(workflow);
    let text = file.text ?? '{}\n';
    const formattingOptions = formatJsonc(text);
    text = applyEdits(text, modify(text, ['workflow'], workflow ?? undefined, { formattingOptions }));
    return { ...file, text, config: decode(text) };
  }
  const names = presetNames(files, scope);
  if (removeAgents?.length) {
    if (target || create || remove) throw Error('只能删除独立 Agent 覆盖');
    for (const agent of removeAgents) {
      if (!Object.hasOwn(roles, agent)) throw Error('未知配置项');
    }
    if (changes.some((change) => removeAgents.includes(change.agent))) {
      throw Error('不能同时修改和删除同一 Agent 覆盖');
    }
  }
  if (
    remove &&
    (!target ||
      create ||
      active !== undefined ||
      changes.length ||
      !Object.hasOwn(file.config.presets ?? {}, target))
  ) {
    throw Error('只能删除当前作用域中已保存的预设，且不能与其他修改同时进行');
  }
  if (
    remove &&
    scope === 'user' &&
    files.project.config.preset === target &&
    !Object.hasOwn(files.project.config.presets ?? {}, target!)
  ) {
    throw Error('当前项目固定使用此用户预设，请先切换项目预设或添加项目级同名预设');
  }
  if (create) {
    if (!target || !target.trim() || target !== target.trim() || Object.hasOwn(Object.prototype, target)) {
      throw Error('请输入有效的预设名称');
    }
    if (names.includes(target)) throw Error('预设已存在，请直接选择编辑');
  } else if (target !== undefined && !names.includes(target)) {
    throw Error('找不到要编辑的预设');
  }
  if (typeof active === 'string' && !(create && active === target) && !names.includes(active)) {
    throw Error('当前作用域没有该预设');
  }
  let text = file.text ?? '{}\n';
  const formattingOptions = formatJsonc(text);
  const write = (path: string[], value: unknown) => {
    text = applyEdits(text, modify(text, path, value, { formattingOptions }));
  };
  const prefix = target ? ['presets', target] : ['agents'];
  if (remove) {
    write(prefix, undefined);
    if (
      file.config.preset === target &&
      !(scope === 'project' && Object.hasOwn(files.user.config.presets ?? {}, target!))
    ) {
      write(['preset'], undefined);
    }
    return { ...file, text, config: decode(text) };
  }
  if (create) write(prefix, {});
  for (const { agent, field, value } of changes) {
    if (!Object.hasOwn(roles, agent) || !fields.includes(field)) throw Error('未知配置项');
    if (field === 'model' && Array.isArray(localAgent(files, edit, agent)?.model)) throw Error('模型数组只读');
    if (
      value !== undefined &&
      (field === 'model' || field === 'variant') &&
      !(field === 'model' ? /^[^\s/#]+\/[^\s#]+(#[^\s#]+)?$/ : /^[^\s#]+$/).test(value)
    ) {
      throw Error(
        `${agent}：${field === 'model' ? '请输入 provider/model 或 provider/model#variant' : '变体不能包含空格或 #'}`,
      );
    }
    if (value !== undefined && (field === 'prompt' || field === 'orchestratorPrompt') && !value.trim()) {
      throw Error(`${agent}：提示词不能为空`);
    }
    write([...prefix, agent, field], value);
  }
  for (const agent of removeAgents ?? []) write(['agents', agent], undefined);
  // 删除覆盖字段后若整个 agent 对象已为空，则一并移除该条目，避免残留空配置。
  const touchedAgents = new Set(changes.map((change) => change.agent));
  let current = decode(text);
  for (const agent of touchedAgents) {
    if (removeAgents?.includes(agent)) continue;
    const container = target ? current.presets?.[target] : current.agents;
    const value = container?.[agent];
    if (value !== undefined && Object.keys(value).length === 0) {
      write([...prefix, agent], undefined);
      current = decode(text);
    }
  }
  if (!target && current.agents && Object.keys(current.agents).length === 0) {
    write(['agents'], undefined);
  }
  if (active !== undefined) write(['preset'], active ?? undefined);
  return { ...file, text, config: decode(text) };
}

export function assertFresh(before: Files, latest: Files) {
  for (const scope of ['user', 'project'] as const) {
    if (before[scope].path !== latest[scope].path || before[scope].text !== latest[scope].text) {
      throw Error('配置已被外部修改，保存已取消。请重新读取后编辑。');
    }
  }
}
