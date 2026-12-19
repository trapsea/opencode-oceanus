import { describe, expect, test } from 'bun:test';
import { createOracleAgent } from './oracle';
import { CODE_LOOKUP_NOTE } from '../config/tool-matrix';
import { REVIEW_SCENES } from '../review/scenes';

describe('oracle 基础定义', () => {
  test('工厂返回 name/mode/temperature 不变', () => {
    const definition = createOracleAgent();
    expect(definition.name).toBe('oracle');
    expect(definition.mode).toBe('subagent');
    expect(definition.requestBody?.temperature).toBe(0.1);
  });

  test('description 涵盖 consult/analysis 顾问场景', () => {
    const description = createOracleAgent().description;
    expect(description).toContain('consult');
    expect(description).toContain('analysis');
    expect(description).toContain('顾问');
    expect(description).toMatch(/正式 Review 审查者/);
  });

  test('model 传入时原样写入定义', () => {
    const model = { id: 'claude-sonnet-4', providerID: 'anthropic' };
    const definition = createOracleAgent(model);
    expect(definition.model).toBe(model);
  });
});

describe('oracle 场景路由段', () => {
  test('system 包含场景路由关键锚点', () => {
    const system = createOracleAgent().system!;
    expect(system).toContain('## Oracle 场景：');
    expect(system).not.toContain('<oracle_scene');
    expect(system).not.toContain('[OKAY]');
    expect(system).not.toContain('[REJECT]');
    expect(system).not.toContain('Blocking Issues');
    expect(system).toContain('analysis');
    expect(system).toContain('consult');
  });

  test('场景指令底线语义：内置标准指令不可省略或削弱，只读永不失效', () => {
    const system = createOracleAgent().system!;
    expect(system).toMatch(/可选顾问/);
    expect(system).toMatch(/只读约束永不失效/);
  });

  test('analysis 场景：结构化对比且不输出门禁格式、不替代用户决策', () => {
    const system = createOracleAgent().system!;
    expect(system).toMatch(/方案对比/);
    expect(system).toContain('不输出 OKAY/REJECT 等放行结论');
    expect(system).toMatch(/不替代用户决策/);
  });

  test('analysis 计划审查要求结构化 findings 且保持 advisory', () => {
    const system = createOracleAgent().system!;
    expect(system).toContain('goal-backward');
    expect(system).toContain('edge_coverage');
    expect(system).toContain('所需属性');
    expect(system).toContain('不输出 OKAY/REJECT 等放行结论');
  });

  test('consult 场景为可选顾问且声明信息缺口', () => {
    const system = createOracleAgent().system!;
    expect(system).toMatch(/默认 consult/);
    expect(system).toContain('信息缺口');
  });

  test('正式 Review 风险分级路由：docs-only→diff-review(light)、低风险→review(audit)、高风险→review(full)', () => {
    const system = createOracleAgent().system!;
    expect(system).toContain('按分级路由使用场景');
    expect(system).toContain('review_intensity: light');
    expect(system).toContain('review_intensity: audit');
    expect(system).toContain('review_intensity: full');
    expect(system).toContain('不得零审查放行');
  });

  test('Brief 路径化约束：内联上限与读取优先级', () => {
    const system = createOracleAgent().system!;
    expect(system).toContain('内联每字段不超过 3 行');
    expect(system).toContain('读取优先级');
    expect(system).toContain('audit 档只需按审查包与 diff 抽核证据和风险点');
  });
});

describe('oracle 内嵌场景标准指令（0.46.1 修复：注册表 checks 不再是死代码）', () => {
  test('内嵌 analysis 完整检查清单与必附上下文', () => {
    const system = createOracleAgent().system!;
    expect(system).toContain('## Oracle 场景：analysis');
    expect(system).toContain('**所需上下文**');
    expect(system).toContain('信息缺口');
    expect(system).toContain('spec / intake 报告路径');
    expect(system).toContain('会话内已回收的 research_brief / findings');
  });

  test('内嵌 solution-analysis 指令', () => {
    const system = createOracleAgent().system!;
    expect(system).toContain('## Oracle 场景：analysis');
    expect(system).toContain('BACKGROUND_RESEARCH');
    expect(system).toContain('SOLUTION_ANALYSIS');
    expect(system).toContain('## Oracle 场景：review');
    expect(system).toContain('性能与资源');
    expect(system).toContain('安全');
    expect(system).toContain('边界与异常');
  });

  test('visual-acceptance（observer 场景）不内嵌于 oracle', () => {
    const system = createOracleAgent().system!;
    expect(system).not.toContain('## Oracle 场景：visual-acceptance');
  });

  test('内嵌内容与场景注册表单一来源一致', () => {
    const system = createOracleAgent().system!;
    expect(system).toContain(REVIEW_SCENES['solution-analysis']!.checks);
  });
});

describe('oracle 原人设与注入保持', () => {
  test('system 保留原顾问人设与 READ-ONLY 语义', () => {
    const system = createOracleAgent().system!;
    expect(system).toContain('战略技术顾问');
    expect(system).toContain('高难度调试');
    expect(system).toMatch(/READ-ONLY/);
    expect(system).toContain('相关时指出具体文件/行号');
  });

  test('注入通用检索规则', () => {
    const system = createOracleAgent().system!;
    expect(system).toContain(CODE_LOOKUP_NOTE);
  });
});

describe('oracle 提示词覆盖逻辑', () => {
  test('customPrompt 保留 Markdown 返回契约', () => {
    const definition = createOracleAgent(undefined, '自定义整体提示词');
    expect(definition.system).toContain('自定义整体提示词');
    expect(definition.system).toContain('# 结果');
    expect(definition.system).not.toContain('战略技术顾问');
  });

  test('customAppendPrompt 追加到默认提示词之后', () => {
    const definition = createOracleAgent(undefined, undefined, '追加段落');
    expect(definition.system).toContain('战略技术顾问');
    expect(definition.system).toContain('追加段落\n\n\n## 返回格式（强制）');
  });

  test('SDD 关闭允许结构化摘要，但关键依据仍须独立核验', () => {
    const system = createOracleAgent().system!;
    expect(system).toContain('SDD 关闭时允许委派方提供结构化需求');
    expect(system).toContain('对实际文件和 diff 独立核验');
    expect(system).toContain('无法核验的关键依据按信息缺口处理');
    expect(system).toContain('不适用或未启用的产物不得仅因不存在而判为缺口');
  });

  test('背景研究不被强制要求对比方案或推荐', () => {
    const system = createOracleAgent().system!;
    expect(system).toContain('BACKGROUND_RESEARCH 不做方案对比、不提供推荐');
    expect(system).toContain('方案对比与推荐标记不适用');
  });

  test('正式与轻量审查均阻止关键不确定项放行', () => {
    const system = createOracleAgent().system!;
    expect(system).toContain('存在 BLOCKER 或关键 UNCERTAIN 时为 FAIL');
    expect(system).toContain('FAIL=存在 BLOCKER 或 UNCERTAIN');
    expect(system).toContain('仅不影响验收的补充证据缺口为 WARNING');
    expect(system).toContain('UNCERTAIN 是核验状态而非严重程度');
  });

  test('customPrompt 与 customAppendPrompt 同时提供时 customPrompt 优先', () => {
    const definition = createOracleAgent(undefined, '整体替换', '被忽略的追加');
    expect(definition.system).toContain('整体替换');
    expect(definition.system).not.toContain('被忽略的追加');
  });
});
