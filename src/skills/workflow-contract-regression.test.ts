import { describe, expect, test } from 'bun:test';
import { SISYPHUS_WORKFLOW_PROTOCOL } from '../agents/protocol';
import { CORE_RESULT_CONTRACT, ROLE_CONTRACT_PREAMBLE } from '../agents/result-contract';
import { OCEANUS_DISCUSS_SKILL } from './oceanus-discuss';
import { OCEANUS_EXECUTE_SKILL } from './oceanus-execute';
import { OCEANUS_FINISH_SKILL } from './oceanus-finish';
import { OCEANUS_PLAN_SKILL } from './oceanus-plan';
import { OCEANUS_REVIEW_SKILL } from './oceanus-review';

describe('阶段交接与输出契约回归', () => {
  test('硬阻塞不进入下一阶段，非实现任务有等价路径', () => {
    expect(SISYPHUS_WORKFLOW_PROTOCOL).toContain('hard_blockers');
    expect(SISYPHUS_WORKFLOW_PROTOCOL).toContain('停留在 Intake');
    for (const skill of [OCEANUS_PLAN_SKILL, OCEANUS_EXECUTE_SKILL, OCEANUS_REVIEW_SKILL]) {
      expect(skill.content).toContain('非实现类任务');
    }
  });

  test('依赖须成功，计划绑定与脏工作区证据可核验', () => {
    expect(OCEANUS_EXECUTE_SKILL.content).toContain('依赖必须为 `completed` 且验证通过');
    expect(OCEANUS_EXECUTE_SKILL.content).toContain('内容哈希或可复现快照标识');
    expect(OCEANUS_PLAN_SKILL.content).toContain('**目标与背景**');
    expect(OCEANUS_PLAN_SKILL.content).toContain('结构化会话记录引用');
    expect(OCEANUS_REVIEW_SKILL.content).toContain('未跟踪文件的内容哈希');
  });

  test('证据组合不强制关闭 TDD 的任务提供 RED', () => {
    const text = OCEANUS_EXECUTE_SKILL.content;
    expect(text).toContain('light + TDD on');
    expect(text).toContain('light + TDD off');
    expect(text).not.toContain('每项变更都记录 RED→GREEN');
    expect(text).not.toContain('否则不得跳过 RED→GREEN');
    expect(text).toContain('仅 strict 档要求真实表面证据');
    expect(text).toContain('新增能力记录不存在既有行为的依据');
    expect(text).toContain('无可测试入口时记录原因');
    expect(OCEANUS_PLAN_SKILL.content).toContain('新增能力记录无既有行为的依据');
  });

  test('非实现类任务按来源证据贯通执行与完成审查', () => {
    expect(OCEANUS_EXECUTE_SKILL.content).toContain('非实现类任务不使用代码证据等级、不记录代码 diff 行数');
    expect(OCEANUS_EXECUTE_SKILL.content).toContain('来源或验收证据缺失时保持未完成');
    expect(OCEANUS_REVIEW_SKILL.content).toContain('完成矩阵逐项核对来源、交付内容和核验步骤');
    expect(OCEANUS_REVIEW_SKILL.content).toContain('Finish 消费该适用范围内的矩阵与新鲜证据');
  });

  test('输出标签使用中文但保留状态与机器协议', () => {
    expect(CORE_RESULT_CONTRACT).toContain('字段标签和说明使用中文');
    expect(CORE_RESULT_CONTRACT).toContain('机器协议键');
    expect(CORE_RESULT_CONTRACT).toContain('PASS/WARN/FAIL');
    expect(CORE_RESULT_CONTRACT).not.toContain('角色契约要求');
    expect(ROLE_CONTRACT_PREAMBLE).toContain('角色专属要求见下方');
    expect(OCEANUS_FINISH_SKILL.content).toContain('不代表宿主实际调用该函数');
    expect(OCEANUS_DISCUSS_SKILL.content).toContain(OCEANUS_DISCUSS_SKILL.description);
  });
});
