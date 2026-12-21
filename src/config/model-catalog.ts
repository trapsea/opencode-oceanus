/**
 * 实时模型目录与「最新模型」选取。
 *
 * `/oceanus-config` 与 `oceanus_config_generate` 不再只依赖
 * `vendor-blueprints.ts` 里的固定模型 ID：调用时优先通过 models.dev API
 * （`https://models.dev/api.json`，见 `models-dev.ts`）获取最新模型目录，
 * 并用宿主 `ctx.model.list()` 限定当前可用 provider、补齐自定义 provider
 * 与其独有模型条目；随后为每个 provider 自动选取「最新主力模型 + 最新
 * 轻量模型」，据此生成 9 个 agent 的 preset。
 *
 * 选取规则（确定性、可测试）：
 * - 只看聊天模型（`type` 缺省或为 `chat`）、未禁用（`enabled !== false`）、
 *   非 `deprecated`、且未显式声明 `capabilities.tools === false` 的模型；
 * - 优先 `status === 'active'`，没有 active 时才回退 beta/alpha；
 * - 主力模型：按 `time.released` 降序；若最新模型是「基础模型的 fast/mini/flash
 *   派生变体」（同 provider 存在去掉后缀的基础模型 ID），则优先非派生模型；
 *   随后依次按非轻量命名、价格降序、版本号降序、ID 升序稳定排序；
 * - 轻量模型：在带 fast/mini/flash 等轻量命名的模型中选择，按发布时间降序、
 *   价格升序、ID 升序；没有轻量模型时复用主力模型（配合 variant 降档）；
 * - variant 仅在模型实际声明的 variants 中选取；不存在的档位不写入。
 *
 * models.dev 不可用或调用失败时回退宿主 `ctx.model.list()`；宿主也不支持
 * （旧宿主）时返回 `unsupported` / `error`，调用方回退到内置厂商 blueprint，
 * 保持向后兼容。
 */
import type { AgentOverrideConfig } from './schema';
import type { Preset } from './presets';
import {
  getVendorBlueprint,
  listVendorBlueprints,
  type VendorBlueprint,
} from './vendor-blueprints';
import { parseModelsDevCatalog } from './models-dev';

/** 从宿主模型目录提取的精简模型信息。 */
export interface LiveModel {
  providerID: string;
  /** 模型原始 ID（不含 provider 前缀）。 */
  modelID: string;
  /** 完整引用：`provider/model`。 */
  id: string;
  name: string;
  variants: string[];
  /** `time.released` 时间戳（毫秒）；缺失为 0。 */
  released: number;
  /** 用于排序的粗略价格信号（cost 数组 input + output 的最大值）；缺失为 0。 */
  price: number;
  status: string;
  /** 模型目录来源的 provider 展示名（models.dev 提供；宿主目录产生时缺省）。 */
  providerName?: string;
}

export type LiveCatalogStatus = 'ok' | 'unsupported' | 'error';

export interface LiveModelCatalog {
  status: LiveCatalogStatus;
  /** 模型数据来源：models.dev 实时 API（含宿主自定义 provider 合并）或宿主模型目录。 */
  origin?: 'models-dev' | 'host';
  models: LiveModel[];
  vendors: VendorBlueprint[];
  error?: string;
}

export type ModelListProvider = () => unknown | Promise<unknown>;
export type ModelCatalogLoader = () => Promise<LiveModelCatalog> | LiveModelCatalog;

export interface ModelCatalogOptions {
  /** 宿主 ctx.model.list() 的查询函数（用于限定当前可用 provider / 合并自定义 provider）。 */
  listHostModels?: ModelListProvider;
  /** models.dev API JSON 的拉取函数（默认由入口注入 fetchModelsDevJson）。 */
  fetchModelsDev?: () => unknown | Promise<unknown>;
}

const LIGHT_TOKENS: ReadonlySet<string> = new Set([
  'ultrafast',
  'ultraspeed',
  'instant',
  'turbo',
  'flash',
  'fast',
  'mini',
  'nano',
  'lite',
  'light',
  'small',
  'haiku',
  'air',
  'micro',
  'tiny',
]);

const LIGHT_SUFFIX = /[-_.](ultrafast|ultraspeed|flash|fast|mini|nano|lite|light|small|haiku|air|micro|tiny|instant|turbo)$/i;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asFiniteNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function extractItems(result: unknown): unknown[] {
  if (Array.isArray(result)) return result;
  if (isObject(result)) {
    if (Array.isArray(result.data)) return result.data;
    if (Array.isArray(result.items)) return result.items;
  }
  return [];
}

function extractPrice(cost: unknown): number {
  if (!Array.isArray(cost)) return 0;
  let max = 0;
  for (const entry of cost) {
    if (!isObject(entry)) continue;
    const input = asFiniteNumber(entry.input);
    const output = asFiniteNumber(entry.output);
    const total = input + output;
    if (total > max) max = total;
  }
  return max;
}

function extractVariants(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const variants: string[] = [];
  for (const item of raw) {
    let id = '';
    if (typeof item === 'string') id = item;
    else if (isObject(item) && typeof item.id === 'string') id = item.id;
    id = id.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    variants.push(id);
  }
  return variants;
}

/**
 * 解析 `ctx.model.list()` / `opencode api model.list` 的返回值为 LiveModel 列表。
 * 兼容 `{ data: [...] }`、`{ items: [...] }` 与裸数组。
 */
export function extractLiveModels(result: unknown): LiveModel[] {
  const byId = new Map<string, LiveModel>();
  for (const item of extractItems(result)) {
    if (!isObject(item)) continue;
    const type = typeof item.type === 'string' ? item.type : undefined;
    if (type && type !== 'chat') continue;
    const providerID = asString(item.providerID) || asString(item.providerId);
    if (!providerID) continue;
    // 真实 Model.Info 中 `id` 才是可选择/可写入配置的模型标识（例如
    // `gpt-6.3-astra-fast`），`modelID` 可能是基础模型 ID（`gpt-6.3-astra`）；
    // 因此优先取 `id`，仅在缺失时回退 `modelID`。
    let modelID = asString(item.id) || asString(item.modelID);
    if (!modelID) continue;
    if (modelID.startsWith(`${providerID}/`)) {
      modelID = modelID.slice(providerID.length + 1);
    }
    if (!modelID) continue;
    if (item.enabled === false) continue;
    const status = asString(item.status) || 'active';
    if (status === 'deprecated') continue;
    const capabilities = isObject(item.capabilities) ? item.capabilities : undefined;
    if (capabilities && capabilities.tools === false) continue;
    const id = `${providerID}/${modelID}`;
    const name = asString(item.name) || modelID;
    const variants = extractVariants(item.variants);
    const time = isObject(item.time) ? item.time : undefined;
    const released = Math.max(
      asFiniteNumber(time?.released),
      asFiniteNumber(item.released),
    );
    const price = extractPrice(item.cost);
    const existing = byId.get(id);
    if (existing) {
      const merged = new Set([...existing.variants, ...variants]);
      existing.variants = [...merged];
      if (!existing.name) existing.name = name;
      if (released > existing.released) existing.released = released;
      if (price > existing.price) existing.price = price;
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
      status,
    });
  }
  return [...byId.values()];
}

function tokensOf(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

function hasLightToken(text: string): boolean {
  return tokensOf(text).some((token) => LIGHT_TOKENS.has(token));
}

function stripLightSuffix(modelID: string): string | undefined {
  const match = modelID.match(LIGHT_SUFFIX);
  if (!match || match.index === undefined || match.index <= 0) return undefined;
  return modelID.slice(0, match.index);
}

function numericTokens(text: string): number[] {
  return (text.match(/\d+/g) ?? []).map((part) => Number(part));
}

function compareNumericDesc(a: string, b: string): number {
  const left = numericTokens(a);
  const right = numericTokens(b);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const diff = (right[index] ?? 0) - (left[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

interface ProviderSelection {
  primary: LiveModel;
  light: LiveModel;
}

function comparePrimary(a: LiveModel, b: LiveModel): number {
  const byReleased = b.released - a.released;
  if (byReleased !== 0) return byReleased;
  const aLightName = hasLightToken(a.modelID) || hasLightToken(a.name);
  const bLightName = hasLightToken(b.modelID) || hasLightToken(b.name);
  if (aLightName !== bLightName) return aLightName ? 1 : -1;
  const byPrice = b.price - a.price;
  if (byPrice !== 0) return byPrice;
  const byVersion = compareNumericDesc(
    `${a.modelID} ${a.name}`,
    `${b.modelID} ${b.name}`,
  );
  if (byVersion !== 0) return byVersion;
  return a.id.localeCompare(b.id);
}

function compareLight(a: LiveModel, b: LiveModel): number {
  const byReleased = b.released - a.released;
  if (byReleased !== 0) return byReleased;
  const byPrice = a.price - b.price;
  if (byPrice !== 0) return byPrice;
  return a.id.localeCompare(b.id);
}

function selectLatestModels(providerModels: LiveModel[]): ProviderSelection | undefined {
  const active = providerModels.filter((model) => model.status.toLowerCase() === 'active');
  const pool = active.length > 0
    ? active
    : providerModels.filter((model) => model.status.toLowerCase() !== 'deprecated');
  if (pool.length === 0) return undefined;

  const ids = new Set(pool.map((model) => model.modelID.toLowerCase()));
  const derivedLightIds = new Set<string>();
  for (const model of pool) {
    const base = stripLightSuffix(model.modelID);
    if (base && ids.has(base.toLowerCase())) {
      derivedLightIds.add(model.id);
    }
  }

  const primaryPool = pool.filter((model) => !derivedLightIds.has(model.id));
  const primary = [...(primaryPool.length > 0 ? primaryPool : pool)].sort(comparePrimary)[0] as LiveModel;

  const lightCandidates = pool.filter(
    (model) => hasLightToken(model.modelID) || hasLightToken(model.name),
  );
  const light = lightCandidates.length > 0
    ? [...lightCandidates].sort(compareLight)[0] as LiveModel
    : primary;

  return { primary, light };
}

function pickVariant(model: LiveModel, preferred: readonly string[]): string | undefined {
  for (const level of preferred) {
    const found = model.variants.find((variant) => variant.toLowerCase() === level);
    if (found) return found;
  }
  return undefined;
}

/** 由主力 / 轻量模型构造完整的 9-agent preset（variant 仅从模型实际提供的档位选择）。 */
export function buildPresetFromModels(primary: LiveModel, light: LiveModel): Preset {
  const high = (model: LiveModel) =>
    pickVariant(model, ['high', 'max', 'xhigh', 'thinking']);
  const medium = (model: LiveModel) =>
    pickVariant(model, ['medium', 'high', 'max', 'xhigh']);
  const low = (model: LiveModel) =>
    pickVariant(model, ['low', 'minimal', 'none']);
  const withVariant = (
    model: LiveModel,
    variant: string | undefined,
  ): AgentOverrideConfig =>
    variant ? { model: model.id, variant } : { model: model.id };

  return {
    oceanus: withVariant(primary, medium(primary)),
    sisyphus: withVariant(primary, medium(primary)),
    prometheus: withVariant(primary, high(primary)),
    oracle: withVariant(primary, high(primary)),
    librarian: withVariant(light, low(light)),
    explorer: withVariant(light, low(light)),
    designer: withVariant(primary, medium(primary)),
    fixer: withVariant(primary, low(primary)),
    observer: withVariant(primary, medium(primary)),
  };
}

function staticPrefixIdentity(providerID: string): { name: string; displayName: string } | undefined {
  const lower = providerID.toLowerCase();
  const prefixMatches = listVendorBlueprints().filter(
    (blueprint) => blueprint.providerPrefix.toLowerCase() === lower,
  );
  const preferred =
    prefixMatches.find((blueprint) => blueprint.name.toLowerCase() === lower) ??
    prefixMatches.find((blueprint) => blueprint.name !== 'default') ??
    prefixMatches[0];
  if (!preferred) return undefined;
  return { name: preferred.name, displayName: preferred.displayName };
}

/** 根据当前模型目录构建动态厂商蓝图（每个可用 provider 一套预设）。 */
export function buildLiveVendorBlueprints(models: readonly LiveModel[]): VendorBlueprint[] {
  const groups = new Map<string, LiveModel[]>();
  for (const model of models) {
    const list = groups.get(model.providerID);
    if (list) list.push(model);
    else groups.set(model.providerID, [model]);
  }
  const identities = new Map<string, { name: string; displayName: string }>();
  const usedNames = new Set<string>();
  // 第一轮：provider 前缀匹配内置 blueprint 的优先占用 blueprint 名称
  //（如 zai-coding-plan → zai，保持既有 zai preset 指向 Coding Plan 的语义）。
  for (const providerID of groups.keys()) {
    const identity = staticPrefixIdentity(providerID);
    if (!identity) continue;
    const key = identity.name.toLowerCase();
    if (usedNames.has(key)) continue;
    usedNames.add(key);
    identities.set(providerID, identity);
  }
  // 第二轮：其余 provider 使用原生 providerID；若与已占用名冲突则追加序号后缀。
  for (const providerID of groups.keys()) {
    if (identities.has(providerID)) continue;
    let name = providerID;
    if (usedNames.has(name.toLowerCase())) {
      let suffix = 2;
      let candidate = `${providerID}-${suffix}`;
      while (usedNames.has(candidate.toLowerCase())) {
        suffix += 1;
        candidate = `${providerID}-${suffix}`;
      }
      name = candidate;
    }
    usedNames.add(name.toLowerCase());
    identities.set(providerID, { name, displayName: providerID });
  }
  const blueprints: VendorBlueprint[] = [];
  for (const [providerID, providerModels] of groups) {
    const selection = selectLatestModels(providerModels);
    if (!selection) continue;
    const identity = identities.get(providerID) ?? { name: providerID, displayName: providerID };
    const providerName = providerModels.find(
      (model) => typeof model.providerName === 'string' && model.providerName.trim().length > 0,
    )?.providerName;
    const { primary, light } = selection;
    blueprints.push({
      name: identity.name,
      displayName: providerName?.trim() || identity.displayName,
      providerPrefix: providerID,
      description: `当前 OpenCode 模型目录：主力 ${primary.id} / 轻量 ${light.id}。`,
      supportsVariant: primary.variants.length > 0 || light.variants.length > 0,
      preset: buildPresetFromModels(primary, light),
    });
  }
  return blueprints.sort((a, b) => a.name.localeCompare(b.name));
}

/** 由一批 LiveModel 构造 LiveModelCatalog。 */
export function createLiveModelCatalog(
  models: LiveModel[],
  origin: 'models-dev' | 'host' = 'host',
): LiveModelCatalog {
  return {
    status: 'ok',
    origin,
    models,
    vendors: buildLiveVendorBlueprints(models),
  };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 加载实时模型目录：
 * 1. 优先使用外部 models.dev API 的模型数据（解析 release_date / reasoning_options 等）；
 *    若同时能读取宿主 `ctx.model.list()`，则用宿主当前可用 provider 限定范围，并为
 *    models.dev 中不存在的自定义 provider（如 company）合并宿主目录模型；
 * 2. models.dev 不可用/失败时回退宿主模型目录；
 * 3. 两者都不可用时返回 unsupported / error，由调用方回退内置 blueprint。
 *
 * 传入函数参数时等价于仅提供 listHostModels（兼容旧调用）。
 */
export async function loadLiveModelCatalog(
  input?: ModelListProvider | ModelCatalogOptions,
): Promise<LiveModelCatalog> {
  const options: ModelCatalogOptions =
    typeof input === 'function' ? { listHostModels: input } : (input ?? {});

  let hostModels: LiveModel[] = [];
  let hostAttempted = false;
  let hostReturned = false;
  let hostError: string | undefined;
  if (options.listHostModels) {
    hostAttempted = true;
    try {
      const raw = await options.listHostModels();
      if (raw !== undefined && raw !== null) {
        hostReturned = true;
        hostModels = extractLiveModels(raw);
      }
    } catch (error) {
      hostError = errorText(error);
    }
  }

  let devModels: LiveModel[] = [];
  let devAttempted = false;
  let devReturned = false;
  let devError: string | undefined;
  if (options.fetchModelsDev) {
    devAttempted = true;
    try {
      const raw = await options.fetchModelsDev();
      if (raw !== undefined && raw !== null) {
        devReturned = true;
        devModels = parseModelsDevCatalog(raw);
      }
    } catch (error) {
      devError = errorText(error);
    }
  }

  if (devModels.length > 0) {
    const devProviders = new Set(devModels.map((model) => model.providerID));
    const devIds = new Set(devModels.map((model) => model.id));
    const hostProviders = new Set(hostModels.map((model) => model.providerID));
    let merged: LiveModel[] = [];
    if (hostProviders.size > 0) {
      // 只保留宿主当前可用的 provider。对 models.dev 中存在的 provider，
      // 以 models.dev 模型为主（最新元数据），并补上宿主独有模型条目
      // （如 fast 派生模型或自定义 provider company），避免丢失宿主可用档位。
      const mergedById = new Map<string, LiveModel>();
      for (const model of devModels) {
        if (hostProviders.has(model.providerID)) mergedById.set(model.id, model);
      }
      for (const model of hostModels) {
        if (!mergedById.has(model.id)) mergedById.set(model.id, model);
      }
      merged = [...mergedById.values()];
    } else {
      // 没有宿主目录信息时，按内置 blueprint 的 provider 前缀收敛，
      // 避免把 models.dev 上 300+ 个 provider 全部暴露给用户。
      const defaultProviders = new Set(
        listVendorBlueprints().map((vendor) => vendor.providerPrefix),
      );
      merged = devModels.filter((model) => defaultProviders.has(model.providerID));
    }
    if (merged.length > 0) {
      const origin: 'models-dev' | 'host' = merged.some((model) => devIds.has(model.id))
        ? 'models-dev'
        : 'host';
      return createLiveModelCatalog(merged, origin);
    }
    if (hostModels.length > 0) {
      return createLiveModelCatalog(hostModels, 'host');
    }
  }

  if (hostModels.length > 0) {
    return createLiveModelCatalog(hostModels, 'host');
  }

  if (!hostAttempted && !devAttempted) {
    return { status: 'unsupported', models: [], vendors: [] };
  }
  const errors = [hostError, devError].filter((value): value is string => Boolean(value));
  if (errors.length > 0) {
    return { status: 'error', models: [], vendors: [], error: errors.join('；') };
  }
  if (hostReturned || devReturned) {
    return {
      status: 'ok',
      origin: devReturned ? 'models-dev' : 'host',
      models: [],
      vendors: [],
    };
  }
  return { status: 'unsupported', models: [], vendors: [] };
}

function blueprintForProvider(
  name: string,
  displayName: string,
  providerID: string,
  providerModels: LiveModel[],
): VendorBlueprint | undefined {
  const selection = selectLatestModels(providerModels);
  if (!selection) return undefined;
  const { primary, light } = selection;
  return {
    name,
    displayName,
    providerPrefix: providerID,
    description: `当前 OpenCode 模型目录：主力 ${primary.id} / 轻量 ${light.id}。`,
    supportsVariant: primary.variants.length > 0 || light.variants.length > 0,
    preset: buildPresetFromModels(primary, light),
  };
}

/**
 * 按用户请求的 vendor 名解析当前模型目录中的厂商配置：
 * 1) 动态厂商 preset 名/provider 前缀精确匹配（及大小写宽松匹配）；
 * 2) 内置 blueprint 别名（例如 `default` 复用 `ollama-cloud` 当前最新模型）；
 * 未命中返回 undefined。
 */
export function resolveLiveVendorBlueprint(
  catalog: LiveModelCatalog,
  requested: string,
): VendorBlueprint | undefined {
  if (catalog.status !== 'ok') return undefined;
  const vendor = requested.trim();
  if (!vendor) return undefined;
  const lower = vendor.toLowerCase();
  const direct =
    catalog.vendors.find((entry) => entry.name === vendor) ??
    catalog.vendors.find((entry) => entry.providerPrefix === vendor) ??
    catalog.vendors.find((entry) => entry.name.toLowerCase() === lower) ??
    catalog.vendors.find((entry) => entry.providerPrefix.toLowerCase() === lower);
  if (direct) {
    return direct.name === vendor
      ? direct
      : { ...direct, name: vendor };
  }
  const staticBlueprint = getVendorBlueprint(vendor);
  if (staticBlueprint) {
    const providerModels = catalog.models.filter(
      (model) => model.providerID === staticBlueprint.providerPrefix,
    );
    const resolved = blueprintForProvider(
      staticBlueprint.name,
      staticBlueprint.displayName,
      staticBlueprint.providerPrefix,
      providerModels,
    );
    if (resolved) {
      return vendor === staticBlueprint.name
        ? resolved
        : { ...resolved, name: vendor, displayName: staticBlueprint.displayName };
    }
  }
  return undefined;
}

/** 在模型目录中按 `provider/model` 或模型 id 查找模型。 */
export function resolveLiveModel(
  catalog: LiveModelCatalog,
  input: string,
  defaultProviderID?: string,
): LiveModel | undefined {
  if (catalog.status !== 'ok') return undefined;
  const raw = input.trim();
  if (!raw) return undefined;
  const slash = raw.indexOf('/');
  if (slash > 0 && slash < raw.length - 1) {
    const providerID = raw.slice(0, slash);
    const modelID = raw.slice(slash + 1);
    const byFullRef = catalog.models.find(
      (model) => model.providerID === providerID && model.modelID === modelID,
    );
    if (byFullRef) return byFullRef;
  }
  // 模型 id 自身可能包含 `/`（如 OpenRouter 的 `vendor/model`）：回退按原始 id 查找。
  const matches = catalog.models.filter(
    (model) =>
      model.modelID === raw &&
      (defaultProviderID === undefined || model.providerID === defaultProviderID),
  );
  if (matches.length === 1) return matches[0];
  if (defaultProviderID) {
    return catalog.models.find(
      (model) => model.providerID === defaultProviderID && model.modelID === raw,
    );
  }
  return undefined;
}

/** 为不在当前厂商列表中的自定义 preset 构造蓝图（显式模型来自当前目录）。 */
export function buildCustomLiveBlueprint(
  name: string,
  primary: LiveModel,
  light: LiveModel,
): VendorBlueprint {
  return {
    name,
    displayName: name,
    providerPrefix: primary.providerID,
    description: `自定义 preset（模型来自当前 OpenCode 模型目录）：主力 ${primary.id} / 轻量 ${light.id}。`,
    supportsVariant: primary.variants.length > 0 || light.variants.length > 0,
    preset: buildPresetFromModels(primary, light),
  };
}
