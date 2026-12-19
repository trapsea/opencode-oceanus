import { describe, expect, test } from 'bun:test';
import { PluginConfigSchema } from '../config/schema';
import { createAgents } from '../agents';
import { OCEANUS_SKILLS, buildOceanusSkills } from '../skills';
import { normalizeWorkflow } from './resolve';
import { SISYPHUS_WORKFLOW_PROTOCOL } from '../agents/protocol';

const FEATURE_TOKEN = /\bSDD\b|\bTDD\b|review_loop|browser_verify/;

describe('workflow 配置解析', () => {
  test('缺省配置保持六阶段与全部 ask', () => {
    const workflow = normalizeWorkflow(undefined);
    expect(workflow.customized).toBe(false);
    expect(workflow.features).toEqual({
      sdd: 'ask',
      tdd: 'ask',
      review_loop: 'ask',
      browser_verify: 'ask',
    });
    expect(workflow.stages.map((stage) => stage.id)).toEqual([
      'intake', 'discuss', 'plan', 'execute', 'review', 'finish',
    ]);
  });

  test('schema 校验重复阶段、非法自定义 id 与空阶段列表', () => {
    expect(PluginConfigSchema.safeParse({ workflow: { stages: [] } }).success).toBe(false);
    expect(PluginConfigSchema.safeParse({ workflow: { stages: ['plan', 'plan'] } }).success).toBe(false);
    expect(PluginConfigSchema.safeParse({ workflow: { stages: [{ id: 'Bad_Id', name: 'x', instructions: 'y' }] } }).success).toBe(false);
    expect(PluginConfigSchema.safeParse({ workflow: { stages: [{ id: 'review', name: 'x', instructions: 'y' }] } }).success).toBe(false);
    expect(PluginConfigSchema.safeParse({
      workflow: {
        features: { sdd: 'off', tdd: 'on', review_loop: 'ask', browser_verify: 'off' },
        stages: ['intake', { id: 'security-review', name: '安全评审', instructions: '检查威胁模型。' }, 'finish'],
      },
    }).success).toBe(true);
  });

  test('移除 Review 阶段时 review_loop 自动按关闭处理', () => {
    const workflow = normalizeWorkflow({
      features: { review_loop: 'ask' },
      stages: ['intake', 'plan', 'execute', 'finish'],
    });
    expect(workflow.effectiveFeatures.review_loop).toBe('off');
    expect(workflow.hasReviewStage).toBe(false);
    expect(workflow.customized).toBe(true);
  });
});

describe('workflow 配置渲染', () => {
  test('默认配置输出与旧版一致', () => {
    const skills = buildOceanusSkills({});
    expect(skills).toEqual(OCEANUS_SKILLS);
    const sisyphus = createAgents({}).find((agent) => agent.name === 'sisyphus')!;
    expect(sisyphus.system).toContain(SISYPHUS_WORKFLOW_PROTOCOL.trim());
    expect(sisyphus.description).toContain('intake → discuss → plan → execute → review → finish');
  });

  test('关闭全部特性后移除对应规则、注入关闭状态，且 Intake 不再询问执行配置', () => {
    const config = {
      workflow: {
        features: { sdd: 'off', tdd: 'off', review_loop: 'off', browser_verify: 'off' },
      },
    };
    const workflow = normalizeWorkflow(config.workflow);
    expect(workflow.customized).toBe(true);
    const skills = buildOceanusSkills(config);
    const intake = skills.find((skill) => skill.name === 'oceanus-intake')!;
    expect(intake.content).toContain('执行配置记录');
    expect(intake.content).not.toContain('执行配置批问');
    expect(intake.content).not.toContain('## TDD 与测试纪律');
    expect(intake.content).not.toContain('browser_verify=on');
    expect(intake.content).toContain('当前工作流配置');
    for (const skill of skills) {
      expect(skill.content).not.toContain('## TDD 与测试纪律');
      expect(skill.content).not.toContain('browser_verify=on');
      expect(skill.content).not.toContain('SDD 开启时');
      expect(skill.content).not.toContain('BLOCKER 修复后的去向（执行配置 review_loop 控制）');
    }
    const agents = createAgents(config);
    const sisyphus = agents.find((agent) => agent.name === 'sisyphus')!;
    expect(sisyphus.system).not.toContain('六阶段总契约');
    expect(sisyphus.system).toContain('SDD（文档驱动落盘）：关闭');
    expect(sisyphus.system).toContain('TDD（测试先行）：关闭');
    expect(sisyphus.system).toContain('Review 循环执行（review_loop）：关闭');
    expect(sisyphus.system).toContain('browser_verify（仅前端任务）：关闭');
    const oracle = agents.find((agent) => agent.name === 'oracle')!;
    expect(oracle.system).toContain('SDD（文档驱动落盘）：关闭');
  });

  test('部分 ask 时只询问未固定特性，并在状态块标明各项策略', () => {
    const config = {
      workflow: {
        features: { sdd: 'off', tdd: 'ask', review_loop: 'on', browser_verify: 'off' },
      },
    };
    const skills = buildOceanusSkills(config);
    const intake = skills.find((skill) => skill.name === 'oceanus-intake')!;
    const step9 = intake.content.match(/^9\. \*\*执行配置批问[^\n]*/m)?.[0] ?? '';
    expect(step9).toContain('TDD（测试先行）');
    expect(step9).not.toContain('SDD');
    expect(step9).not.toContain('browser_verify');
    expect(step9).toContain('已固定的启用项直接生效：Review 循环执行（review_loop）');
    expect(intake.content).toContain('SDD（文档驱动落盘）：关闭');
    expect(intake.content).toContain('TDD（测试先行）：每次询问');
    expect(intake.content).toContain('Review 循环执行（review_loop）：强制开启');
    expect(intake.content).toContain('browser_verify（仅前端任务）：关闭');
  });

  test('强制开启状态对所有阶段和 Sisyphus 可见，关闭时不误报为开启', () => {
    const config = {
      workflow: {
        features: { sdd: 'on', tdd: 'off', review_loop: 'off', browser_verify: 'on' },
        stages: ['intake', 'discuss', 'plan', 'execute', 'review', 'finish'],
      },
    };
    const workflow = normalizeWorkflow(config.workflow);
    expect(workflow.customized).toBe(true);
    const agents = createAgents(config);
    const sisyphus = agents.find((agent) => agent.name === 'sisyphus')!;
    expect(sisyphus.system).toContain('SDD（文档驱动落盘）：强制开启');
    expect(sisyphus.system).toContain('TDD（测试先行）：关闭');
    expect(sisyphus.system).toContain('browser_verify（仅前端任务）：强制开启');
    const skills = buildOceanusSkills(config);
    for (const name of ['oceanus-intake', 'oceanus-plan', 'oceanus-execute']) {
      const skill = skills.find((item) => item.name === name)!;
      expect(skill.content).toContain('SDD（文档驱动落盘）：强制开启');
      expect(skill.content).toContain('TDD（测试先行）：关闭');
      expect(skill.content).toContain('当前阶段：');
    }
  });

  test('未启用 Intake 时 ask 特性降级为关闭并在状态块说明原因', () => {
    const config = {
      workflow: { stages: ['discuss', 'plan', 'execute', 'finish'] },
    };
    const workflow = normalizeWorkflow(config.workflow);
    expect(workflow.effectiveFeatures.sdd).toBe('off');
    expect(workflow.effectiveFeatures.tdd).toBe('off');
    expect(workflow.effectiveFeatures.review_loop).toBe('off');
    const sisyphus = createAgents(config).find((agent) => agent.name === 'sisyphus')!;
    expect(sisyphus.system).toContain('因当前阶段列表未包含 Intake 阶段');
    expect(sisyphus.system).toContain('SDD（文档驱动落盘）：关闭');
  });

  test('移除 Review 阶段后不注册 review Skill，Execute 直接进入 Finish', () => {
    const config = {
      workflow: { stages: ['intake', 'discuss', 'plan', 'execute', 'finish'] },
    };
    const skills = buildOceanusSkills(config);
    expect(skills.find((skill) => skill.name === 'oceanus-review')).toBeUndefined();
    const execute = skills.find((skill) => skill.name === 'oceanus-execute')!;
    expect(execute.content).toContain('skill({ id: "oceanus-finish" })');
    expect(execute.content).not.toContain('返回执行阶段修复');
    const finish = skills.find((skill) => skill.name === 'oceanus-finish')!;
    expect(finish.content).toContain('未启用独立审查阶段');
    expect(finish.content).toContain('input: 上一阶段交接、验证证据与任务状态');
    const sisyphus = createAgents(config).find((agent) => agent.name === 'sisyphus')!;
    expect(sisyphus.system).toContain('当前流程未启用独立 Review 阶段');
    expect(sisyphus.system).not.toContain('Oracle 正式审查在 Review 阶段执行');
  });

  test('在 Discuss 与 Plan 之间插入自定义阶段', () => {
    const config = {
      workflow: {
        stages: [
          'intake',
          'discuss',
          { id: 'security-review', name: '安全评审', description: '评估威胁模型与权限边界。', instructions: '列出威胁、影响与缓解措施。', output: 'security_review_report' },
          'plan',
          'execute',
          'review',
          'finish',
        ],
      },
    };
    const skills = buildOceanusSkills(config);
    const names = skills.filter((skill) => skill.category === 'phase').map((skill) => skill.name);
    expect(names).toEqual([
      'oceanus-intake',
      'oceanus-discuss',
      'oceanus-stage-security-review',
      'oceanus-plan',
      'oceanus-execute',
      'oceanus-review',
      'oceanus-finish',
    ]);
    const custom = skills.find((skill) => skill.name === 'oceanus-stage-security-review')!;
    expect(custom.content).toContain('列出威胁、影响与缓解措施。');
    expect(custom.content).toContain('owner: Sisyphus');
    expect(custom.content).toContain('skill({ id: "oceanus-plan" })');
    const discuss = skills.find((skill) => skill.name === 'oceanus-discuss')!;
    expect(discuss.content).toContain('skill({ id: "oceanus-stage-security-review" })');
    const plan = skills.find((skill) => skill.name === 'oceanus-plan')!;
    expect(plan.content).not.toContain('## 阶段切换（仅限六阶段主流程）');
    const sisyphus = createAgents(config).find((agent) => agent.name === 'sisyphus')!;
    expect(sisyphus.system).toContain('安全评审');
    expect(sisyphus.system).toContain('oceanus-stage-security-review');
    expect(sisyphus.description).toContain('security-review');
  });

  test('允许移除首尾阶段并支持自定义阶段作为最后阶段', () => {
    const config = {
      workflow: {
        stages: [
          { id: 'triage', name: '分诊', instructions: '确认请求范围。' },
          'execute',
        ],
      },
    };
    const skills = buildOceanusSkills(config);
    const names = skills.filter((skill) => skill.category === 'phase').map((skill) => skill.name);
    expect(names).toEqual(['oceanus-stage-triage', 'oceanus-execute']);
    const triage = skills.find((skill) => skill.name === 'oceanus-stage-triage')!;
    expect(triage.content).toContain('skill({ id: "oceanus-execute" })');
    const execute = skills.find((skill) => skill.name === 'oceanus-execute')!;
    expect(execute.content).toContain('本阶段是当前工作流的最后阶段');
    const sisyphus = createAgents(config).find((agent) => agent.name === 'sisyphus')!;
    expect(sisyphus.system).toContain('分诊 → Execute');
    expect(sisyphus.system).toContain('当前流程没有 Finish 阶段');
  });
});
