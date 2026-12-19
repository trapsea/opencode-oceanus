/**
 * 服务器侧 RPC 实现：为 OpenCode Desktop GUI 配置页读取/保存配置快照，
 * 并提供模型思考级别与当前运行时提示词查询。
 */
import * as path from 'node:path';
import { OceanusRpc, type OceanusRpcModelEntry } from '../rpc';
import { applyEdit, assertFresh, roles, type Edit, type Files, type Scope } from './config-core';
import {
  loadLayerFiles,
  parseExpectedFiles,
  writeLayerAtomic,
} from './config-store';

type MaybeResult<T> = T | Promise<T>;
type ListResult = { data?: unknown; items?: unknown } | unknown[] | undefined;

export interface GuiRpcContext {
  location?: { directory?: string };
  directory?: string;
  agent?: {
    list?: (input?: { location?: { directory?: string } }) => MaybeResult<ListResult>;
  };
  model?: {
    list?: (input?: { location?: { directory?: string } }) => MaybeResult<ListResult>;
  };
  rpc?: {
    register?: (
      definition: unknown,
      handlers: Record<string, (input: any, context?: unknown) => Promise<unknown>>,
    ) => MaybeResult<{ dispose?: () => Promise<void> | void } | undefined>;
  };
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return String(error);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function directoryOf(input: unknown, locationDirectory?: string): string {
  const raw = isObject(input) && typeof input.directory === 'string' ? input.directory.trim() : '';
  if (!raw) return '';
  if (!path.isAbsolute(raw)) throw Error('项目目录必须是绝对路径');
  if (locationDirectory) {
    const requested = path.resolve(raw);
    const current = path.resolve(locationDirectory);
    const same =
      process.platform === 'win32'
        ? requested.toLowerCase() === current.toLowerCase()
        : requested === current;
    if (!same) {
      throw Error('请求的项目目录与当前 OpenCode 位置不一致');
    }
  }
  return raw;
}

function parseEdit(raw: unknown): Edit {
  if (!isObject(raw)) throw Error('编辑请求格式错误');
  const scope = raw.scope;
  if (scope !== 'user' && scope !== 'project') throw Error('编辑请求缺少有效的 scope');
  const target = raw.target;
  if (target !== undefined && typeof target !== 'string') throw Error('编辑请求的 target 无效');
  if (raw.create !== undefined && typeof raw.create !== 'boolean') throw Error('编辑请求的 create 无效');
  if (raw.remove !== undefined && typeof raw.remove !== 'boolean') throw Error('编辑请求的 remove 无效');
  let removeAgents: string[] | undefined;
  if (raw.removeAgents !== undefined) {
    if (!Array.isArray(raw.removeAgents) || !raw.removeAgents.every((item) => typeof item === 'string')) {
      throw Error('编辑请求的 removeAgents 无效');
    }
    removeAgents = raw.removeAgents;
  }
  let active: string | null | undefined;
  if (raw.active !== undefined) {
    if (raw.active !== null && typeof raw.active !== 'string') throw Error('编辑请求的 active 无效');
    active = raw.active;
  }
  if (!Array.isArray(raw.changes)) throw Error('编辑请求缺少 changes');
  const changes = raw.changes.map((change) => {
    if (!isObject(change) || typeof change.agent !== 'string' || typeof change.field !== 'string') {
      throw Error('编辑请求的 changes 项无效');
    }
    if (change.value !== undefined && typeof change.value !== 'string') {
      throw Error('配置项值必须为字符串');
    }
    return {
      agent: change.agent,
      field: change.field as Edit['changes'][number]['field'],
      ...(change.value === undefined ? {} : { value: change.value }),
    };
  });
  let workflow: Edit['workflow'];
  if (raw.workflow !== undefined) {
    if (raw.workflow !== null && !isObject(raw.workflow)) throw Error('编辑请求的 workflow 无效');
    workflow = raw.workflow as Edit['workflow'];
  }
  return {
    scope: scope as Scope,
    ...(target === undefined ? {} : { target }),
    ...(raw.create === undefined ? {} : { create: raw.create }),
    ...(raw.remove === undefined ? {} : { remove: raw.remove }),
    ...(removeAgents === undefined ? {} : { removeAgents }),
    ...(active === undefined ? {} : { active }),
    changes,
    ...(workflow === undefined ? {} : { workflow }),
  };
}

function extractList(result: ListResult): unknown[] {
  if (Array.isArray(result)) return result;
  if (isObject(result)) {
    if (Array.isArray(result.data)) return result.data;
    if (Array.isArray(result.items)) return result.items;
  }
  return [];
}

async function listDomain(
  domain: GuiRpcContext['agent'] | undefined,
  label: string,
  directory: string,
): Promise<unknown[]> {
  const list = domain?.list;
  if (typeof list !== 'function') {
    throw Error(`当前 OpenCode 版本不支持读取${label}`);
  }
  const result = await list(directory ? { location: { directory } } : undefined);
  return extractList(result);
}

function extractModelCatalog(items: unknown[]): OceanusRpcModelEntry[] {
  const byId = new Map<string, OceanusRpcModelEntry>();
  for (const item of items) {
    if (!isObject(item)) continue;
    const type = typeof item.type === 'string' ? item.type : undefined;
    if (type && type !== 'chat') continue;
    const provider = typeof item.providerID === 'string'
      ? item.providerID
      : typeof item.providerId === 'string'
        ? item.providerId
        : '';
    const model = typeof item.id === 'string'
      ? item.id
      : typeof item.modelID === 'string'
        ? item.modelID
        : '';
    if (!provider || !model) continue;
    const id = `${provider}/${model}`;
    const variants = Array.isArray(item.variants)
      ? item.variants
          .map((variant) => {
            if (typeof variant === 'string') return variant;
            if (isObject(variant) && typeof variant.id === 'string') return variant.id;
            return '';
          })
          .filter((variant) => variant.length > 0)
      : [];
    const name = typeof item.name === 'string' ? item.name : undefined;
    const existing = byId.get(id);
    if (existing) {
      const merged = new Set([...existing.variants, ...variants]);
      existing.variants = [...merged];
      if (!existing.name && name) existing.name = name;
      continue;
    }
    byId.set(id, { id, ...(name ? { name } : {}), variants });
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

function extractAgentPrompts(items: unknown[]): Record<string, string> {
  const prompts: Record<string, string> = {};
  for (const item of items) {
    if (!isObject(item) || typeof item.system !== 'string') continue;
    const keys: string[] = [];
    if (typeof item.id === 'string') keys.push(item.id);
    if (typeof item.name === 'string') keys.push(item.name);
    for (const key of keys) {
      if (Object.hasOwn(roles, key)) prompts[key] = item.system;
    }
  }
  return prompts;
}

export function createGuiRpcHandlers(ctx: GuiRpcContext, locationDirectory?: string) {
  const implicitDirectory =
    typeof locationDirectory === 'string' && locationDirectory.trim().length > 0
      ? locationDirectory.trim()
      : typeof ctx.location?.directory === 'string' && ctx.location.directory.trim().length > 0
        ? ctx.location.directory.trim()
        : typeof ctx.directory === 'string' && ctx.directory.trim().length > 0
          ? ctx.directory.trim()
          : '';

  const resolvedDirectory = (input: unknown): string => {
    const dir = directoryOf(input, ctx.location?.directory);
    return dir || implicitDirectory;
  };

  const wrap = async <T>(run: () => T | Promise<T>): Promise<T | { ok: false; error: string }> => {
    try {
      return await run();
    } catch (error) {
      return { ok: false, error: messageOf(error) };
    }
  };

  return {
    snapshot: (input: unknown) =>
      wrap(() => {
        const directory = directoryOf(input, ctx.location?.directory);
        const files: Files = loadLayerFiles(directory || null);
        return { ok: true as const, files };
      }),

    catalog: (input: unknown) =>
      wrap(async () => {
        const directory = resolvedDirectory(input);
        const items = await listDomain(ctx.model, '模型目录', directory);
        return { ok: true as const, models: extractModelCatalog(items) };
      }),

    prompts: (input: unknown) =>
      wrap(async () => {
        const directory = resolvedDirectory(input);
        const items = await listDomain(ctx.agent, '运行时提示词', directory);
        return { ok: true as const, prompts: extractAgentPrompts(items) };
      }),

    apply: (input: unknown) =>
      wrap(() => {
        if (!isObject(input)) throw Error('保存请求格式错误');
        const directory = directoryOf(input, ctx.location?.directory);
        if (!isObject(input.edit)) throw Error('编辑请求格式错误');
        const edit = parseEdit(input.edit);
        if (edit.scope === 'project' && !directory) {
          throw Error('未选择当前项目，无法编辑项目配置');
        }
        const expected = parseExpectedFiles(input.expected);
        if (input.dryRun === true) {
          const updated = applyEdit(expected, edit);
          return { ok: true as const, files: { ...expected, [edit.scope]: updated } };
        }
        const latest = loadLayerFiles(directory || null);
        assertFresh(expected, latest);
        const updated = applyEdit(latest, edit);
        writeLayerAtomic(updated);
        return { ok: true as const, files: { ...latest, [edit.scope]: updated } };
      }),
  };
}

export type GuiRpcHandlers = ReturnType<typeof createGuiRpcHandlers>;

export async function registerGuiRpc(
  ctx: GuiRpcContext,
  locationDirectory?: string,
): Promise<{ dispose?: () => Promise<void> | void } | null> {
  if (typeof ctx.rpc?.register !== 'function') return null;
  const handlers = createGuiRpcHandlers(ctx, locationDirectory);
  const registration = await ctx.rpc.register(OceanusRpc, handlers as Record<string, (input: any, context?: unknown) => Promise<unknown>>);
  return registration ?? {};
}
