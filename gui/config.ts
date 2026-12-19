/**
 * OpenCode Desktop GUI 配置页的前端纯逻辑（无宿主依赖，可单测）。
 */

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

export const policyLabels: Record<WorkflowPolicy, string> = {
  ask: '每次询问',
  on: '强制开启',
  off: '关闭',
};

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

export function itemModel(raw: unknown): string {
  const first = Array.isArray(raw) ? raw[0] : raw;
  return typeof first === 'string'
    ? first
    : first && typeof first === 'object' && typeof (first as { id?: unknown }).id === 'string'
      ? (first as { id: string }).id
      : '';
}

export function stageName(stage: WorkflowStage) {
  if (typeof stage === 'string') {
    return builtinWorkflowStages.find((item) => item.id === stage)?.name ?? stage;
  }
  return stage.name;
}

export function stageSummary(stage: WorkflowStage) {
  if (typeof stage === 'string') {
    const info = builtinWorkflowStages.find((item) => item.id === stage);
    return info ? `${info.name}（${info.id}）· ${info.description}` : stage;
  }
  return `${stage.name}（${stage.id}）· 自定义阶段${stage.description ? ` · ${stage.description}` : ''}`;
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

export function workflowPayload(
  files: Files,
  scope: Scope,
  draft: WorkflowDraft,
): WorkflowConfig | null | undefined {
  const saved = normalizeWorkflow(files[scope].config.workflow);
  if (sameWorkflowDraft(saved, draft)) return undefined;
  return toWorkflowConfig(draft);
}

export function customStageIdValid(id: string, existingIds: Set<string>) {
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(id)) return false;
  if (builtinWorkflowStages.some((stage) => stage.id === id)) return false;
  return !existingIds.has(id);
}
