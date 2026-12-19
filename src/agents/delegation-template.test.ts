import { describe, expect, test } from 'bun:test';
import { buildOceanusPrompt } from './oceanus';
import { createFixerAgent } from './fixer';

describe('主 agent 委派模板分级与字段统一', () => {
  const prompt = buildOceanusPrompt();

  test('三级模板与 L1-L4/L5 归类边界明确', () => {
    expect(prompt).toContain('#### 1. 轻量只读委派');
    expect(prompt).toContain('#### 2. 标准只读调研');
    expect(prompt).toContain('#### 3. 写入、并行、正式审查与 L5 视觉验收任务');
    expect(prompt).toContain('L1-L4 图片分析');
    expect(prompt).toContain('L1-L4 仅观察/提取，不构成验收');
    expect(prompt).toContain('L5 视觉验收必须按本档完整字段');
    expect(prompt).toContain('写入、并行、正式审查与 L5 视觉验收任务必须按完整模板输出');
  });

  test('标准只读调研按来源类型给证据要求，示例与字段一致', () => {
    expect(prompt).toContain('本地代码侦察写文件路径:行号与代码当前状态，外部资料写来源 URL、版本/日期、官方或社区属性');
    expect(prompt).toContain('含本地证据路径与条数上限，不要求外部来源属性');
    expect(prompt).toContain('含版本范围、来源 URL 与官方/社区属性、负向发现范围');
    expect(prompt).not.toContain('“证据要求”');
    expect(prompt).not.toContain('“返回”');
  });

  test('完整模板保留 13 个标题且每个标题只出现一次', () => {
    const start = prompt.indexOf('#### 3. 写入、并行、正式审查与 L5 视觉验收任务');
    const end = prompt.indexOf('prompt 字符串必须实际包含换行', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const fullTemplate = prompt.slice(start, end);
    const fields = [
      '目标', '背景', '用户意图', '范围', '非目标', '预期收益', '文件与所有权',
      '依赖与批次', '禁止事项', '验收标准', '验证命令', '风险与回退', '预期输出',
    ];
    for (const field of fields) {
      const found = fullTemplate.match(new RegExp(`^### ${field}$`, 'gm')) ?? [];
      expect(found.length, field).toBe(1);
    }
  });

  test('fixer 提示词使用 canonical 委派字段，不再保留旧口径', () => {
    const system = createFixerAgent().system!;
    for (const field of [
      '目标', '背景', '用户意图', '范围', '非目标', '预期收益', '文件与所有权',
      '依赖与批次', '禁止事项', '验收标准', '验证命令', '风险与回退', '预期输出',
    ]) {
      expect(system).toContain(field);
    }
    expect(system).not.toContain('文件归属');
    expect(system).not.toContain('已确认决策/');
    expect(system).not.toContain('测试命令/');
  });
});
