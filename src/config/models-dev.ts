/**
 * models.dev 模型目录 API 适配：
 * `/oceanus-config` 在调用时拉取 `https://models.dev/api.json`，解析各 provider
 * 当前最新模型（release_date、status、tool_call、reasoning_options / effort
 * 档位等），供 `oceanus_config_generate` 生成最新的 Oceanus preset。
 *
 * 解析以 `LiveModel` 表达，选取规则（最新主力/轻量、轻量派生识别、variant 映射）
 * 复用 `model-catalog.ts`，避免两套目录来源产生不同语义。
 */
import type { LiveModel } from './model-catalog';

export const MODELS_DEV_URL = 'https://models.dev/api.json';
export const MODELS_DEV_TIMEOUT_MS = 20_000;

export interface ModelsDevFetchOptions {
  url?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseDate(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function numberOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function parsePrice(cost: unknown): number {
  if (!isObject(cost)) return 0;
  let max = numberOrZero(cost.input) + numberOrZero(cost.output);
  const tierGroups = [cost.tiers, cost.context_over_200k];
  for (const group of tierGroups) {
    if (Array.isArray(group)) {
      for (const entry of group) {
        if (!isObject(entry)) continue;
        const total = numberOrZero(entry.input) + numberOrZero(entry.output);
        if (total > max) max = total;
      }
    } else if (isObject(group)) {
      const total = numberOrZero(group.input) + numberOrZero(group.output);
      if (total > max) max = total;
    }
  }
  const textCost = isObject(cost.text) ? cost.text : undefined;
  if (textCost) {
    const input = isObject(textCost.input) ? numberOrZero(textCost.input.price) : 0;
    const output = isObject(textCost.output) ? numberOrZero(textCost.output.price) : 0;
    if (input + output > max) max = input + output;
  }
  return max;
}

/** 从 models.dev 的 `reasoning_options` 还原 OpenCode 可识别的 variant 档位。 */
function variantsFor(model: Record<string, unknown>): string[] {
  const options = Array.isArray(model.reasoning_options) ? model.reasoning_options : [];
  const efforts: string[] = [];
  let hasToggle = false;
  for (const option of options) {
    if (!isObject(option)) continue;
    if (option.type === 'toggle') hasToggle = true;
    if (option.type === 'effort' && Array.isArray(option.values)) {
      for (const value of option.values) {
        if (typeof value === 'string' && value.trim().length > 0) {
          const normalized = value.trim();
          if (!efforts.includes(normalized)) efforts.push(normalized);
        }
      }
    }
  }
  const variants: string[] = [];
  const push = (value: string) => {
    if (!variants.includes(value)) variants.push(value);
  };
  if (efforts.length > 0) {
    if (hasToggle) push('none');
    for (const effort of efforts) push(effort);
  } else if (hasToggle) {
    // OpenCode 对纯 toggle 推理模型暴露 none / thinking 两档。
    push('none');
    push('thinking');
  }
  return variants;
}

/**
 * 解析 `https://models.dev/api.json` 的返回值为 LiveModel 列表。
 * 过滤非 chat、deprecated、不支持工具调用或非文本输出的模型。
 */
export function parseModelsDevCatalog(raw: unknown): LiveModel[] {
  if (!isObject(raw)) return [];
  const byId = new Map<string, LiveModel>();
  for (const [providerKey, providerRaw] of Object.entries(raw)) {
    if (!isObject(providerRaw)) continue;
    const providerID =
      typeof providerRaw.id === 'string' && providerRaw.id.trim().length > 0
        ? providerRaw.id.trim()
        : providerKey;
    if (!providerID) continue;
    const providerName =
      typeof providerRaw.name === 'string' && providerRaw.name.trim().length > 0
        ? providerRaw.name.trim()
        : providerID;
    const modelsRaw = isObject(providerRaw.models) ? providerRaw.models : undefined;
    if (!modelsRaw) continue;
    for (const [modelKey, modelRaw] of Object.entries(modelsRaw)) {
      if (!isObject(modelRaw)) continue;
      const type = typeof modelRaw.type === 'string' ? modelRaw.type : undefined;
      if (type && type !== 'chat') continue;
      const statusRaw = typeof modelRaw.status === 'string' ? modelRaw.status.toLowerCase() : 'active';
      if (statusRaw === 'deprecated') continue;
      if (modelRaw.tool_call === false) continue;
      if (
        isObject(modelRaw.capabilities) &&
        isObject(modelRaw.capabilities.tools) &&
        modelRaw.capabilities.tools.supported === false
      ) {
        continue;
      }
      const modalities = isObject(modelRaw.modalities) ? modelRaw.modalities : undefined;
      if (Array.isArray(modalities?.output) && modalities.output.length > 0) {
        const hasTextOutput = modalities.output.some(
          (entry) => typeof entry === 'string' && (entry === 'text' || entry.startsWith('text/')),
        );
        if (!hasTextOutput) continue;
      }
      const modelID =
        typeof modelRaw.id === 'string' && modelRaw.id.trim().length > 0
          ? modelRaw.id.trim()
          : modelKey;
      if (!modelID) continue;
      const id = `${providerID}/${modelID}`;
      const released = parseDate(modelRaw.release_date) || parseDate(modelRaw.last_updated);
      const variants = variantsFor(modelRaw);
      const price = parsePrice(modelRaw.cost);
      const name =
        typeof modelRaw.name === 'string' && modelRaw.name.trim().length > 0
          ? modelRaw.name.trim()
          : modelID;
      const existing = byId.get(id);
      if (existing) {
        const merged = new Set([...existing.variants, ...variants]);
        existing.variants = [...merged];
        if (!existing.name) existing.name = name;
        if (released > existing.released) existing.released = released;
        if (price > existing.price) existing.price = price;
        if (existing.status !== 'active' && statusRaw === 'active') existing.status = statusRaw;
        continue;
      }
      byId.set(id, {
        providerID,
        modelID,
        id,
        name,
        variants,
        released,
        price,
        status: statusRaw,
        providerName,
      });
    }
  }
  return [...byId.values()];
}

/** 拉取 models.dev 模型目录 JSON；网络/HTTP 错误抛出由调用方 fail-open 处理。 */
export async function fetchModelsDevJson(options: ModelsDevFetchOptions = {}): Promise<unknown> {
  const url = options.url ?? process.env.OCEANUS_MODELS_DEV_URL ?? MODELS_DEV_URL;
  const timeoutMs = options.timeoutMs ?? MODELS_DEV_TIMEOUT_MS;
  const fetchFn = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetchFn) {
    throw new Error('当前运行环境不支持 fetch，无法读取 models.dev 模型目录');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(url, {
      headers: {
        accept: 'application/json',
        'user-agent': 'opencode-oceanus',
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`models.dev API 返回 HTTP ${response.status}`);
    }
    return await response.json();
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`读取 models.dev API 超时（${timeoutMs}ms）`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
