import { describe, expect, test } from 'bun:test';
import { builtinWorkflowStages, mergeWorkflowConfigs, normalizeWorkflow, resolve, toWorkflowConfig } from '../../gui/config';

const layer = (config: Record<string, unknown>, path = 'config.jsonc') => ({ path, text: JSON.stringify(config), config });
const files = (user: Record<string, unknown>, project: Record<string, unknown> = {}) => ({
  user: layer(user, 'user.jsonc'),
  project: layer(project, 'project.jsonc'),
});

describe('桌面配置逻辑（GUI 前端）', () => {
  test('两层按覆盖优先级解析模型、变体与禁用状态', () => {
    const state = files(
      { preset: 'fast', presets: { fast: { oracle: { model: 'a/b#low' } } }, agents: { oracle: { prompt: 'user' } } },
      { agents: { oracle: { variant: 'high' } }, disabled_agents: ['observer'] },
    );
    expect(resolve(state, 'oracle')).toMatchObject({
      model: 'a/b',
      variant: 'high',
      modelSource: '用户预设',
      variantSource: '项目覆盖',
    });
    expect(resolve(state, 'observer').disabled).toBe(true);
    expect(resolve(state, 'oceanus').disabled).toBe(false);
  });

  test('编辑预设时隔离独立覆盖，并支持合并 workflow', () => {
    const state = files(
      {
        preset: 'A',
        presets: { A: { oracle: { model: 'user/preset', variant: 'low' } } },
        agents: { oracle: { model: 'user/model' } },
      },
      { presets: { A: { oracle: { model: 'project/model', variant: 'high' } } } },
    );
    expect(resolve(state, 'oracle')).toMatchObject({ model: 'user/model', variant: 'high' });
    expect(resolve(state, 'oracle', { scope: 'project', target: 'A', changes: [] })).toMatchObject({
      model: 'project/model',
      variant: 'high',
    });
    expect(resolve(state, 'oracle', { scope: 'user', target: 'A', changes: [] })).toMatchObject({
      model: 'user/preset',
      variant: 'low',
    });
    const merged = mergeWorkflowConfigs(
      { features: { sdd: 'on', tdd: 'off' }, stages: ['intake', 'finish'] },
      { features: { sdd: 'off' } },
    );
    expect(merged.features).toEqual({ sdd: 'off', tdd: 'off', review_loop: 'ask', browser_verify: 'ask' });
    expect(merged.stages).toEqual(['intake', 'finish']);
  });

  test('默认 workflow 裁剪为 null，非默认保留阶段与自定义字段', () => {
    const defaults = normalizeWorkflow(undefined);
    expect(defaults.stages).toEqual(builtinWorkflowStages.map((stage) => stage.id));
    expect(toWorkflowConfig(defaults)).toBeNull();
    expect(
      toWorkflowConfig(
        normalizeWorkflow({
          features: { tdd: 'on' },
          stages: ['intake', { id: 'security', name: '安全评审', instructions: '检查权限。' }],
        }),
      ),
    ).toEqual({
      features: { tdd: 'on' },
      stages: ['intake', { id: 'security', name: '安全评审', instructions: '检查权限。' }],
    });
  });
});
