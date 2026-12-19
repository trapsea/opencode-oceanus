import { describe, expect, test } from 'bun:test';
import {
  applyEdit,
  assertFresh,
  configuredPrompt,
  decode,
  mergeWorkflowConfigs,
  normalizeWorkflow,
  presetNames,
  resolve,
  selected,
  toWorkflowConfig,
  type Change,
  type Files,
  type WorkflowConfig,
} from './config-core';

const layer = (text: string | null, path = 'config.jsonc') => ({
  path,
  text,
  config: text === null ? {} : decode(text),
});

const files = (user: string | null, project: string | null): Files => ({
  user: layer(user, 'user.jsonc'),
  project: layer(project, 'project.jsonc'),
});

const patch = (baseline: Files, scope: 'user' | 'project', changes: Change[], target?: string) =>
  applyEdit(baseline, {
    scope,
    ...(target === undefined ? {} : { target }),
    changes,
  });

describe('桌面配置逻辑（服务端）', () => {
  test('显式用户模型优先于项目预设，项目单独覆盖变体', () => {
    const state = files(
      '{"preset":"fast","agents":{"oracle":{"model":"a/b#low"}}}',
      '{"disabled_agents":["oceanus","observer"],"presets":{"fast":{"oracle":{"model":"c/d"}}},"agents":{"oracle":{"variant":"high"}}}',
    );
    expect(resolve(state, 'oceanus').disabled).toBe(false);
    expect(resolve(state, 'observer').disabled).toBe(true);
    expect(resolve(state, 'oracle')).toMatchObject({ model: 'a/b', variant: 'high', variantSource: '项目覆盖' });
    state.project = patch(state, 'project', [{ agent: 'oracle', field: 'variant' }]);
    expect(resolve(state, 'oracle').variant).toBe('low');
  });

  test('JSONC 保留注释、数组与额外字段，并拒绝外部变化', () => {
    const state = files(null, `{
  // 保留注释
  "agents":{"fixer":{"model":[{"id":"a/b"},"c/d"],"temperature":0.1}},
  "other": true
}`);
    const result = patch(state, 'project', [{ agent: 'fixer', field: 'variant', value: 'high' }]);
    expect(result.text).toContain('// 保留注释');
    expect(result.text).toContain('"other": true');
    expect(result.config.agents?.fixer).toEqual({
      model: [{ id: 'a/b' }, 'c/d'],
      temperature: 0.1,
      variant: 'high',
    });
    expect(() => assertFresh(state, { ...state, project: result })).toThrow('外部修改');
  });

  test('拒绝重复键、损坏 JSONC、未知模型格式与未知配置项', () => {
    expect(() => decode('{"agents":{}, "agents":{}}')).toThrow('重复字段');
    expect(() => decode('{"agents":')).toThrow('JSONC 格式错误');
    expect(() => decode('[]')).toThrow('JSONC 格式错误');
    expect(() => patch(files(null, '{}'), 'project', [{ agent: 'oracle', field: 'model', value: 'no-provider' }])).toThrow();
    expect(() => patch(files(null, '{}'), 'project', [{ agent: 'unknown', field: 'model', value: 'a/b' }])).toThrow('未知配置项');
    expect(() => patch(files(null, '{}'), 'project', [{ agent: 'oracle', field: 'prompt', value: '   ' }])).toThrow('提示词不能为空');
  });

  test('两层同名预设合并，编辑未激活预设不受独立覆盖影响', () => {
    const state = files(
      '{"preset":"A","presets":{"A":{},"B":{"oracle":{"model":"b/model","variant":"low"}}},"agents":{"oracle":{"model":"user/model"}}}',
      '{\n // 保留\n "presets":{"B":{"oracle":{"variant":"high","temperature":0.2}},"C":{}},\n "agents":{"oracle":{"variant":"max"}}\n}',
    );
    expect(presetNames(state, 'user')).toEqual(['A', 'B']);
    expect(presetNames(state, 'project')).toEqual(['A', 'B', 'C']);
    const edit = { scope: 'project' as const, target: 'B', changes: [] as Change[] };
    expect(resolve(state, 'oracle', edit)).toMatchObject({ model: 'b/model', variant: 'high' });
    expect(resolve(state, 'oracle', { ...edit, scope: 'user' })).toMatchObject({ model: 'b/model', variant: 'low' });
    state.project = applyEdit(state, { ...edit, changes: [{ agent: 'oracle', field: 'model', value: 'new/model' }] });
    expect(state.project.text).toContain('// 保留');
    expect(state.project.config.presets?.B.oracle).toEqual({ variant: 'high', temperature: 0.2, model: 'new/model' });
    expect(selected(state, 'project')).toBe('A');
    const before = state.project.config;
    state.project = applyEdit(state, { scope: 'project', active: 'B', changes: [] });
    expect(state.project.config).toEqual({ ...before, preset: 'B' });
    expect(resolve(state, 'oracle')).toMatchObject({ model: 'user/model', variant: 'max', preset: 'B' });
    state.project = applyEdit(state, { scope: 'project', active: null, changes: [] });
    expect(state.project.config).toEqual(before);
    expect(selected(state, 'project')).toBe('A');
    expect(() => applyEdit(state, { scope: 'user', active: 'C', changes: [] })).toThrow();
  });

  test('新建预设可同时激活，名称唯一且禁止未知选择', () => {
    const state = files(null, null);
    const name = '自定义.1';
    state.user = applyEdit(state, {
      scope: 'user',
      target: name,
      create: true,
      active: name,
      changes: [{ agent: 'oracle', field: 'model', value: 'a/b' }],
    });
    expect(state.user.config).toEqual({ preset: name, presets: { [name]: { oracle: { model: 'a/b' } } } });
    for (const target of [' ', name, '__proto__']) {
      expect(() => applyEdit(state, { scope: 'user', target, create: true, active: name, changes: [] })).toThrow();
    }
    expect(() => applyEdit(state, { scope: 'project', active: '不存在', changes: [] })).toThrow();
    state.project = applyEdit(state, {
      scope: 'project',
      target: name,
      changes: [{ agent: 'oracle', field: 'variant', value: 'high' }],
    });
    expect(state.project.config).toEqual({ presets: { [name]: { oracle: { variant: 'high' } } } });
    expect(resolve(state, 'oracle')).toMatchObject({ model: 'a/b', variant: 'high' });
  });

  test('仅删除本层定义并保护项目引用', () => {
    const state = files(
      '{"preset":"shared","presets":{"shared":{"oracle":{"model":"a/b"}},"other":{}},"agents":{"fixer":{"model":"x/y"}}}',
      '{"preset":"shared","presets":{"shared":{"oracle":{"variant":"high"}}},"otherSetting":true}',
    );
    const userBefore = state.user.text;
    state.project = applyEdit(state, { scope: 'project', target: 'shared', remove: true, changes: [] });
    expect(state.user.text).toBe(userBefore);
    expect(state.project.config.preset).toBe('shared');
    expect(resolve(state, 'oracle')).toMatchObject({ model: 'a/b', variant: '' });
    expect(() => applyEdit(state, { scope: 'project', target: 'shared', remove: true, changes: [] })).toThrow();
    expect(() => applyEdit(state, { scope: 'user', target: 'shared', remove: true, changes: [] })).toThrow(
      '当前项目固定',
    );
    state.project = applyEdit(state, { scope: 'project', active: null, changes: [] });
    state.user = applyEdit(state, { scope: 'user', target: 'shared', remove: true, changes: [] });
    expect(state.user.config.preset).toBeUndefined();
    expect(state.user.config.presets).toEqual({ other: {} });
    expect(state.user.config.agents).toEqual({ fixer: { model: 'x/y' } });
    expect(() =>
      applyEdit(state, {
        scope: 'user',
        target: 'other',
        remove: true,
        changes: [{ agent: 'oracle', field: 'model', value: 'a/b' }],
      }),
    ).toThrow();
  });

  test('提示词覆盖按原文保存、清除，并按层级解析继承值', () => {
    const state = files(
      '{"presets":{"base":{"oracle":{"prompt":"用户预设提示词","orchestratorPrompt":"用户附加"}}}}',
      null,
    );
    const edit = { scope: 'project' as const, target: 'base', changes: [] as Change[] };
    expect(configuredPrompt(state, 'oracle', 'prompt', edit)).toEqual({
      value: '用户预设提示词',
      source: '用户预设',
    });
    expect(configuredPrompt(state, 'oracle', 'orchestratorPrompt', edit)).toEqual({
      value: '用户附加',
      source: '用户预设',
    });
    state.project = applyEdit(state, {
      ...edit,
      changes: [
        { agent: 'oracle', field: 'prompt', value: '第一行\n  第二行' },
        { agent: 'oracle', field: 'orchestratorPrompt', value: '项目附加' },
      ],
    });
    expect(state.project.config.presets?.base.oracle).toEqual({
      prompt: '第一行\n  第二行',
      orchestratorPrompt: '项目附加',
    });
    expect(configuredPrompt(state, 'oracle', 'prompt', edit)).toEqual({
      value: '第一行\n  第二行',
      source: '项目预设',
    });
    state.project = applyEdit(state, {
      ...edit,
      changes: [
        { agent: 'oracle', field: 'prompt' },
        { agent: 'oracle', field: 'orchestratorPrompt' },
      ],
    });
    expect(state.project.config.presets?.base.oracle).toBeUndefined();
    expect(configuredPrompt(state, 'oracle', 'prompt', edit).value).toBe('用户预设提示词');
  });

  test('提示词字段编辑保留 Oceanus 文件中已有的额外字段', () => {
    const state = files(
      '{"presets":{"自定义":{"oracle":{"model":"a/b","prompt":"保留提示词","orchestratorPrompt":"附加"}}}}',
      null,
    );
    const updated = applyEdit(state, {
      scope: 'user',
      target: '自定义',
      changes: [{ agent: 'oracle', field: 'variant', value: 'high' }],
    });
    expect(updated.config.presets?.自定义.oracle).toEqual({
      model: 'a/b',
      variant: 'high',
      prompt: '保留提示词',
      orchestratorPrompt: '附加',
    });
  });

  test('独立 Agent 覆盖可整体删除，且不影响预设和模型字段', () => {
    const state = files(
      null,
      '{"preset":"A","agents":{"oracle":{"model":"a/b","prompt":"自定义"}},"presets":{"A":{"oracle":{"model":"c/d"}}}}',
    );
    expect(state.project.config.agents?.oracle).toEqual({ model: 'a/b', prompt: '自定义' });
    state.project = applyEdit(state, { scope: 'project', removeAgents: ['oracle'], changes: [] });
    expect(state.project.config.agents).toBeUndefined();
    expect(state.project.config.presets?.A.oracle).toEqual({ model: 'c/d' });
    expect(resolve(state, 'oracle')).toMatchObject({ model: 'c/d' });
    expect(() =>
      applyEdit(state, {
        scope: 'project',
        removeAgents: ['oracle'],
        changes: [{ agent: 'oracle', field: 'model', value: 'x/y' }],
      }),
    ).toThrow();
    expect(() =>
      applyEdit(state, { scope: 'project', target: 'A', removeAgents: ['oracle'], changes: [] }),
    ).toThrow();
    state.project = patch(state, 'project', [{ agent: 'fixer', field: 'model', value: 'x/y' }]);
    state.project = patch(state, 'project', [{ agent: 'fixer', field: 'model' }]);
    expect(state.project.config.agents).toBeUndefined();
  });

  test('workflow 顶层配置可校验、JSONC 局部保存与移除', () => {
    const state = files('{\n  // 保留注释\n  "preset": "A"\n}\n', null);
    const workflow: WorkflowConfig = {
      features: { sdd: 'off', tdd: 'on', review_loop: 'ask', browser_verify: 'off' },
      stages: [
        'intake',
        'discuss',
        { id: 'security-review', name: '安全评审', instructions: '检查威胁模型并输出报告。' },
        'plan',
        'execute',
        'finish',
      ],
    };
    state.user = applyEdit(state, { scope: 'user', changes: [], workflow });
    expect(state.user.config.workflow).toEqual(workflow);
    expect(state.user.text).toContain('// 保留注释');
    expect(state.user.config.preset).toBe('A');
    expect(() => applyEdit(state, { scope: 'user', changes: [], workflow: { stages: [] } })).toThrow();
    expect(() =>
      applyEdit(state, { scope: 'user', changes: [], workflow: { stages: ['plan', 'plan'] } }),
    ).toThrow();
    expect(() =>
      applyEdit(state, { scope: 'user', changes: [], workflow: { stages: ['Bad_Id'] } }),
    ).toThrow();
    expect(() =>
      applyEdit(state, {
        scope: 'user',
        changes: [{ agent: 'oracle', field: 'model', value: 'a/b' }],
        workflow,
      }),
    ).toThrow('工作流配置只能单独保存');
    state.user = applyEdit(state, { scope: 'user', changes: [], workflow: null });
    expect(state.user.config.workflow).toBeUndefined();
    expect(state.user.config.preset).toBe('A');
    expect(state.user.text).toContain('// 保留注释');
  });

  test('workflow 规范化、默认裁剪与用户项目合并', () => {
    const defaults = normalizeWorkflow(undefined);
    expect(defaults.features).toEqual({ sdd: 'ask', tdd: 'ask', review_loop: 'ask', browser_verify: 'ask' });
    expect(defaults.stages).toEqual(['intake', 'discuss', 'plan', 'execute', 'review', 'finish']);
    expect(toWorkflowConfig(defaults)).toBeNull();
    const draft = normalizeWorkflow({ features: { sdd: 'off' }, stages: ['intake', 'execute'] });
    expect(toWorkflowConfig(draft)).toEqual({ features: { sdd: 'off' }, stages: ['intake', 'execute'] });
    const merged = mergeWorkflowConfigs(
      { features: { sdd: 'on', tdd: 'off' }, stages: ['intake', 'finish'] },
      { features: { sdd: 'off' } },
    );
    expect(merged.features).toEqual({ sdd: 'off', tdd: 'off', review_loop: 'ask', browser_verify: 'ask' });
    expect(merged.stages).toEqual(['intake', 'finish']);
  });
});
