/**
 * oceanus_config_generate 工具：把厂商预设落盘为用户级配置 preset。
 *
 * 供 oceanus agent 在 `/oceanus-config` 对话流程中调用；写入动作由确定性
 * 代码完成（动态选取最新模型 → writePreset），不让 LLM 手写 JSON。
 *
 * 语义：
 * - 优先读取宿主 `ctx.model.list()` 当前模型目录，为每个可用 provider
 *   自动选取最新主力/轻量模型；vendor 可为当前可用 preset 名、provider ID
 *   或内置 blueprint 别名；
 * - 也可通过 primaryModel / lightModel 显式指定模型（`provider/model`
 *   或当前厂商下的模型 id）；自定义 preset 名称需至少提供 primaryModel；
 * - 宿主不支持模型目录时回退内置厂商 blueprint（旧宿主向后兼容）；
 * - overwrite=false 时同名 preset 已存在返回 conflict（由 agent 问用户是否
 *   覆盖后重试 overwrite=true）；
 * - activate=true 时同时把顶层 preset 字段切换为该厂商（落盘语义，
 *   下次 reload/新会话生效；当前会话立即切换用 `/preset <name>`）；
 * - 任何分支不抛异常，统一结构化 result（与现有工具 fail-open 语义一致）。
 */
import {
  getVendorBlueprint,
  listVendorBlueprints,
  type VendorBlueprint,
} from '../config/vendor-blueprints';
import {
  buildCustomLiveBlueprint,
  buildPresetFromModels,
  loadLiveModelCatalog,
  resolveLiveModel,
  resolveLiveVendorBlueprint,
  type LiveModel,
  type LiveModelCatalog,
  type ModelCatalogLoader,
  type ModelListProvider,
} from '../config/model-catalog';
import {
  buildPresetSummary,
  readUserConfig,
  switchPresetOnDisk,
  writePreset,
  type Preset,
  type UserPresetOptions,
} from '../config/presets';
import type { ToolDefinition } from '../runtime/types';

/** 可注入依赖（测试用）。 */
export interface OceanusConfigToolDeps {
  /** 读取用户级配置（默认 presets.readUserConfig）。 */
  readUserConfig?: (configPath?: string) => Record<string, unknown>;
  /** 写入 preset（默认 presets.writePreset）。 */
  writePreset?: (name: string, preset: Preset, options?: UserPresetOptions) => boolean;
  /** 切换激活 preset（默认 presets.switchPresetOnDisk）。 */
  switchPresetOnDisk?: (
    presets: Record<string, Preset>,
    name: string,
    options?: UserPresetOptions,
  ) => { ok: boolean; message: string; summary: string[] };
  /** 用户配置路径选项（测试隔离）。 */
  userPresetOptions?: UserPresetOptions;
  /** 当前 OpenCode 模型目录查询（默认无；单独提供时仅使用宿主目录）。 */
  listModels?: ModelListProvider;
  /** models.dev API JSON 拉取函数（由入口注入；默认无）。 */
  fetchModelsDev?: () => unknown | Promise<unknown>;
  /** 组合后的实时模型目录加载器（入口注入 models.dev + 宿主模型目录）。 */
  loadCatalog?: ModelCatalogLoader;
}

export interface GenerateResult {
  ok: boolean;
  status:
    | 'written'
    | 'conflict'
    | 'unknown-vendor'
    | 'vendor-unavailable'
    | 'no-models'
    | 'model-unavailable'
    | 'error';
  vendor: string;
  message: string;
  summary?: string[];
  availableVendors?: string[];
  /** 本次 preset 的模型来源：实时模型目录 / 自定义显式模型 / 内置 blueprint 回退。 */
  source?: 'catalog' | 'custom' | 'builtin';
  /** 实时模型目录的实际来源（models.dev API 或宿主模型目录）。 */
  catalogOrigin?: 'models-dev' | 'host';
  primaryModel?: string;
  lightModel?: string;
}

export interface GenerateOptions {
  overwrite?: boolean;
  activate?: boolean;
  primaryModel?: string;
  lightModel?: string;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function trimmed(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text.length > 0 ? text : undefined;
}

function modelOfAgent(
  preset: Preset,
  agent: 'oceanus' | 'librarian',
): string | undefined {
  const model = preset[agent]?.model;
  if (typeof model === 'string') return model;
  if (Array.isArray(model) && model.length > 0) {
    const first = model[0];
    if (typeof first === 'string') return first;
    if (first && typeof first === 'object' && typeof first.id === 'string') return first.id;
  }
  return undefined;
}

function parseRefString(
  input: string,
  defaultProviderID: string,
): { providerID: string; modelID: string; id: string } {
  const raw = input.trim();
  const slash = raw.indexOf('/');
  if (slash > 0 && slash < raw.length - 1) {
    const providerID = raw.slice(0, slash);
    const modelID = raw.slice(slash + 1);
    return { providerID, modelID, id: `${providerID}/${modelID}` };
  }
  return { providerID: defaultProviderID, modelID: raw, id: `${defaultProviderID}/${raw}` };
}

function syntheticModel(
  input: string,
  defaultProviderID: string,
): LiveModel {
  const parsed = parseRefString(input, defaultProviderID);
  return {
    providerID: parsed.providerID,
    modelID: parsed.modelID,
    id: parsed.id,
    name: parsed.modelID,
    variants: [],
    released: 0,
    price: 0,
    status: 'active',
  };
}

function modelUnavailableMessage(
  catalog: LiveModelCatalog,
  field: '主力模型' | '轻量模型',
  input: string,
  providerID?: string,
): string {
  const providerModels = catalog.models
    .filter((model) => providerID === undefined || model.providerID === providerID)
    .sort((a, b) => b.released - a.released)
    .slice(0, 8)
    .map((model) => model.id);
  const hint = providerModels.length > 0 ? `可选模型示例：${providerModels.join('、')}` : '当前模型目录中没有可用模型示例。';
  return `当前 OpenCode 模型目录中未找到${field} "${input}"。${hint}`;
}

interface ResolvedModels {
  primary: LiveModel;
  light: LiveModel;
}

function resolveModelsWithOverrides(
  catalog: LiveModelCatalog,
  resolvedVendor: VendorBlueprint | undefined,
  vendor: string,
  options: GenerateOptions,
): ResolvedModels | { error: string } {
  const primaryInput = trimmed(options.primaryModel);
  const lightInput = trimmed(options.lightModel);
  const providerID = resolvedVendor?.providerPrefix;
  const defaultPrimaryRef = resolvedVendor ? modelOfAgent(resolvedVendor.preset, 'oceanus') : undefined;
  const defaultLightRef = resolvedVendor ? modelOfAgent(resolvedVendor.preset, 'librarian') : undefined;

  let primary: LiveModel | undefined;
  if (primaryInput) {
    primary = resolveLiveModel(catalog, primaryInput, providerID);
    if (!primary) {
      return { error: modelUnavailableMessage(catalog, '主力模型', primaryInput, providerID) };
    }
  } else if (defaultPrimaryRef) {
    primary = resolveLiveModel(catalog, defaultPrimaryRef);
    if (!primary) {
      return { error: `未能解析当前厂商的主力模型 "${defaultPrimaryRef}"。` };
    }
  } else {
    return {
      error: `自定义 preset "${vendor}" 需要提供 primaryModel（主力模型，格式 provider/model 或模型 id）。`,
    };
  }

  let light: LiveModel | undefined;
  if (lightInput) {
    light = resolveLiveModel(catalog, lightInput, providerID ?? primary.providerID);
    if (!light) {
      return { error: modelUnavailableMessage(catalog, '轻量模型', lightInput, providerID) };
    }
  } else if (defaultLightRef) {
    light = resolveLiveModel(catalog, defaultLightRef) ?? undefined;
  }
  light = light ?? primary;
  return { primary, light };
}

function buildBlueprintWithModels(
  name: string,
  displayName: string,
  primary: LiveModel,
  light: LiveModel,
  description?: string,
): VendorBlueprint {
  return {
    name,
    displayName,
    providerPrefix: primary.providerID,
    description:
      description ?? `模型来自当前 OpenCode 模型目录：主力 ${primary.id} / 轻量 ${light.id}。`,
    supportsVariant: primary.variants.length > 0 || light.variants.length > 0,
    preset: buildPresetFromModels(primary, light),
  };
}

function buildStaticWithOverrides(
  blueprint: VendorBlueprint,
  vendor: string,
  options: GenerateOptions,
): VendorBlueprint {
  const primaryInput = trimmed(options.primaryModel);
  const lightInput = trimmed(options.lightModel);
  const primary = primaryInput
    ? syntheticModel(primaryInput, blueprint.providerPrefix)
    : syntheticModel(modelOfAgent(blueprint.preset, 'oceanus') ?? '', blueprint.providerPrefix);
  const light = lightInput
    ? syntheticModel(lightInput, blueprint.providerPrefix)
    : primaryInput
      ? primary
      : syntheticModel(
          modelOfAgent(blueprint.preset, 'librarian') ?? primary.id,
          blueprint.providerPrefix,
        );
  return buildBlueprintWithModels(
    vendor,
    blueprint.displayName,
    primary,
    light,
    `显式指定模型（宿主未提供模型目录）：主力 ${primary.id} / 轻量 ${light.id}。`,
  );
}

/** 生成（或覆盖）厂商 preset；不抛异常。 */
export async function generateVendorPreset(
  vendorInput: string,
  options: GenerateOptions = {},
  deps: OceanusConfigToolDeps = {},
): Promise<GenerateResult> {
  const vendor = vendorInput.trim();
  if (!vendor) {
    return {
      ok: false,
      status: 'unknown-vendor',
      vendor: vendorInput,
      message: '未知厂商 ""。',
      availableVendors: listVendorBlueprints().map((v) => v.name),
    };
  }

  const catalog = deps.loadCatalog
    ? await deps.loadCatalog()
    : await loadLiveModelCatalog({
        ...(deps.listModels ? { listHostModels: deps.listModels } : {}),
        ...(deps.fetchModelsDev ? { fetchModelsDev: deps.fetchModelsDev } : {}),
      });
  let blueprint: VendorBlueprint | undefined;
  let source: GenerateResult['source'] = 'builtin';
  let catalogNote = '';
  const catalogOrigin = catalog.status === 'ok' ? catalog.origin : undefined;
  const hasModelOverrides =
    trimmed(options.primaryModel) !== undefined || trimmed(options.lightModel) !== undefined;

  if (catalog.status === 'ok') {
    if (catalog.models.length === 0 || catalog.vendors.length === 0) {
      return {
        ok: false,
        status: 'no-models',
        vendor,
        message:
          '当前 OpenCode 未检测到可用的聊天模型。请先在 OpenCode 中配置 provider 凭证/模型后重试；未写入任何配置。',
        availableVendors: [],
      };
    }
    const resolvedVendor = resolveLiveVendorBlueprint(catalog, vendor);
    if (resolvedVendor && !hasModelOverrides) {
      blueprint = resolvedVendor.name === vendor ? resolvedVendor : { ...resolvedVendor, name: vendor };
      source = 'catalog';
    } else if (resolvedVendor) {
      try {
        const models = resolveModelsWithOverrides(catalog, resolvedVendor, vendor, options);
        if ('error' in models) {
          return {
            ok: false,
            status: 'model-unavailable',
            vendor,
            message: models.error,
            availableVendors: catalog.vendors.map((v) => v.name),
          };
        }
        blueprint = buildBlueprintWithModels(
          vendor,
          resolvedVendor.displayName,
          models.primary,
          models.light,
          resolvedVendor.description,
        );
        source = 'catalog';
      } catch (error) {
        return {
          ok: false,
          status: 'error',
          vendor,
          message: `解析当前模型失败: ${messageOf(error)}`,
          availableVendors: catalog.vendors.map((v) => v.name),
        };
      }
    } else if (hasModelOverrides) {
      if (!trimmed(options.primaryModel)) {
        return {
          ok: false,
          status: 'model-unavailable',
          vendor,
          message: `自定义 preset "${vendor}" 需要提供 primaryModel（主力模型）；lightModel 可选，缺省复用主力模型。`,
          availableVendors: catalog.vendors.map((v) => v.name),
        };
      }
      const models = resolveModelsWithOverrides(catalog, undefined, vendor, options);
      if ('error' in models) {
        return {
          ok: false,
          status: 'model-unavailable',
          vendor,
          message: models.error,
          availableVendors: catalog.vendors.map((v) => v.name),
        };
      }
      blueprint = buildCustomLiveBlueprint(vendor, models.primary, models.light);
      source = 'custom';
    } else {
      return {
        ok: false,
        status: 'vendor-unavailable',
        vendor,
        message: `当前 OpenCode 模型目录中未检测到厂商 "${vendor}" 的可用聊天模型。`,
        availableVendors: catalog.vendors.map((v) => v.name),
      };
    }
  } else {
    // 旧宿主（不支持模型目录）或读取失败：回退内置厂商 blueprint。
    const staticBlueprint = getVendorBlueprint(vendor);
    if (!staticBlueprint) {
      return {
        ok: false,
        status: 'unknown-vendor',
        vendor,
        message: `未知厂商 "${vendor}"。`,
        availableVendors: listVendorBlueprints().map((v) => v.name),
      };
    }
    blueprint = hasModelOverrides
      ? buildStaticWithOverrides(staticBlueprint, vendor, options)
      : vendor === staticBlueprint.name
        ? staticBlueprint
        : { ...staticBlueprint, name: vendor };
    source = 'builtin';
    if (catalog.status === 'error') {
      catalogNote = `（读取实时模型目录失败：${catalog.error ?? '未知错误'}，已回退内置厂商 blueprint）`;
    }
  }

  const readConfig = deps.readUserConfig ?? readUserConfig;
  const doWritePreset = deps.writePreset ?? writePreset;
  const doSwitch = deps.switchPresetOnDisk ?? switchPresetOnDisk;
  const userOptions = deps.userPresetOptions ?? {};
  const primaryModel = modelOfAgent(blueprint.preset, 'oceanus');
  const lightModel = modelOfAgent(blueprint.preset, 'librarian');

  try {
    const existing = readConfig(userOptions.configPath) as {
      presets?: Record<string, Preset>;
    };
    const conflict = Boolean(existing.presets?.[vendor]);
    if (conflict && !options.overwrite) {
      return {
        ok: false,
        status: 'conflict',
        vendor,
        message: `用户配置中已存在 preset "${vendor}"。确认覆盖请用 overwrite=true 重试；用户自定义厂商请走 writePreset 语义避免误覆盖。`,
        summary: buildPresetSummary(blueprint.preset),
        source,
        ...(catalogOrigin ? { catalogOrigin } : {}),
        ...(primaryModel ? { primaryModel } : {}),
        ...(lightModel ? { lightModel } : {}),
      };
    }
    if (!doWritePreset(vendor, blueprint.preset, userOptions)) {
      return {
        ok: false,
        status: 'error',
        vendor,
        message: `写入 preset "${vendor}" 失败（磁盘写入错误）。`,
      };
    }
    const summary = buildPresetSummary(blueprint.preset);
    let activateMessage = '';
    if (options.activate) {
      const presets = (readConfig(userOptions.configPath).presets ?? {}) as Record<string, Preset>;
      const switched = doSwitch(presets, vendor, userOptions);
      activateMessage = switched.ok
        ? `已激活 preset "${vendor}"（下次 reload/新会话生效；当前会话立即切换可用 /preset ${vendor}）。`
        : `激活失败：${switched.message}`;
    }
    const liveLabel =
      catalogOrigin === 'models-dev'
        ? '模型来自 models.dev 实时模型目录'
        : '模型来自当前 OpenCode 模型目录';
    const sourceLabel =
      source === 'catalog'
        ? liveLabel
        : source === 'custom'
          ? `${liveLabel}（自定义 preset）`
          : '使用内置厂商 blueprint';
    return {
      ok: true,
      status: 'written',
      vendor,
      message: [
        `已${conflict ? '覆盖' : '生成'} preset "${vendor}"（${blueprint.displayName}，${sourceLabel}）并写入用户级配置。${catalogNote}`,
        activateMessage,
      ]
        .filter(Boolean)
        .join(' '),
      summary,
      source,
      ...(catalogOrigin ? { catalogOrigin } : {}),
      ...(primaryModel ? { primaryModel } : {}),
      ...(lightModel ? { lightModel } : {}),
    };
  } catch (error) {
    return {
      ok: false,
      status: 'error',
      vendor,
      message: `oceanus_config_generate 执行失败: ${messageOf(error)}`,
    };
  }
}

/** 构建注册到宿主的工具定义（直接工具：codemode 由注册层统一注入）。 */
export function buildOceanusConfigTool(deps: OceanusConfigToolDeps = {}): ToolDefinition {
  return {
    name: 'oceanus_config_generate',
    description:
      '调用时实时请求 models.dev API（失败回退宿主 OpenCode 模型目录）解析各厂商当前最新模型，把最新主力/轻量模型生成（或覆盖）为用户级 opencode-oceanus 配置中的 preset。入参：vendor（内置厂商名、当前可用 provider/preset 名或自定义 preset 名称）、primaryModel/lightModel（可选，显式指定主力/轻量模型：provider/model 或当前厂商下模型 id，会按实时模型目录校验）、overwrite（同名 preset 已存在时是否覆盖，默认 false 返回 conflict）、activate（是否同时设为激活 preset，默认 false）。旧宿主与离线时回退内置厂商 blueprint。返回结构化结果与各 agent → model 摘要。',
    input: {
      type: 'object',
      properties: {
        vendor: {
          type: 'string',
          description: '内置厂商名、当前 OpenCode 可用 provider/preset 名称，或自定义 preset 名称',
        },
        primaryModel: {
          type: 'string',
          description: '可选：主力模型（provider/model，或当前厂商下的模型 id）；默认取当前模型目录中最新的主力模型',
        },
        lightModel: {
          type: 'string',
          description: '可选：轻量模型（provider/model，或当前厂商下的模型 id）；默认取当前模型目录中最新的轻量模型',
        },
        overwrite: { type: 'boolean', description: '同名 preset 已存在时是否覆盖（默认 false）' },
        activate: { type: 'boolean', description: '生成后同时设为激活 preset（默认 false）' },
      },
      required: ['vendor'],
      additionalProperties: false,
    },
    async execute(input: unknown) {
      const args = (input ?? {}) as {
        vendor?: unknown;
        overwrite?: unknown;
        activate?: unknown;
        primaryModel?: unknown;
        lightModel?: unknown;
      };
      const vendor = typeof args.vendor === 'string' ? args.vendor : '';
      const primaryModel = trimmed(args.primaryModel);
      const lightModel = trimmed(args.lightModel);
      const result = await generateVendorPreset(
        vendor,
        {
          overwrite: args.overwrite === true,
          activate: args.activate === true,
          ...(primaryModel ? { primaryModel } : {}),
          ...(lightModel ? { lightModel } : {}),
        },
        deps,
      );
      return { content: JSON.stringify(result, null, 2) };
    },
  };
}
