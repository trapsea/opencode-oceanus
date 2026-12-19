import { z } from 'zod';

export const WORKFLOW_FEATURES = ['sdd', 'tdd', 'review_loop', 'browser_verify'] as const;
export type WorkflowFeature = (typeof WORKFLOW_FEATURES)[number];

export const WORKFLOW_FEATURE_POLICIES = ['on', 'off', 'ask'] as const;
export type WorkflowFeaturePolicy = (typeof WORKFLOW_FEATURE_POLICIES)[number];

export const BUILTIN_STAGE_IDS = ['intake', 'discuss', 'plan', 'execute', 'review', 'finish'] as const;
export type BuiltinStageId = (typeof BUILTIN_STAGE_IDS)[number];

export const CUSTOM_STAGE_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

const FeaturePolicySchema = z.enum(WORKFLOW_FEATURE_POLICIES);

export const WorkflowFeaturesSchema = z
  .object({
    sdd: FeaturePolicySchema.optional(),
    tdd: FeaturePolicySchema.optional(),
    review_loop: FeaturePolicySchema.optional(),
    browser_verify: FeaturePolicySchema.optional(),
  })
  .strict();

export const WorkflowCustomStageSchema = z
  .object({
    id: z
      .string()
      .trim()
      .regex(CUSTOM_STAGE_ID_PATTERN, '自定义阶段 id 需为小写字母开头，仅包含小写字母、数字和连字符')
      .refine((value) => !(BUILTIN_STAGE_IDS as readonly string[]).includes(value), '自定义阶段 id 不能与内置阶段重名'),
    name: z.string().trim().min(1).max(64),
    description: z.string().trim().min(1).max(240).optional(),
    instructions: z.string().trim().min(1),
    output: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export const WorkflowStageRefSchema = z.union([
  z.enum(BUILTIN_STAGE_IDS),
  WorkflowCustomStageSchema,
]);

export const WorkflowConfigSchema = z
  .object({
    features: WorkflowFeaturesSchema.optional(),
    stages: z
      .array(WorkflowStageRefSchema)
      .min(1, 'workflow.stages 至少保留一个阶段')
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    for (const [index, stage] of (value.stages ?? []).entries()) {
      const id = typeof stage === 'string' ? stage : stage.id;
      if (seen.has(id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['stages', index],
          message: `workflow.stages 存在重复阶段：${id}`,
        });
      }
      seen.add(id);
    }
  });

export type WorkflowFeaturesConfig = z.infer<typeof WorkflowFeaturesSchema>;
export type WorkflowCustomStageConfig = z.infer<typeof WorkflowCustomStageSchema>;
export type WorkflowStageRef = z.infer<typeof WorkflowStageRefSchema>;
export type WorkflowConfig = z.infer<typeof WorkflowConfigSchema>;
