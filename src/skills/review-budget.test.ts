import { describe, expect, test } from 'bun:test';
import { OCEANUS_REVIEW_SKILL } from './oceanus-review';

const { content, description } = OCEANUS_REVIEW_SKILL;

describe('Review 检索 budget/fail-open contract', () => {
  test('审查前重新索引所选工作区', () => {
    expect(content).toContain('触发一次重建或更新索引');
  });

  test('索引尝试与一次状态确认受预算约束', () => {
    expect(content).toMatch(/首次.*30 秒/);
    expect(content).toMatch(/最多确认一次.*60 秒|最多.*确认一次.*60 秒/);
    expect(content).toMatch(/总预算.*90 秒/);
    // 状态确认不能隐式触发刷新
    expect(content).toMatch(/不重复触发/);
  });

  test('预算耗尽 fail-open 并记录 stale', () => {
    expect(content).toMatch(/预算耗尽[\s\S]{0,100}retrieval: stale/);
    expect(content).toMatch(/grep\/read.*手工 diff[\s\S]{0,80}不得阻断|继续/);
  });

  test('Completion Audit 缺口退回 Execute 且按 evidence tier', () => {
    expect(content).toMatch(/evidence tier/i);
    expect(content).toMatch(/缺口.*退回当前流程中负责实现的先前阶段/i);
  });

  test('frontmatter 与 TypeScript description 各自唯一', () => {
    expect((content.match(/^description:/gm) ?? []).length).toBe(1);
    expect(description).toBeTruthy();
  });
});
