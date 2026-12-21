import { describe, expect, test } from 'bun:test';
import { fetchModelsDevJson, parseModelsDevCatalog } from './models-dev';
import { loadLiveModelCatalog } from './model-catalog';

/**
 * models.dev 目录解析与拉取测试：
 * 覆盖 release_date / reasoning_options → variants / tool_call 过滤 /
 * provider 展示名，以及 models.dev 与宿主模型目录合并、回退语义。
 */

function rawModelsDev() {
  return {
    openai: {
      id: 'openai',
      name: 'OpenAI Live',
      models: {
        'gpt-9-astra': {
          id: 'gpt-9-astra',
          name: 'GPT-9 Astra',
          release_date: '2026-12-20',
          last_updated: '2026-12-20',
          status: undefined,
          tool_call: true,
          modalities: { input: ['text'], output: ['text'] },
          cost: { input: 2, output: 10 },
          reasoning_options: [{ type: 'effort', values: ['low', 'medium', 'high'] }],
          type: undefined,
        },
        'gpt-9-astra-fast': {
          id: 'gpt-9-astra-fast',
          name: 'GPT-9 Astra Fast',
          release_date: '2026-12-20',
          tool_call: true,
          cost: { input: 1, output: 5 },
          reasoning_options: [{ type: 'effort', values: ['low', 'high'] }],
        },
        'gpt-image-9': {
          id: 'gpt-image-9',
          name: 'GPT Image 9',
          release_date: '2026-12-25',
          type: 'image',
          tool_call: false,
        },
        'gpt-old': {
          id: 'gpt-old',
          name: 'GPT Old',
          release_date: '2025-01-01',
          status: 'deprecated',
          tool_call: true,
        },
        'gpt-no-tools': {
          id: 'gpt-no-tools',
          name: 'GPT No Tools',
          release_date: '2026-12-21',
          tool_call: false,
        },
      },
    },
    anthropic: {
      id: 'anthropic',
      name: 'Anthropic',
      models: {
        'claude-new': {
          id: 'claude-new',
          name: 'Claude New',
          release_date: '2026-12-19',
          tool_call: true,
          reasoning_options: [{ type: 'toggle' }],
        },
      },
    },
    deepseek: {
      id: 'deepseek',
      name: 'DeepSeek',
      models: {
        'deepseek-flash': {
          id: 'deepseek-flash',
          name: 'DeepSeek Flash',
          release_date: '2026-12-14',
          tool_call: true,
          reasoning_options: [
            { type: 'toggle' },
            { type: 'effort', values: ['low', 'high', 'max'] },
          ],
        },
      },
    },
  };
}

describe('parseModelsDevCatalog', () => {
  test('解析 release_date、provider 展示名、cost 与 reasoning_options variants', () => {
    const models = parseModelsDevCatalog(rawModelsDev());
    const ids = models.map((model) => model.id).sort();
    expect(ids).toEqual([
      'anthropic/claude-new',
      'deepseek/deepseek-flash',
      'openai/gpt-9-astra',
      'openai/gpt-9-astra-fast',
    ]);
    const astra = models.find((model) => model.id === 'openai/gpt-9-astra');
    expect(astra).toMatchObject({
      providerID: 'openai',
      modelID: 'gpt-9-astra',
      name: 'GPT-9 Astra',
      providerName: 'OpenAI Live',
      status: 'active',
      price: 12,
      variants: ['low', 'medium', 'high'],
    });
    expect(astra?.released).toBe(Date.parse('2026-12-20'));

    const deepseek = models.find((model) => model.id === 'deepseek/deepseek-flash');
    expect(deepseek?.variants).toEqual(['none', 'low', 'high', 'max']);

    const claude = models.find((model) => model.id === 'anthropic/claude-new');
    expect(claude?.variants).toEqual(['none', 'thinking']);
  });

  test('非对象输入返回空目录', () => {
    expect(parseModelsDevCatalog(null)).toEqual([]);
    expect(parseModelsDevCatalog([])).toEqual([]);
  });
});

describe('fetchModelsDevJson', () => {
  test('请求 models.dev API 并解析 JSON', async () => {
    const urls: string[] = [];
    const data = { openai: { name: 'OpenAI', models: {} } };
    const result = await fetchModelsDevJson({
      fetchImpl: (async (input: RequestInfo | URL) => {
        urls.push(String(input));
        return new Response(JSON.stringify(data), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof fetch,
    });
    expect(urls).toEqual(['https://models.dev/api.json']);
    expect(result).toEqual(data);
  });

  test('HTTP 非 2xx 抛出可读错误', async () => {
    await expect(
      fetchModelsDevJson({
        fetchImpl: (async () => new Response('down', { status: 503 })) as typeof fetch,
      }),
    ).rejects.toThrow('HTTP 503');
  });
});

describe('loadLiveModelCatalog · models.dev 与宿主目录合并', () => {
  test('按宿主可用 provider 限定 models.dev，并合并宿主自定义 provider', async () => {
    const catalog = await loadLiveModelCatalog({
      listHostModels: async () => ({
        data: [
          { providerID: 'openai', id: 'gpt-8', modelID: 'gpt-8', name: 'GPT-8', type: 'chat', enabled: true, status: 'active', capabilities: { tools: true }, variants: [], time: { released: 1 } },
          { providerID: 'company', id: 'GLM-5.3', modelID: 'GLM-5.3', name: 'GLM-5.3', type: 'chat', enabled: true, status: 'active', capabilities: { tools: true }, variants: [], time: { released: 0 } },
        ],
      }),
      fetchModelsDev: async () => rawModelsDev(),
    });
    expect(catalog.status).toBe('ok');
    expect(catalog.origin).toBe('models-dev');
    // anthropic 不在宿主可用 provider 中，应被排除；openai 使用 models.dev 最新模型；company 来自宿主目录。
    expect(catalog.models.some((model) => model.providerID === 'anthropic')).toBe(false);
    expect(catalog.models.find((model) => model.id === 'openai/gpt-9-astra')).toBeDefined();
    expect(catalog.models.find((model) => model.id === 'company/GLM-5.3')).toBeDefined();
    const openai = catalog.vendors.find((vendor) => vendor.name === 'openai');
    expect(openai?.displayName).toBe('OpenAI Live');
    expect(openai?.preset.oceanus).toEqual({ model: 'openai/gpt-9-astra', variant: 'medium' });
    expect(openai?.preset.librarian).toEqual({ model: 'openai/gpt-9-astra-fast', variant: 'low' });
    const company = catalog.vendors.find((vendor) => vendor.name === 'company');
    expect(company?.preset.oceanus?.model).toBe('company/GLM-5.3');
  });

  test('models.dev 失败时回退宿主模型目录', async () => {
    const catalog = await loadLiveModelCatalog({
      listHostModels: async () => ({
        data: [{ providerID: 'openai', id: 'gpt-8', modelID: 'gpt-8', name: 'GPT-8', type: 'chat', enabled: true, status: 'active', capabilities: { tools: true }, variants: [{ id: 'low' }, { id: 'high' }], time: { released: 1 } }],
      }),
      fetchModelsDev: async () => {
        throw new Error('models.dev down');
      },
    });
    expect(catalog.status).toBe('ok');
    expect(catalog.origin).toBe('host');
    expect(catalog.vendors[0]?.preset.oceanus?.model).toBe('openai/gpt-8');
  });

  test('宿主目录缺失时按默认厂商 provider 前缀收敛 models.dev', async () => {
    const catalog = await loadLiveModelCatalog({
      fetchModelsDev: async () => ({
        ...rawModelsDev(),
        unknownprovider: {
          id: 'unknownprovider',
          name: 'Unknown',
          models: {
            'm1': { id: 'm1', release_date: '2026-12-20', tool_call: true },
          },
        },
      }),
    });
    expect(catalog.status).toBe('ok');
    expect(catalog.origin).toBe('models-dev');
    expect(catalog.vendors.map((vendor) => vendor.name)).toContain('openai');
    expect(catalog.vendors.map((vendor) => vendor.name)).not.toContain('unknownprovider');
  });

  test('models.dev 与宿主目录均失败时返回 error；均为空时返回 ok 空目录', async () => {
    const failed = await loadLiveModelCatalog({
      listHostModels: async () => {
        throw new Error('host down');
      },
      fetchModelsDev: async () => {
        throw new Error('dev down');
      },
    });
    expect(failed.status).toBe('error');
    expect(failed.error).toContain('host down');
    expect(failed.error).toContain('dev down');

    const empty = await loadLiveModelCatalog({
      fetchModelsDev: async () => ({}),
    });
    expect(empty.status).toBe('ok');
    expect(empty.vendors).toEqual([]);
  });
});
