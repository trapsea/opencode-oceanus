import { describe, expect, test } from 'bun:test';
import { buildOceanusConfigTool, generateVendorPreset } from './oceanus-config';
import type { Preset } from '../config/presets';

/**
 * oceanus_config_generate 实时模型目录行为测试：
 * 最新模型自动选取、vendor 不可用 / 无模型 / 模型校验错误、
 * 模型目录读取失败回退内置 blueprint、显式模型与自定义 preset、覆盖确认。
 */

interface RawModelOptions {
  name?: string;
  variants?: string[];
  released?: number;
  status?: string;
  cost?: Array<{ input: number; output: number }>;
}

function rawModel(providerID: string, id: string, opts: RawModelOptions = {}) {
  return {
    providerID,
    id,
    modelID: id,
    name: opts.name ?? id,
    type: 'chat',
    enabled: true,
    status: opts.status ?? 'active',
    capabilities: { tools: true, input: ['text'], output: ['text'] },
    variants: (opts.variants ?? []).map((variant) => ({ id: variant })),
    time: { released: opts.released ?? 0 },
    cost: (opts.cost ?? []).map((entry) => ({
      input: entry.input,
      output: entry.output,
      cache: { read: 0, write: 0 },
    })),
  };
}

const LIVE_MODELS = [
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
  rawModel('openai', 'gpt-6.2-sol-fast', {
    variants: ['low', 'medium', 'high'],
    released: 100,
  }),
  rawModel('deepseek', 'deepseek-flash', {
    variants: ['none', 'low', 'high', 'max'],
    released: 300,
  }),
  rawModel('deepseek', 'deepseek-v4-pro', {
    variants: ['none', 'low', 'high', 'max'],
    released: 200,
  }),
];

const liveListModels = async () => ({ data: LIVE_MODELS });

function makeDfs(existing: Record<string, Preset> = {}) {
  const writes: Array<{ name: string; preset: Preset }> = [];
  const switches: string[] = [];
  return {
    writes,
    switches,
    deps: {
      readUserConfig: () => ({ presets: { ...existing } }),
      writePreset: (name: string, preset: Preset) => {
        writes.push({ name, preset });
        existing[name] = preset;
        return true;
      },
      switchPresetOnDisk: (presets: Record<string, Preset>, name: string) => {
        switches.push(name);
        return {
          ok: name in presets,
          presetName: name,
          message: name in presets ? 'ok' : 'missing',
          summary: [],
        };
      },
    },
  };
}

describe('generateVendorPreset · 实时模型目录', () => {
  test('按当前模型目录自动选取最新主力/轻量模型并写入 preset', async () => {
    const df = makeDfs();
    const result = await generateVendorPreset(
      'openai',
      {},
      { ...df.deps, listModels: liveListModels },
    );
    expect(result.ok).toBe(true);
    expect(result.status).toBe('written');
    expect(result.source).toBe('catalog');
    expect(result.primaryModel).toBe('openai/gpt-6.3-astra');
    expect(result.lightModel).toBe('openai/gpt-6.3-astra-fast');
    expect(result.message).toContain('当前 OpenCode 模型目录');
    expect(result.summary?.length).toBe(9);

    expect(df.writes).toHaveLength(1);
    expect(df.writes[0]?.name).toBe('openai');
    const preset = df.writes[0]?.preset;
    expect(preset?.oceanus).toEqual({ model: 'openai/gpt-6.3-astra', variant: 'medium' });
    expect(preset?.oracle).toEqual({ model: 'openai/gpt-6.3-astra', variant: 'high' });
    expect(preset?.librarian).toEqual({ model: 'openai/gpt-6.3-astra-fast', variant: 'low' });
    expect(preset?.explorer).toEqual({ model: 'openai/gpt-6.3-astra-fast', variant: 'low' });
    expect(preset?.fixer).toEqual({ model: 'openai/gpt-6.3-astra', variant: 'low' });
  });

  test('模型目录中无该厂商时返回 vendor-unavailable 并列出现可用厂商，不写入', async () => {
    const df = makeDfs();
    const result = await generateVendorPreset(
      'openai',
      {},
      {
        ...df.deps,
        listModels: async () => ({ data: [rawModel('deepseek', 'deepseek-flash')] }),
      },
    );
    expect(result.ok).toBe(false);
    expect(result.status).toBe('vendor-unavailable');
    expect(result.availableVendors).toEqual(['deepseek']);
    expect(df.writes).toHaveLength(0);
  });

  test('模型目录为空时返回 no-models，不写入固定模型', async () => {
    const df = makeDfs();
    const result = await generateVendorPreset(
      'openai',
      {},
      { ...df.deps, listModels: async () => ({ data: [] }) },
    );
    expect(result.ok).toBe(false);
    expect(result.status).toBe('no-models');
    expect(df.writes).toHaveLength(0);
  });

  test('读取模型目录失败时回退内置 blueprint 并注明原因', async () => {
    const df = makeDfs();
    const result = await generateVendorPreset(
      'gemini',
      {},
      {
        ...df.deps,
        listModels: async () => {
          throw new Error('network down');
        },
      },
    );
    expect(result.ok).toBe(true);
    expect(result.source).toBe('builtin');
    expect(result.primaryModel).toBe('gemini/gemini-3-pro');
    expect(result.message).toContain('读取实时模型目录失败');
    expect(df.writes[0]?.preset.oracle?.model).toBe('gemini/gemini-3-pro');
  });

  test('同名 preset 冲突返回 conflict，overwrite=true 才覆盖', async () => {
    const df = makeDfs({ openai: {} as Preset });
    const liveDeps = { ...df.deps, listModels: liveListModels };
    const conflict = await generateVendorPreset('openai', {}, liveDeps);
    expect(conflict.ok).toBe(false);
    expect(conflict.status).toBe('conflict');
    expect(conflict.source).toBe('catalog');
    expect(conflict.primaryModel).toBe('openai/gpt-6.3-astra');
    expect(df.writes).toHaveLength(0);

    const overwritten = await generateVendorPreset('openai', { overwrite: true }, liveDeps);
    expect(overwritten.ok).toBe(true);
    expect(overwritten.status).toBe('written');
    expect(df.writes).toHaveLength(1);
  });

  test('支持显式 primaryModel / lightModel 覆盖（裸 id 与跨 provider 引用）', async () => {
    const df = makeDfs();
    const result = await generateVendorPreset(
      'openai',
      { primaryModel: 'gpt-6.2-sol', lightModel: 'deepseek/deepseek-flash' },
      { ...df.deps, listModels: liveListModels },
    );
    expect(result.ok).toBe(true);
    expect(result.source).toBe('catalog');
    expect(result.primaryModel).toBe('openai/gpt-6.2-sol');
    expect(result.lightModel).toBe('deepseek/deepseek-flash');
    const preset = df.writes[0]?.preset;
    expect(preset?.oceanus).toEqual({ model: 'openai/gpt-6.2-sol', variant: 'medium' });
    expect(preset?.oracle).toEqual({ model: 'openai/gpt-6.2-sol', variant: 'high' });
    expect(preset?.librarian).toEqual({ model: 'deepseek/deepseek-flash', variant: 'low' });
  });

  test('显式模型不在当前目录时返回 model-unavailable 并包含可选示例', async () => {
    const df = makeDfs();
    const result = await generateVendorPreset(
      'openai',
      { primaryModel: 'openai/does-not-exist' },
      { ...df.deps, listModels: liveListModels },
    );
    expect(result.ok).toBe(false);
    expect(result.status).toBe('model-unavailable');
    expect(result.message).toContain('可选模型示例');
    expect(result.message).toContain('openai/gpt-6.3-astra');
    expect(df.writes).toHaveLength(0);
  });

  test('可为新 preset 名称使用显式模型创建自定义 preset；缺 primaryModel 时报错', async () => {
    const df = makeDfs();
    const missingPrimary = await generateVendorPreset(
      'my-stack',
      { lightModel: 'openai/gpt-6.2-sol-fast' },
      { ...df.deps, listModels: liveListModels },
    );
    expect(missingPrimary.ok).toBe(false);
    expect(missingPrimary.status).toBe('model-unavailable');
    expect(missingPrimary.message).toContain('primaryModel');

    const custom = await generateVendorPreset(
      'my-stack',
      { primaryModel: 'openai/gpt-6.3-astra', lightModel: 'gpt-6.2-sol-fast' },
      { ...df.deps, listModels: liveListModels },
    );
    // 裸 id 在多个 provider 中不唯一时无法解析；这里只有 openai 有该模型，可唯一命中。
    expect(custom.ok).toBe(true);
    expect(custom.source).toBe('custom');
    expect(df.writes[0]?.name).toBe('my-stack');
    expect(df.writes[0]?.preset.oceanus?.model).toBe('openai/gpt-6.3-astra');
    expect(df.writes[0]?.preset.librarian?.model).toBe('openai/gpt-6.2-sol-fast');
  });

  test('内置别名 default 在实时目录下使用 ollama-cloud 最新模型', async () => {
    const df = makeDfs();
    const result = await generateVendorPreset(
      'default',
      {},
      {
        ...df.deps,
        listModels: async () => ({
          data: [
            rawModel('ollama-cloud', 'minimax-m4', {
              variants: ['low', 'high'],
              released: 200,
            }),
            rawModel('ollama-cloud', 'minimax-m4-flash', {
              variants: ['low', 'high'],
              released: 200,
            }),
          ],
        }),
      },
    );
    expect(result.ok).toBe(true);
    expect(result.source).toBe('catalog');
    expect(result.vendor).toBe('default');
    expect(df.writes[0]?.name).toBe('default');
    expect(df.writes[0]?.preset.oceanus).toEqual({
      model: 'ollama-cloud/minimax-m4',
      variant: 'high',
    });
  });
});

describe('oceanus_config_generate 工具定义', () => {
  test('vendor 不再限定固定枚举，并声明可选模型覆盖参数', () => {
    const tool = buildOceanusConfigTool({ listModels: liveListModels });
    const schema = tool.input as {
      properties: Record<string, { enum?: unknown }>;
      required: string[];
    };
    expect(schema.properties.vendor?.enum).toBeUndefined();
    expect(schema.properties.primaryModel).toBeDefined();
    expect(schema.properties.lightModel).toBeDefined();
    expect(schema.required).toEqual(['vendor']);
  });

  test('execute 透传显式模型并返回结构化 JSON', async () => {
    const df = makeDfs();
    const tool = buildOceanusConfigTool({ ...df.deps, listModels: liveListModels });
    const result = await tool.execute(
      {
        vendor: 'openai',
        primaryModel: 'gpt-6.2-sol',
        lightModel: 'gpt-6.2-sol-fast',
      },
      undefined as never,
    );
    const payload = JSON.parse(result.content as string) as {
      ok: boolean;
      primaryModel?: string;
      lightModel?: string;
      source?: string;
    };
    expect(payload.ok).toBe(true);
    expect(payload.source).toBe('catalog');
    expect(payload.primaryModel).toBe('openai/gpt-6.2-sol');
    expect(payload.lightModel).toBe('openai/gpt-6.2-sol-fast');
  });
});

describe('generateVendorPreset · models.dev 实时目录', () => {
  test('优先使用 models.dev API 解析最新模型，而非宿主旧目录', async () => {
    const df = makeDfs();
    const modelsDevRaw = {
      openai: {
        id: 'openai',
        name: 'OpenAI Live',
        models: {
          'gpt-9-astra': {
            id: 'gpt-9-astra',
            name: 'GPT-9 Astra',
            release_date: '2026-12-20',
            tool_call: true,
            cost: { input: 2, output: 10 },
            reasoning_options: [{ type: 'effort', values: ['low', 'medium', 'high'] }],
          },
          'gpt-9-astra-fast': {
            id: 'gpt-9-astra-fast',
            name: 'GPT-9 Astra Fast',
            release_date: '2026-12-20',
            tool_call: true,
            cost: { input: 1, output: 5 },
            reasoning_options: [{ type: 'effort', values: ['low', 'high'] }],
          },
        },
      },
    };
    const result = await generateVendorPreset(
      'openai',
      {},
      {
        ...df.deps,
        listModels: async () => ({
          data: [rawModel('openai', 'gpt-8', { released: 100, variants: ['low', 'high'] })],
        }),
        fetchModelsDev: async () => modelsDevRaw,
      },
    );
    expect(result.ok).toBe(true);
    expect(result.source).toBe('catalog');
    expect(result.catalogOrigin).toBe('models-dev');
    expect(result.primaryModel).toBe('openai/gpt-9-astra');
    expect(result.lightModel).toBe('openai/gpt-9-astra-fast');
    expect(result.message).toContain('models.dev 实时模型目录');
    expect(df.writes[0]?.preset.oceanus).toEqual({
      model: 'openai/gpt-9-astra',
      variant: 'medium',
    });
    expect(df.writes[0]?.preset.librarian).toEqual({
      model: 'openai/gpt-9-astra-fast',
      variant: 'low',
    });
  });

  test('models.dev 失败时回退宿主模型目录并标明来源', async () => {
    const df = makeDfs();
    const result = await generateVendorPreset(
      'openai',
      {},
      {
        ...df.deps,
        listModels: liveListModels,
        fetchModelsDev: async () => {
          throw new Error('models.dev unreachable');
        },
      },
    );
    expect(result.ok).toBe(true);
    expect(result.catalogOrigin).toBe('host');
    expect(result.message).toContain('当前 OpenCode 模型目录');
    expect(result.primaryModel).toBe('openai/gpt-6.3-astra');
  });

  test('loadCatalog 注入直接使用组合目录', async () => {
    const { loadLiveModelCatalog } = await import('../config/model-catalog');
    const catalog = await loadLiveModelCatalog({ listHostModels: liveListModels });
    const df = makeDfs();
    const result = await generateVendorPreset(
      'openai',
      {},
      { ...df.deps, loadCatalog: async () => catalog },
    );
    expect(result.ok).toBe(true);
    expect(result.catalogOrigin).toBe('host');
    expect(result.primaryModel).toBe('openai/gpt-6.3-astra');
  });
});
