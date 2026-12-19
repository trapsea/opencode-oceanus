import type { PluginConfig } from '../config/schema';
import {
  BUILTIN_STAGE_IDS,
  WORKFLOW_FEATURES,
  type BuiltinStageId,
  type WorkflowConfig,
  type WorkflowCustomStageConfig,
  type WorkflowFeature,
  type WorkflowFeaturePolicy,
  type WorkflowFeaturesConfig,
} from './schema';

export type BuiltinStageMeta = {
  id: BuiltinStageId;
  title: string;
  skillName: string;
  protocolName: string;
  description: string;
  summary: string;
  summaryLabel: string;
};

export const BUILTIN_STAGE_META: Record<BuiltinStageId, BuiltinStageMeta> = {
  intake: {
    id: 'intake',
    title: 'Intake',
    skillName: 'oceanus-intake',
    protocolName: 'Intake',
    description: '明确目标、范围、验收、风险、复杂度和执行配置。',
    summaryLabel: '需求确认',
    summary: '任务类型、目标、范围与非目标、约束、验收标准、执行配置、阻塞项',
  },
  discuss: {
    id: 'discuss',
    title: 'Discuss',
    skillName: 'oceanus-discuss',
    protocolName: 'Discuss',
    description: '补齐事实、比较方案并取得方向批准。',
    summaryLabel: '方案确认',
    summary: '推荐方案一句话、关键决策与取舍、排除项、验收方式、风险或待确认项',
  },
  plan: {
    id: 'plan',
    title: 'Plan',
    skillName: 'oceanus-plan',
    protocolName: 'Plan',
    description: '映射文件、依赖、所有权、验证命令和 `impact_estimate`。',
    summaryLabel: '计划概览',
    summary: '任务表（编号、内容、依赖、验证）或紧凑列表、总体验证入口、风险',
  },
  execute: {
    id: 'execute',
    title: 'Execute',
    skillName: 'oceanus-execute',
    protocolName: 'Execute',
    description: '按依赖实现，每项变更立即验证并记录证据。',
    summaryLabel: '变更摘要',
    summary: '修改的文件与内容、前后变化（之前与现在）、验证结果、未完成项或风险',
  },
  review: {
    id: 'review',
    title: 'Review',
    skillName: 'oceanus-review',
    protocolName: 'Review',
    description: '审查最终 diff、影响面、验收和证据新鲜度。',
    summaryLabel: '审查摘要',
    summary: '审查结论（状态枚举 PASS/WARN/FAIL）、关键发现、验证证据摘要、剩余风险或待处理项',
  },
  finish: {
    id: 'finish',
    title: 'Finish',
    skillName: 'oceanus-finish',
    protocolName: 'Finish',
    description: '只读汇总交付状态、缺口和残余风险。',
    summaryLabel: '交付摘要',
    summary: '变更内容、验证结果、未完成项与残余风险',
  },
};

export type ResolvedBuiltinStage = BuiltinStageMeta & {
  kind: 'builtin';
  index: number;
};

export type ResolvedCustomStage = {
  kind: 'custom';
  id: string;
  title: string;
  skillName: string;
  description: string;
  instructions: string;
  output: string;
  summaryLabel: string;
  summary: string;
  index: number;
};

export type ResolvedStage = ResolvedBuiltinStage | ResolvedCustomStage;

export type ResolvedWorkflow = {
  features: Record<WorkflowFeature, WorkflowFeaturePolicy>;
  effectiveFeatures: Record<WorkflowFeature, WorkflowFeaturePolicy>;
  stages: ResolvedStage[];
  hasIntakeStage: boolean;
  hasReviewStage: boolean;
  customized: boolean;
  hasWorkflowConfig: boolean;
};

export const DEFAULT_STAGE_ORDER: readonly BuiltinStageId[] = BUILTIN_STAGE_IDS;

export function defaultWorkflowFeatures(): Record<WorkflowFeature, WorkflowFeaturePolicy> {
  return {
    sdd: 'ask',
    tdd: 'ask',
    review_loop: 'ask',
    browser_verify: 'ask',
  };
}

function resolveFeatureConfig(
  features: WorkflowFeaturesConfig | undefined,
): Record<WorkflowFeature, WorkflowFeaturePolicy> {
  const defaults = defaultWorkflowFeatures();
  for (const feature of WORKFLOW_FEATURES) {
    const value = features?.[feature];
    if (value) defaults[feature] = value;
  }
  return defaults;
}

function resolveCustomStage(stage: WorkflowCustomStageConfig, index: number): ResolvedCustomStage {
  const title = stage.name;
  return {
    kind: 'custom',
    id: stage.id,
    title,
    skillName: `oceanus-stage-${stage.id}`,
    description: stage.description ?? `执行自定义阶段「${title}」。`,
    instructions: stage.instructions,
    output: stage.output ?? `${stage.id}_report`,
    summaryLabel: `${title}摘要`,
    summary: `${title}的结论、关键决策或产出、验证证据、未完成项与风险`,
    index,
  };
}

export function normalizeStages(stagesInput?: WorkflowConfig['stages']): ResolvedStage[] {
  const source: Array<string | WorkflowCustomStageConfig> = stagesInput ?? [...DEFAULT_STAGE_ORDER];
  return source.map((stage, index) => {
    if (typeof stage === 'string') {
      return { ...BUILTIN_STAGE_META[stage as BuiltinStageId], kind: 'builtin' as const, index };
    }
    return resolveCustomStage(stage, index);
  });
}

export function normalizeWorkflow(config?: WorkflowConfig): ResolvedWorkflow {
  const features = resolveFeatureConfig(config?.features);
  const stages = normalizeStages(config?.stages);
  const hasReviewStage = stages.some((stage) => stage.kind === 'builtin' && stage.id === 'review');
  const hasIntakeStage = stages.some((stage) => stage.kind === 'builtin' && stage.id === 'intake');
  const effectiveFeatures = { ...features };
  if (!hasReviewStage) effectiveFeatures.review_loop = 'off';
  if (!hasIntakeStage) {
    // Intake 是逐任务询问执行配置的唯一入口；未启用 Intake 时 ask 无法落地，按关闭执行。
    for (const feature of WORKFLOW_FEATURES) {
      if (effectiveFeatures[feature] === 'ask') effectiveFeatures[feature] = 'off';
    }
  }
  const defaultStages = stages.length === DEFAULT_STAGE_ORDER.length
    && stages.every((stage, index) => stage.kind === 'builtin' && stage.id === DEFAULT_STAGE_ORDER[index]);
  const featuresDefault = WORKFLOW_FEATURES.every((feature) => features[feature] === 'ask');
  return {
    features,
    effectiveFeatures,
    stages,
    hasIntakeStage,
    hasReviewStage,
    customized: Boolean(config) && !(defaultStages && featuresDefault),
    hasWorkflowConfig: Boolean(config),
  };
}

export function resolveWorkflow(config?: PluginConfig | WorkflowConfig): ResolvedWorkflow {
  if (!config) return normalizeWorkflow(undefined);
  if ('workflow' in config) return normalizeWorkflow((config as PluginConfig).workflow);
  return normalizeWorkflow(config as WorkflowConfig);
}

export function stageNeighbor(workflow: ResolvedWorkflow, stageIndex: number, direction: -1 | 1): ResolvedStage | undefined {
  return workflow.stages[stageIndex + direction];
}

export function hasBuiltinStage(workflow: ResolvedWorkflow, id: BuiltinStageId): boolean {
  return workflow.stages.some((stage) => stage.kind === 'builtin' && stage.id === id);
}
