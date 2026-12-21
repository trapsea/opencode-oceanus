import { describe, expect, test } from 'bun:test';
import { buildOceanusConfigInstruction, createOceanusConfigCommand } from './oceanus-config';

/**
 * `/oceanus-config` 命令契约测试：指令正文包含完整厂商清单与
 * question / oceanus_config_generate 工作流；prompt 注入透传 delivery；
 * prompt 失败时降级 synthetic 回执。
 */
describe('oceanus-config command', () => {
  test('指令正文包含全部内置厂商与核心流程', () => {
    const text = buildOceanusConfigInstruction('');
    for (const vendor of [
      'default',
      'zai',
      'openai',
      'deepseek',
      'ollama-cloud',
      'aliyun',
      'opencode-go',
      'anthropic',
      'gemini',
    ]) {
      expect(text).toContain(vendor);
    }
    expect(text).toContain('question');
    expect(text).toContain('oceanus_config_generate');
    expect(text).toContain('检测现有配置');
    expect(text).toContain('初始化默认集合');
    for (const v of ['zai', 'openai', 'deepseek', 'ollama-cloud', 'opencode-go']) {
      expect(text.match(/直接按默认初始化集合生成：[^\n]*/)?.[0] ?? '').toContain(v);
    }
    // 默认集合之外：default（preset 名）不在默认初始化集合行中。
    expect(text.match(/直接按默认初始化集合生成：[^\n]*/)?.[0] ?? '').not.toContain('default');
    expect(text).toContain('激活默认推荐 zai');
    expect(text).toContain('overwrite=true');
    expect(text).toContain('activate=true');
    expect(text).toContain('不手工编辑用户级配置');
  });

  test('补充要求会附加到指令末尾', () => {
    const text = buildOceanusConfigInstruction('只要轻量模型');
    expect(text).toContain('补充要求');
    expect(text).toContain('只要轻量模型');
  });

  test('execute 注入指令并透传 delivery', async () => {
    const prompts: Array<{ sessionID: string; text: string; delivery: string }> = [];
    const command = createOceanusConfigCommand({
      prompt: async (sessionID, text, delivery) => {
        prompts.push({ sessionID, text, delivery });
      },
      reply: async () => {},
    });
    await command.execute({
      sessionID: 'ses_test',
      prompt: { text: '  ' },
      delivery: 'steer',
    });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]?.sessionID).toBe('ses_test');
    expect(prompts[0]?.delivery).toBe('steer');
    expect(prompts[0]?.text).toContain('oceanus_config_generate');
  });

  test('prompt 失败时降级 synthetic 回执', async () => {
    const replies: string[] = [];
    const command = createOceanusConfigCommand({
      prompt: async () => {
        throw new Error('宿主 session.prompt 能力不可用');
      },
      reply: async (_sessionID, text) => {
        replies.push(text);
      },
    });
    await command.execute({
      sessionID: 'ses_test',
      prompt: { text: '' },
      delivery: 'queue',
    });
    expect(replies).toHaveLength(1);
    expect(replies[0]).toContain('宿主 session.prompt 能力不可用');
  });
});

describe('oceanus-config command · 实时模型目录', () => {
  function rawModel(providerID: string, id: string, opts: { released?: number; variants?: string[] } = {}) {
    return {
      providerID,
      id,
      modelID: id,
      name: id,
      type: 'chat',
      enabled: true,
      status: 'active',
      capabilities: { tools: true },
      variants: (opts.variants ?? []).map((variant) => ({ id: variant })),
      time: { released: opts.released ?? 0 },
    };
  }

  test('注入指令使用实时识别到的最新模型与动态默认集合', async () => {
    const prompts: Array<{ text: string }> = [];
    const command = createOceanusConfigCommand({
      prompt: async (_sessionID, text) => {
        prompts.push({ text });
      },
      reply: async () => {},
      listModels: async () => ({
        data: [
          rawModel('zai-coding-plan', 'glm-6.0', { released: 300, variants: ['low', 'high'] }),
          rawModel('zai-coding-plan', 'glm-6.0-flash', { released: 300, variants: ['low', 'high'] }),
          rawModel('openai', 'gpt-6.3-astra', { released: 200, variants: ['medium', 'high'] }),
          rawModel('openai', 'gpt-6.3-astra-fast', { released: 200, variants: ['low', 'high'] }),
          rawModel('company', 'GLM-5.3', { released: 100 }),
        ],
      }),
    });
    await command.execute({
      sessionID: 'ses_test',
      prompt: { text: '  ' },
      delivery: 'steer',
    });
    const text = prompts[0]?.text ?? '';
    expect(text).toContain('当前检测到的可用厂商');
    expect(text).toContain('- zai — 智谱 ZAI Coding Plan（GLM）');
    expect(text).toContain('- openai — OpenAI');
    expect(text).toContain('- company');
    expect(text).toMatch(/直接按默认初始化集合生成：zai、openai/);
    expect(text).toContain('其余可用厂商：company');
    expect(text).toContain('激活默认推荐 zai');
    expect(text).toContain('models.dev API');
    expect(text).toContain('具体模型不在此处指定');
    expect(text).toContain('primaryModel');
    // 指令只列可用厂商，不携带模型 ID，也不注入内置固定模型。
    expect(text).not.toContain('glm-6.0');
    expect(text).not.toContain('gpt-6.3-astra');
    expect(text).not.toContain('gpt-5.6-terra');
    expect(text).not.toContain('glm-5.3');
  });

  test('loadCatalog（models.dev 来源）注入厂商展示名，且指令不携带模型 ID', async () => {
    const { loadLiveModelCatalog } = await import('../config/model-catalog');
    const catalog = await loadLiveModelCatalog({
      fetchModelsDev: async () => ({
        openai: {
          id: 'openai',
          name: 'OpenAI Live',
          models: {
            'gpt-9': {
              id: 'gpt-9',
              name: 'GPT-9',
              release_date: '2026-12-20',
              tool_call: true,
              reasoning_options: [{ type: 'effort', values: ['low', 'high'] }],
            },
          },
        },
      }),
    });
    const prompts: Array<{ text: string }> = [];
    const command = createOceanusConfigCommand({
      prompt: async (_sessionID, text) => {
        prompts.push({ text });
      },
      reply: async () => {},
      loadCatalog: async () => catalog,
    });
    await command.execute({
      sessionID: 'ses_test',
      prompt: { text: '' },
      delivery: 'steer',
    });
    const text = prompts[0]?.text ?? '';
    expect(text).toContain('- openai — OpenAI Live');
    expect(text).toMatch(/直接按默认初始化集合生成：openai/);
    expect(text).toContain('激活默认推荐 openai');
    expect(text).toContain('models.dev API');
    expect(text).not.toContain('gpt-9');
  });

  test('检测到模型时默认集合缺失 zai 则推荐首个可用厂商', async () => {
    const prompts: Array<{ text: string }> = [];
    const command = createOceanusConfigCommand({
      prompt: async (_sessionID, text) => {
        prompts.push({ text });
      },
      reply: async () => {},
      listModels: async () => ({
        data: [rawModel('company', 'GLM-5.3', { released: 100 })],
      }),
    });
    await command.execute({
      sessionID: 'ses_test',
      prompt: { text: '' },
      delivery: 'queue',
    });
    const text = prompts[0]?.text ?? '';
    expect(text).toMatch(/直接按默认初始化集合生成：company/);
    expect(text).toContain('激活默认推荐 company');
  });

  test('模型目录为空时提示先配置 provider，不生成固定模型', async () => {
    const prompts: Array<{ text: string }> = [];
    const command = createOceanusConfigCommand({
      prompt: async (_sessionID, text) => {
        prompts.push({ text });
      },
      reply: async () => {},
      listModels: async () => ({ data: [] }),
    });
    await command.execute({
      sessionID: 'ses_test',
      prompt: { text: '' },
      delivery: 'steer',
    });
    const text = prompts[0]?.text ?? '';
    expect(text).toContain('没有检测到可用的聊天模型');
    expect(text).not.toContain('直接按默认初始化集合生成');
    expect(text).not.toContain('不手工编辑用户级配置 JSON 来生成内置厂商 preset');
  });

  test('模型目录读取失败时回退内置 blueprint 并注明原因', async () => {
    const prompts: Array<{ text: string }> = [];
    const command = createOceanusConfigCommand({
      prompt: async (_sessionID, text) => {
        prompts.push({ text });
      },
      reply: async () => {},
      listModels: async () => {
        throw new Error('host unavailable');
      },
    });
    await command.execute({
      sessionID: 'ses_test',
      prompt: { text: '' },
      delivery: 'steer',
    });
    const text = prompts[0]?.text ?? '';
    expect(text).toContain('读取实时模型目录失败');
    expect(text).toContain('host unavailable');
    expect(text).toContain('不手工编辑用户级配置');
    expect(text).toMatch(/直接按默认初始化集合生成：zai、openai/);
  });
});
