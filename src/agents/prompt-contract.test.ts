import { describe, expect, test } from 'bun:test';
import { createAgents } from './index';
import { PluginConfigSchema } from '../config/schema';
import { resolvePresetAgents } from '../config/loader';
import { CORE_RESULT_CONTRACT, ROLE_RESULT_CONTRACTS } from './result-contract';
import { CHILD_BLOCKING_PROTOCOL } from './protocol';

describe('promptContract 显式契约模式', () => {
  test('schema 接受 none/core 并拒绝未知值', () => {
    for (const value of ['none', 'core']) {
      const parsed = PluginConfigSchema.safeParse({
        agents: { explorer: { prompt: '自定义侦察', promptContract: value } },
      });
      expect(parsed.success).toBe(true);
    }
    expect(
      PluginConfigSchema.safeParse({
        agents: { explorer: { prompt: '自定义侦察', promptContract: 'unknown' } },
      }).success,
    ).toBe(false);
  });

  test('默认子 agent 同时包含核心与角色契约及阻塞协议', () => {
    const agents = createAgents();
    for (const name of ['explorer', 'librarian', 'oracle', 'observer', 'designer', 'fixer'] as const) {
      const agent = agents.find((item) => item.name === name)!;
      expect(agent, `${name} 存在`).toBeDefined();
      expect(agent.system, `${name} 包含核心契约`).toContain(CORE_RESULT_CONTRACT.trim());
      expect(agent.system, `${name} 包含角色契约`).toContain(`角色输出契约（${name}）`);
      expect(agent.system, `${name} 包含阻塞协议`).toContain(CHILD_BLOCKING_PROTOCOL);
      expect(agent.system, `${name} 包含角色专属文本`).toContain(ROLE_RESULT_CONTRACTS[name]);
    }
  });

  test('prompt 默认保持整段替换旧语义（无核心契约、无角色契约、无阻塞协议）', () => {
    const config = PluginConfigSchema.parse({
      agents: {
        explorer: { prompt: '自定义侦察提示' },
        librarian: { prompt: '自定义研究提示', promptContract: 'none' },
      },
    });
    const agents = createAgents(config);
    for (const [name, text] of [['explorer', '自定义侦察提示'], ['librarian', '自定义研究提示']] as const) {
      const system = agents.find((item) => item.name === name)!.system;
      expect(system).toBe(text);
      expect(system).not.toContain('# 结果');
      expect(system).not.toContain('角色输出契约');
      expect(system).not.toContain(CHILD_BLOCKING_PROTOCOL);
    }
  });

  test('单独配置 promptContract=core 且无 prompt 时不重复追加或改变默认契约', () => {
    const config = PluginConfigSchema.parse({
      agents: { explorer: { promptContract: 'core' } },
    });
    const explorer = createAgents(config).find((item) => item.name === 'explorer')!;
    expect(explorer.system).toContain(CORE_RESULT_CONTRACT.trim());
    expect(explorer.system?.split('## 返回格式（强制）').length).toBe(2);
    expect(explorer.system).toContain('角色输出契约（explorer）');
    expect(explorer.system?.split(CHILD_BLOCKING_PROTOCOL).length).toBe(2);
  });

  test('promptContract=core 仅追加最小核心契约与子 agent 阻塞协议', () => {
    const config = PluginConfigSchema.parse({
      agents: { explorer: { prompt: '自定义侦察提示', promptContract: 'core' } },
    });
    const explorer = createAgents(config).find((item) => item.name === 'explorer')!;
    expect(explorer.system?.startsWith('自定义侦察提示\n\n')).toBe(true);
    expect(explorer.system).toContain(CORE_RESULT_CONTRACT.trim());
    expect(explorer.system).toContain(CHILD_BLOCKING_PROTOCOL);
    expect(explorer.system).not.toContain('角色输出契约（explorer）');
    expect(explorer.system).not.toContain('默认最多列出 15 条');
  });

  test('主 agent 忽略 promptContract，保持 prompt 整段替换', () => {
    const config = PluginConfigSchema.parse({
      agents: {
        oceanus: { prompt: '自定义主提示', promptContract: 'core' },
        sisyphus: { prompt: '自定义流程提示', promptContract: 'core' },
        prometheus: { prompt: '自定义规划提示', promptContract: 'core' },
      },
    });
    const agents = createAgents(config);
    for (const [name, text] of [
      ['oceanus', '自定义主提示'],
      ['sisyphus', '自定义流程提示'],
      ['prometheus', '自定义规划提示'],
    ] as const) {
      const system = agents.find((item) => item.name === name)!.system;
      expect(system).toBe(text);
      expect(system).not.toContain('# 结果');
      expect(system).not.toContain(CHILD_BLOCKING_PROTOCOL);
    }
  });

  test('preset 合并保留 promptContract 字段', () => {
    const resolved = resolvePresetAgents({
      preset: 'fast',
      presets: {
        fast: { explorer: { prompt: '预设提示', promptContract: 'core' } },
      },
      agents: { explorer: { model: 'openai/gpt' } },
    });
    expect(resolved.explorer).toEqual({
      prompt: '预设提示',
      promptContract: 'core',
      model: 'openai/gpt',
    });
  });
});
