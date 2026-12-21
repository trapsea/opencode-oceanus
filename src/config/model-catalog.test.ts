import { describe, expect, test } from 'bun:test';
import {
  buildCustomLiveBlueprint,
  buildLiveVendorBlueprints,
  createLiveModelCatalog,
  extractLiveModels,
  loadLiveModelCatalog,
  resolveLiveModel,
  resolveLiveVendorBlueprint,
} from './model-catalog';

/**
 * 实时模型目录与最新模型选取测试：
 * 覆盖解析过滤、最新主力/轻量选取、variant 映射、厂商命名与别名解析、
 * 模型查找（含 OpenRouter 风格 slug）以及 unsupported / error 降级。
 */

interface RawModelOptions {
  name?: string;
  type?: string;
  enabled?: boolean;
  status?: string;
  tools?: boolean;
  variants?: Array<string | { id: string }>;
  released?: number;
  cost?: Array<{ input: number; output: number }>;
}

function rawModel(providerID: string, id: string, opts: RawModelOptions = {}) {
  return {
    providerID,
    id,
    modelID: id,
    name: opts.name ?? id,
    type: opts.type ?? 'chat',
    enabled: opts.enabled ?? true,
    status: opts.status ?? 'active',
    capabilities: { tools: opts.tools ?? true, input: ['text'], output: ['text'] },
    variants: (opts.variants ?? []).map((variant) =>
      typeof variant === 'string' ? { id: variant } : variant,
    ),
    time: { released: opts.released ?? 0 },
    cost: (opts.cost ?? []).map((entry) => ({
      input: entry.input,
      output: entry.output,
      cache: { read: 0, write: 0 },
    })),
  };
}

describe('extractLiveModels', () => {
  test('过滤非 chat / 禁用 / deprecated / 无工具能力的模型，并解析 variants 与价格', () => {
    const models = extractLiveModels({
      data: [
        rawModel('openai', 'keep', {
          name: 'Keep Model',
          variants: ['low', { id: 'high' }, 'low'],
          released: 123,
          cost: [{ input: 1, output: 2 }],
        }),
        rawModel('openai', 'embed', { type: 'embedding' }),
        rawModel('openai', 'off', { enabled: false }),
        rawModel('openai', 'old', { status: 'deprecated' }),
        rawModel('openai', 'notools', { tools: false }),
        { providerID: 'missing-id' },
      ],
    });
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({
      providerID: 'openai',
      modelID: 'keep',
      id: 'openai/keep',
      name: 'Keep Model',
      variants: ['low', 'high'],
      released: 123,
      price: 3,
      status: 'active',
    });
  });

  test('优先使用可选择的 id（真实 Model.Info 中 id 为 fast 变体、modelID 为基础模型）', () => {
    const models = extractLiveModels([
      { providerID: 'openai', id: 'gpt-6.3-astra', modelID: 'gpt-6.3-astra', name: 'GPT-6.3 Astra', variants: [], time: { released: 1 } },
      { providerID: 'openai', id: 'gpt-6.3-astra-fast', modelID: 'gpt-6.3-astra', name: 'GPT-6.3 Astra Fast', variants: [], time: { released: 1 } },
    ]);
    expect(models.map((model) => model.id)).toEqual([
      'openai/gpt-6.3-astra',
      'openai/gpt-6.3-astra-fast',
    ]);
  });

  test('支持裸数组返回值与 provider 前缀归一化', () => {
    const models = extractLiveModels([
      rawModel('openai', 'gpt-x'),
    ]);
    expect(models.map((model) => model.id)).toEqual(['openai/gpt-x']);
    const prefixed = extractLiveModels([
      { providerID: 'openai', modelID: 'openai/gpt-y', name: 'GPT Y', variants: [], time: { released: 1 } },
    ]);
    expect(prefixed[0]?.id).toBe('openai/gpt-y');
  });
});

describe('buildLiveVendorBlueprints / 最新模型选取', () => {
  test('最新主力优先非派生旗舰，轻量选择最新 fast 变体并映射 variants', () => {
    const catalog = createLiveModelCatalog(
      extractLiveModels({
        data: [
          rawModel('openai', 'gpt-6.3-astra', {
            variants: ['low', 'medium', 'high', 'xhigh'],
            released: 200,
          }),
          rawModel('openai', 'gpt-6.3-astra-fast', {
            variants: ['low', 'medium', 'high'],
            released: 200,
          }),
          rawModel('openai', 'gpt-6.2-sol', {
            variants: ['low', 'medium', 'high'],
            released: 100,
          }),
        ],
      }),
    );
    const vendor = catalog.vendors.find((entry) => entry.name === 'openai');
    expect(vendor).toBeDefined();
    expect(vendor?.providerPrefix).toBe('openai');
    expect(vendor?.preset.oceanus).toEqual({ model: 'openai/gpt-6.3-astra', variant: 'medium' });
    expect(vendor?.preset.sisyphus).toEqual({ model: 'openai/gpt-6.3-astra', variant: 'medium' });
    expect(vendor?.preset.prometheus).toEqual({ model: 'openai/gpt-6.3-astra', variant: 'high' });
    expect(vendor?.preset.oracle).toEqual({ model: 'openai/gpt-6.3-astra', variant: 'high' });
    expect(vendor?.preset.librarian).toEqual({ model: 'openai/gpt-6.3-astra-fast', variant: 'low' });
    expect(vendor?.preset.explorer).toEqual({ model: 'openai/gpt-6.3-astra-fast', variant: 'low' });
    expect(vendor?.preset.designer).toEqual({ model: 'openai/gpt-6.3-astra', variant: 'medium' });
    expect(vendor?.preset.fixer).toEqual({ model: 'openai/gpt-6.3-astra', variant: 'low' });
    expect(vendor?.preset.observer).toEqual({ model: 'openai/gpt-6.3-astra', variant: 'medium' });
  });

  test('flash 是模型本身系列而非派生变体时仍可成为最新主力，轻量缺省复用主力', () => {
    const catalog = createLiveModelCatalog(
      extractLiveModels({
        data: [
          rawModel('deepseek', 'deepseek-flash', {
            variants: ['none', 'low', 'high', 'max'],
            released: 300,
          }),
          rawModel('deepseek', 'deepseek-v4-pro', {
            variants: ['none', 'low', 'high', 'max'],
            released: 200,
          }),
        ],
      }),
    );
    const vendor = catalog.vendors.find((entry) => entry.name === 'deepseek');
    expect(vendor?.preset.oceanus).toEqual({ model: 'deepseek/deepseek-flash', variant: 'high' });
    expect(vendor?.preset.oracle).toEqual({ model: 'deepseek/deepseek-flash', variant: 'high' });
    expect(vendor?.preset.librarian).toEqual({ model: 'deepseek/deepseek-flash', variant: 'low' });
    expect(vendor?.preset.explorer).toEqual({ model: 'deepseek/deepseek-flash', variant: 'low' });
  });

  test('无发布时间时按版本号降序选取，轻量取 flash 派生模型，无 variants 不写 variant', () => {
    const vendors = buildLiveVendorBlueprints(
      extractLiveModels([
        rawModel('company', 'glm-5.2', { name: 'GLM-5.2' }),
        rawModel('company', 'GLM-5.3', { name: 'GLM-5.3' }),
        rawModel('company', 'GLM-5.3-flash', { name: 'GLM-5.3-Flash' }),
      ]),
    );
    const vendor = vendors.find((entry) => entry.name === 'company');
    expect(vendor?.preset.oceanus).toEqual({ model: 'company/GLM-5.3' });
    expect(vendor?.preset.librarian).toEqual({ model: 'company/GLM-5.3-flash' });
    expect(vendor?.preset.oracle).toEqual({ model: 'company/GLM-5.3' });
  });

  test('只用 active 模型；无 active 时才回退 beta；非最新代际按 released 排序', () => {
    const vendors = buildLiveVendorBlueprints(
      extractLiveModels([
        rawModel('x', 'preview', { status: 'beta', released: 999 }),
        rawModel('x', 'stable', { status: 'active', released: 100, variants: ['low', 'high'] }),
      ]),
    );
    expect(vendors[0]?.preset.oceanus).toEqual({ model: 'x/stable', variant: 'high' });
  });

  test('provider 映射到内置蓝图名，但避免与同名 provider 冲突', () => {
    const onlyCodingPlan = buildLiveVendorBlueprints(
      extractLiveModels([rawModel('zai-coding-plan', 'glm-5.4')]),
    );
    expect(onlyCodingPlan[0]?.name).toBe('zai');
    expect(onlyCodingPlan[0]?.displayName).toContain('ZAI');

    const both = buildLiveVendorBlueprints(
      extractLiveModels([
        rawModel('zai', 'glm-5.4', { released: 100 }),
        rawModel('zai-coding-plan', 'glm-5.4', { released: 100 }),
      ]),
    );
    expect(both.map((entry) => entry.name).sort()).toEqual(['zai', 'zai-2']);
    expect(both.find((entry) => entry.name === 'zai')?.providerPrefix).toBe('zai-coding-plan');
    expect(both.find((entry) => entry.name === 'zai-2')?.providerPrefix).toBe('zai');
  });

  test('内置别名 default 解析到 ollama-cloud 当前最新模型，并按请求名写入', () => {
    const catalog = createLiveModelCatalog(
      extractLiveModels([
        rawModel('ollama-cloud', 'minimax-m4', { released: 200, variants: ['low', 'high'] }),
        rawModel('ollama-cloud', 'minimax-m4-flash', { released: 200, variants: ['low', 'high'] }),
      ]),
    );
    expect(catalog.vendors.map((entry) => entry.name)).toEqual(['ollama-cloud']);
    const alias = resolveLiveVendorBlueprint(catalog, 'default');
    expect(alias?.name).toBe('default');
    expect(alias?.displayName).toBe('默认（Ollama Cloud / MiniMax）');
    expect(alias?.preset.oceanus).toEqual({ model: 'ollama-cloud/minimax-m4', variant: 'high' });
    expect(alias?.preset.librarian).toEqual({
      model: 'ollama-cloud/minimax-m4-flash',
      variant: 'low',
    });
  });
});

describe('resolveLiveModel / 自定义蓝图', () => {
  const catalog = createLiveModelCatalog(
    extractLiveModels([
      rawModel('openai', 'gpt-6.3-astra', { variants: ['medium', 'high'], released: 200 }),
      rawModel('openrouter', 'prime-intellect/intellect-4', { variants: ['high'], released: 100 }),
    ]),
  );

  test('支持完整 provider/model、厂商内裸 id、以及含斜杠的模型 id', () => {
    expect(resolveLiveModel(catalog, 'openai/gpt-6.3-astra')?.id).toBe('openai/gpt-6.3-astra');
    expect(resolveLiveModel(catalog, 'gpt-6.3-astra', 'openai')?.id).toBe('openai/gpt-6.3-astra');
    expect(resolveLiveModel(catalog, 'openrouter/prime-intellect/intellect-4')?.id).toBe(
      'openrouter/prime-intellect/intellect-4',
    );
    expect(resolveLiveModel(catalog, 'prime-intellect/intellect-4', 'openrouter')?.id).toBe(
      'openrouter/prime-intellect/intellect-4',
    );
    expect(resolveLiveModel(catalog, 'missing')).toBeUndefined();
  });

  test('buildCustomLiveBlueprint 由显式模型生成完整 9-agent preset', () => {
    const primary = resolveLiveModel(catalog, 'openai/gpt-6.3-astra')!;
    const light = resolveLiveModel(catalog, 'openrouter/prime-intellect/intellect-4')!;
    const blueprint = buildCustomLiveBlueprint('my-stack', primary, light);
    expect(blueprint.name).toBe('my-stack');
    expect(blueprint.providerPrefix).toBe('openai');
    expect(blueprint.preset.oceanus).toEqual({ model: 'openai/gpt-6.3-astra', variant: 'medium' });
    expect(blueprint.preset.librarian).toEqual({
      model: 'openrouter/prime-intellect/intellect-4',
    });
    expect(Object.keys(blueprint.preset)).toHaveLength(9);
  });
});

describe('loadLiveModelCatalog 降级语义', () => {
  test('未注入 listModels 或返回 undefined 时为 unsupported', async () => {
    expect((await loadLiveModelCatalog()).status).toBe('unsupported');
    expect((await loadLiveModelCatalog(async () => undefined)).status).toBe('unsupported');
  });

  test('listModels 抛错时为 error 并保留错误信息', async () => {
    const catalog = await loadLiveModelCatalog(async () => {
      throw new Error('boom');
    });
    expect(catalog.status).toBe('error');
    expect(catalog.error).toContain('boom');
    expect(catalog.vendors).toEqual([]);
  });

  test('空模型目录仍为 ok，交由调用方提示暂无可用模型', async () => {
    const catalog = await loadLiveModelCatalog(async () => ({ data: [] }));
    expect(catalog.status).toBe('ok');
    expect(catalog.models).toEqual([]);
    expect(catalog.vendors).toEqual([]);
  });
});
