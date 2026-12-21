import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import plugin, { mergeAgentPermissions, runSetup } from './index';
import type { PluginSetupContext } from './runtime/types';
import type { PluginConfig } from './config/schema';

describe('插件入口', () => {
  test('声明插件标识和初始化入口', () => {
    expect(plugin.id).toBe('opencode-oceanus');
    expect(typeof plugin.setup).toBe('function');
  });

  test('配置加载使用宿主项目目录，并注册默认代理和命令', async () => {
    const loadedDirectories: string[] = [];
    const removed: string[] = [];
    const commands: string[] = [];
    let defaultAgent = '';
    let onDispose!: () => void;
    const disposed = new Promise<void>((resolve) => { onDispose = resolve; });
    const ctx = {
      location: { directory: '/项目目录' },
      agent: {
        transform: async (apply: (draft: any) => void) => {
          apply({
            get: (name: string) => name === 'build' || name === 'plan',
            remove: (name: string) => removed.push(name),
            update: (_name: string, update: (agent: any) => void) =>
              update({ request: { settings: {}, body: {} } }),
            default: (name: string) => { defaultAgent = name; },
          });
          return { dispose: async () => { onDispose(); } };
        },
        reload: async () => {},
      },
      skill: { transform: async (apply: (draft: any) => void) => apply({ add() {} }), reload: async () => {} },
      tool: {
        transform: async (apply: (draft: any) => void) => apply({ add() {} }),
        hook: async () => ({ dispose: async () => {} }),
      },
      command: {
        transform: async (apply: (draft: any) => void) =>
          apply({ add: (command: { name: string }) => commands.push(command.name) }),
        reload: async () => {},
      },
      session: {},
    } as unknown as PluginSetupContext;
    const configDir = mkdtempSync(join(tmpdir(), 'oceanus-index-test-'));
    const previousConfigDir = process.env.OPENCODE_CONFIG_DIR;
    process.env.OPENCODE_CONFIG_DIR = configDir;
    let cleanup: (() => void) | undefined;
    try {
      cleanup = await runSetup(ctx, {
        loadConfig: ({ directory }) => {
          loadedDirectories.push(directory);
          return { agents: {}, tools: {}, hooks: {}, agentBrowser: { enabled: false } } as PluginConfig;
        },
        logger: () => {},
      });
      expect(typeof cleanup).toBe('function');
      expect(loadedDirectories).toEqual(['/项目目录']);
      expect(defaultAgent).toBe('oceanus');
      expect(removed).toEqual(['build', 'plan']);
      expect(commands).toEqual(['preset', 'git-commit', 'ai-ratio', 'oceanus-config']);
    } finally {
      cleanup?.();
      if (cleanup) await disposed;
      if (previousConfigDir === undefined) delete process.env.OPENCODE_CONFIG_DIR;
      else process.env.OPENCODE_CONFIG_DIR = previousConfigDir;
      rmSync(configDir, { recursive: true, force: true });
    }
  });

  test('权限合并按动作替换并保留新规则顺序，不修改原数组', () => {
    const existing = [
      { action: '*', resource: '*', effect: 'allow' },
      { action: 'edit', resource: '*', effect: 'ask' },
    ];
    const incoming = [
      { action: 'edit', resource: '*', effect: 'deny' },
      { action: 'edit', resource: 'src/**', effect: 'allow' },
    ];
    const result = mergeAgentPermissions(existing, incoming);
    expect(result).toEqual([existing[0], ...incoming]);
    expect(existing).toHaveLength(2);
    expect(mergeAgentPermissions(result, incoming)).toEqual(result);
  });

  test('models.dev API + ctx.model.list 接入 /oceanus-config 指令与 oceanus_config_generate 工具', async () => {
    const capturedCommands: Array<{ name: string; execute: (input: any) => Promise<void> }> = [];
    const capturedTools: Array<{ name: string; execute: (input: unknown, context: unknown) => Promise<{ content: string }> }> = [];
    const prompts: Array<{ sessionID: string; text: string; delivery: string }> = [];
    const modelCalls: unknown[] = [];
    let modelsDevCalls = 0;
    const ctx = {
      location: { directory: '/项目目录' },
      agent: {
        transform: async (apply: (draft: any) => void) => {
          apply({
            get: () => false,
            remove: () => {},
            update: (_name: string, update: (agent: any) => void) =>
              update({ request: { settings: {}, body: {} } }),
            default: () => {},
          });
          return { dispose: async () => {} };
        },
        reload: async () => {},
      },
      skill: { transform: async (apply: (draft: any) => void) => apply({ add() {} }), reload: async () => {} },
      command: {
        transform: async (apply: (draft: any) => void) => apply({ add: (command: any) => capturedCommands.push(command) }),
        reload: async () => {},
      },
      tool: {
        transform: async (apply: (draft: any) => void) => apply({ add: (tool: any) => capturedTools.push(tool) }),
        hook: async () => ({ dispose: async () => {} }),
      },
      session: {
        prompt: async (input: { sessionID: string; text: string; delivery: string }) => {
          prompts.push(input);
        },
      },
      model: {
        list: async (input: unknown) => {
          modelCalls.push(input);
          return {
            data: [
              {
                providerID: 'openai',
                id: 'gpt-6.3-astra',
                modelID: 'gpt-6.3-astra',
                name: 'GPT-6.3 Astra',
                type: 'chat',
                enabled: true,
                status: 'active',
                capabilities: { tools: true },
                variants: [{ id: 'medium' }, { id: 'high' }],
                time: { released: 200 },
              },
              {
                providerID: 'company',
                id: 'GLM-5.3',
                modelID: 'GLM-5.3',
                name: 'GLM-5.3',
                type: 'chat',
                enabled: true,
                status: 'active',
                capabilities: { tools: true },
                variants: [],
                time: { released: 0 },
              },
            ],
          };
        },
      },
    } as unknown as PluginSetupContext;
    const configDir = mkdtempSync(join(tmpdir(), 'oceanus-index-model-test-'));
    const previousConfigDir = process.env.OPENCODE_CONFIG_DIR;
    process.env.OPENCODE_CONFIG_DIR = configDir;
    let cleanup: (() => void) | undefined;
    try {
      cleanup = await runSetup(ctx, {
        loadConfig: () => ({ agents: {}, tools: {}, hooks: {}, agentBrowser: { enabled: false } }) as PluginConfig,
        logger: () => {},
        fetchModelsDev: async () => {
          modelsDevCalls += 1;
          return {
            openai: {
              id: 'openai',
              name: 'OpenAI Live',
              models: {
                'gpt-9-astra': {
                  id: 'gpt-9-astra',
                  name: 'GPT-9 Astra',
                  release_date: '2026-12-20',
                  tool_call: true,
                  reasoning_options: [{ type: 'effort', values: ['low', 'medium', 'high'] }],
                },
                'gpt-9-astra-fast': {
                  id: 'gpt-9-astra-fast',
                  name: 'GPT-9 Astra Fast',
                  release_date: '2026-12-20',
                  tool_call: true,
                  reasoning_options: [{ type: 'effort', values: ['low', 'high'] }],
                },
              },
            },
            anthropic: {
              id: 'anthropic',
              name: 'Anthropic',
              models: {
                'claude-x': {
                  id: 'claude-x',
                  name: 'Claude X',
                  release_date: '2026-12-21',
                  tool_call: true,
                },
              },
            },
          };
        },
      });

      const command = capturedCommands.find((entry) => entry.name === 'oceanus-config');
      expect(command).toBeDefined();
      await command!.execute({ sessionID: 'ses_1', prompt: { text: '' }, delivery: 'steer' });
      expect(prompts).toHaveLength(1);
      const promptText = prompts[0]?.text ?? '';
      expect(promptText).toContain('- openai — OpenAI Live');
      expect(promptText).toContain('- company');
      expect(promptText).toContain('models.dev API');
      expect(promptText).not.toContain('gpt-9-astra');
      expect(promptText).not.toContain('gpt-6.3-astra');
      expect(promptText).not.toContain('anthropic');
      expect(modelCalls[0]).toEqual({ location: { directory: '/项目目录' } });

      const tool = capturedTools.find((entry) => entry.name === 'oceanus_config_generate');
      expect(tool).toBeDefined();
      const raw = await tool!.execute({ vendor: 'openai' }, { sessionID: 'ses_1' });
      const result = JSON.parse(raw.content) as {
        ok: boolean;
        source?: string;
        catalogOrigin?: string;
        message?: string;
        primaryModel?: string;
        lightModel?: string;
      };
      expect(result.ok).toBe(true);
      expect(result.source).toBe('catalog');
      expect(result.catalogOrigin).toBe('models-dev');
      expect(result.message).toContain('models.dev 实时模型目录');
      expect(result.primaryModel).toBe('openai/gpt-9-astra');
      expect(result.lightModel).toBe('openai/gpt-9-astra-fast');
      // 命令与工具共享同一缓存窗口内的 models.dev 拉取与宿主模型目录查询。
      expect(modelsDevCalls).toBe(1);
      expect(modelCalls).toHaveLength(1);
      const configFile = join(configDir, 'opencode-oceanus.jsonc');
      expect(existsSync(configFile)).toBe(true);
      expect(readFileSync(configFile, 'utf8')).toContain('openai/gpt-9-astra');
    } finally {
      cleanup?.();
      if (previousConfigDir === undefined) delete process.env.OPENCODE_CONFIG_DIR;
      else process.env.OPENCODE_CONFIG_DIR = previousConfigDir;
      rmSync(configDir, { recursive: true, force: true });
    }
  });
});
