/**
 * OpenCode Desktop GUI 配置页调用的服务端 RPC 契约。
 *
 * 直接使用普通对象定义（Rpc.define 只做保留错误名的校验），避免在旧宿主上加载
 * 尚不存在的 `@opencode/plugin/rpc` 子路径时影响服务端插件启动。
 */
import { z } from 'zod';

const SnapshotInput = z.object({ directory: z.string().optional() });

const ModelEntrySchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  variants: z.array(z.string()),
});

const LayerSchema = z.object({
  path: z.string(),
  text: z.string().nullable(),
  config: z.any(),
});

const FilesSchema = z.object({
  user: LayerSchema,
  project: LayerSchema,
});

const ApplyInput = z.object({
  directory: z.string().optional(),
  expected: z.any(),
  edit: z.any(),
  dryRun: z.boolean().optional(),
});

export const OceanusRpc = {
  id: 'opencode-oceanus',
  methods: {
    snapshot: {
      input: SnapshotInput,
      output: z.object({
        ok: z.boolean(),
        error: z.string().optional(),
        files: FilesSchema.optional(),
      }),
    },
    catalog: {
      input: SnapshotInput,
      output: z.object({
        ok: z.boolean(),
        error: z.string().optional(),
        models: z.array(ModelEntrySchema).optional(),
      }),
    },
    prompts: {
      input: SnapshotInput,
      output: z.object({
        ok: z.boolean(),
        error: z.string().optional(),
        prompts: z.record(z.string(), z.string()).optional(),
      }),
    },
    apply: {
      input: ApplyInput,
      output: z.object({
        ok: z.boolean(),
        error: z.string().optional(),
        files: FilesSchema.optional(),
      }),
    },
  },
  events: {},
} as const;

export type OceanusRpcRequest = {
  directory?: string;
};

export type OceanusRpcApplyRequest = OceanusRpcRequest & {
  expected: unknown;
  edit: unknown;
  dryRun?: boolean;
};

export type OceanusRpcResult<T extends Record<string, unknown>> = {
  ok: boolean;
  error?: string;
} & T;

export type OceanusRpcModelEntry = z.infer<typeof ModelEntrySchema>;
