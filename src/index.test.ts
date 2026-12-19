import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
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
});
