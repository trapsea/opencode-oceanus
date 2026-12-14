import { describe, expect, test } from 'bun:test';
import { OCEANUS_SKILLS } from './index';
import { OCEANUS_FINISH_SKILL, decideFinish, type FinishInput } from './oceanus-finish';
import { createSisyphusAgent } from '../agents/sisyphus';
import { createOracleAgent } from '../agents/oracle';
import { REVIEW_SCENES } from '../review/scenes';

const skill = (name: string) => OCEANUS_SKILLS.find((item) => item.name === name)!;

describe('Sisyphus 工作流澄清契约', () => {
  test('Skill 注册对象包含分类，阶段与支持型 Skill 可区分', () => {
    for (const item of OCEANUS_SKILLS) expect(item.category).toBeDefined();
    expect(skill('oceanus-intake').category).toBe('phase');
    expect(skill('oceanus-debugging').category).toBe('support');
  });

  test('调度协议由 Agent 常驻 prompt 提供，不注册调度 Skill', () => {
    expect(skill('oceanus-orchestration')).toBeUndefined();
  });

  test('TypeScript description 与 frontmatter 保持同步', () => {
    for (const item of OCEANUS_SKILLS) {
      expect(item.content.match(/^description:\s*(.+)$/m)?.[1]).toBe(item.description);
    }
  });

  test('六阶段总契约已内置到 Sisyphus，不注册 workflow Skill', () => {
    const prompt = createSisyphusAgent().system!;
    expect(skill('oceanus-workflow')).toBeUndefined();
    expect(prompt).toContain('phase_handoff');
    expect(prompt).toContain('current_phase');
    expect(prompt).toContain('next_action');
  });

  test('阶段交接保留语义且正常切换不强制打印报告', () => {
    const prompt = createSisyphusAgent().system!;
    for (const field of [
      'status', 'current_phase', 'input_sources', 'completed', 'open_questions',
      'next_action', 'risks', 'evidence', 'updated',
    ]) {
      expect(prompt).toContain(`\`${field}\``);
    }
    expect(prompt).toContain('不向用户打印内部完整报告或固定 Markdown 交接外壳');
    expect(prompt).toContain('**需求确认**（Intake）');
    expect(prompt).toContain('**方案确认**（Discuss）');
    expect(prompt).toContain('**计划概览**（Plan）');
    expect(prompt).toContain('**变更摘要**（Execute）');
    expect(prompt).toContain('**审查摘要**（Review）');
    expect(prompt).toContain('**交付摘要**（Finish）');
    expect(prompt).toContain('修改的文件与内容、前后变化');
    expect(prompt).toContain('关键发现、验证证据摘要');
    expect(prompt).toContain('摘要后紧接着在同一轮调用下一阶段的 skill 工具');
    expect(prompt).not.toContain('每次切换只发一行中文进度');
    expect(prompt).toContain('SDD 关闭时不为交接额外创建文件');
    expect(prompt).toContain('会话内记录不保证隐藏或跨会话持久化');
    expect(prompt).toContain('无法恢复时如实说明，不得伪造状态');
    expect(prompt).not.toContain('每次阶段切换必须以统一 Markdown 结果外壳输出');
    expect(prompt).toContain('不并行预加载');
  });

  test('首次审查新建 Oracle，同任务复审复用该任务会话', () => {
    const review = skill('oceanus-review').content;
    const system = createSisyphusAgent().system!;
    const oracle = createOracleAgent().system!;
    expect(review).toContain('记录首次正式 Review 返回的 Oracle sessionID');
    expect(review).toContain('同一任务因 BLOCKER 修复进入复审时');
    expect(review).toContain('subagent({ agent: "oracle", sessionID, ... })');
    expect(review).toContain('不得沿用旧 verdict');
    expect(review).toContain('跨任务、需求或范围变化、会话失效');
    expect(system).toContain('同一任务因 BLOCKER 修复进入复审时复用该任务');
    expect(oracle).toContain('同一任务因 BLOCKER 修复进入复审时由主流程传入该任务 sessionID');
  });

  test('逐个解析阶段末尾的实际调用目标，覆盖正常推进、复审和修复直通', () => {
    const names = ['intake', 'discuss', 'plan', 'execute', 'review', 'finish'];
    const transition = (name: string) =>
      skill(`oceanus-${name}`).content.split('## 阶段切换（仅限六阶段主流程）')[1] ?? '';
    for (const [index, name] of names.slice(0, -1).entries()) {
      const text = transition(name);
      expect(text).toContain('一行中文进度');
      expect(text.match(/同一轮[\s\S]*?skill\(\{ id: "([^"]+)" \}\)/)?.[1]).toBe(`oceanus-${names[index + 1]}`);
    }
    for (const [name, summary] of [
      ['intake', '需求确认'], ['discuss', '方案确认'], ['plan', '计划概览'],
    ] as const) {
      expect(transition(name)).toContain(summary);
      expect(transition(name)).toContain('无内容的项写“无”');
    }
    expect(transition('execute')).toContain('变更摘要');
    expect(transition('execute')).toContain('前后变化');
    expect(transition('execute')).not.toContain('不额外输出阶段摘要');
    expect(transition('review')).toContain('审查摘要');
    expect(transition('review')).toContain('关键发现');
    expect(transition('review')).not.toContain('不额外输出阶段摘要');
    expect(transition('intake')).toContain('硬阻塞为空');
    expect(transition('discuss')).toContain('方案已明确批准');
    expect(transition('execute')).toMatch(/复审循环关闭.*矩阵全绿.*oceanus-finish/);
    expect(transition('review')).toMatch(/UNCERTAIN.*暂停.*BLOCKER.*oceanus-execute/);
    expect(skill('oceanus-finish').content).not.toContain('skill({');
    expect(skill('oceanus-finish').content).toContain('输出简洁交付摘要');
  });

  test('已批准方案自动推进，真实决策与不可逆操作仍受保护', () => {
    const prompt = createSisyphusAgent().system!;
    const discuss = skill('oceanus-discuss').content;
    const plan = skill('oceanus-plan').content;
    const intake = skill('oceanus-intake').content;
    expect(prompt).toContain('不再询问是否进入下一阶段或开始执行');
    expect(discuss).toContain('已由用户明确批准的完整方案');
    expect(discuss).toContain('不得重复询问同一方向或总批准');
    expect(discuss).toContain('方案尚未获得明确批准时');
    expect(discuss).toContain('不得进入 Plan 或实现');
    expect(discuss).toContain('已有充分证据或不影响授权边界的项直接记录，不重复追问');
    expect(discuss).toContain('仅对无法自行解决且会改变范围、验收、方向或授权边界的新假设');
    expect(discuss).toContain('不得把笼统方案批准视为对未知不可逆操作的授权');
    expect(plan).toContain('计划自查完成即可自动进入 execute');
    expect(plan).toContain('未获授权的不可逆操作');
    expect(plan).toContain('已有明确有效授权则记录复用，否则操作前请求确认');
    expect(plan).toContain('humanReview: conditional');
    expect(intake).toContain('无需为交接向用户重复打印完整报告');
  });

  test('Sisyphus 阶段完成后自主续航，暂停必须以带推荐和自定义入口的问题建立边界', () => {
    const prompt = createSisyphusAgent().system!;
    const intake = skill('oceanus-intake').content;
    expect(prompt).toContain('自主续航与暂停边界');
    expect(prompt).toContain('completed` 不是等待下一条用户消息的信号');
    expect(prompt).toContain('不得仅汇报交接结果后无故停止');
    expect(prompt).toContain('从第一个未终态动作继续');
    expect(prompt).toContain('仅当缺少会改变范围、验收、方案方向或不可逆操作的用户决策');
    expect(prompt).toContain('必须调用 `question` 工具建立阻塞边界');
    expect(prompt).toContain('明确标注推荐项及理由');
    expect(prompt).toContain('“其他/自定义”入口');
    expect(prompt).toContain('不得长期保持无解释的 `pending`');
    expect(intake).toContain('必须以 `question` 交还用户');
    expect(intake).toContain('推荐项及“其他/自定义”入口');
  });

  test('Review BLOCKER 处置由 review_loop 双模式控制', () => {
    const review = skill('oceanus-review').content;
    const execute = skill('oceanus-execute').content;
    const system = createSisyphusAgent().system!;
    // 总契约声明双模式开关与默认快速路径
    expect(system).toContain('BLOCKER 处置由执行配置 review_loop 控制');
    expect(system).toContain('不重新 Review');
    // Review：完整清单 + 循环/直通双分支
    expect(review).toContain('BLOCKER 处置（执行配置 review_loop 控制）');
    expect(review).toContain('不得等待用户再次提示');
    expect(review).toContain('全部 blocker 任务');
    expect(review).toContain('修复后直接 Finish');
    expect(review).toContain('review_loop: off');
    // Execute：双去向
    expect(execute).toContain('自动重新进入 Review');
    expect(execute).toContain('BLOCKER 清单');
    expect(execute).toContain('不重新 Review');
    // 循环上限、UNCERTAIN 全模式阻塞与 off 路径 accepted 显式映射
    expect(review).toContain('最多自动运行三轮');
    expect(system).toContain('任何模式下都阻塞');
    expect(review).toContain('记为 accepted');
  });

  test('Oracle 与 Review 对关键缺口分级及背景研究边界一致', () => {
    const review = skill('oceanus-review').content;
    const formal = REVIEW_SCENES['review']!.checks;
    const light = REVIEW_SCENES['diff-review']!.checks;
    const analysis = REVIEW_SCENES['solution-analysis']!;
    expect(review).toContain('已证实准则未达成');
    expect(review).toContain('无法用证据确认又无法证伪的准则 → UNCERTAIN');
    expect(review).toContain('不影响验收的补充证据缺口');
    expect(formal).toContain('已证实未达成的准则列为 BLOCKER');
    expect(formal).toContain('无法确认也无法证伪的关键准则列为 UNCERTAIN');
    expect(light).toContain('仅不影响验收的补充证据缺口为 WARNING');
    expect(review).toContain('BLOCKER 回退 Execute，UNCERTAIN 阻塞并请求用户决策，WARNING 记录后可继续');
    expect(analysis.requiredContext.join('\n')).toContain('BACKGROUND_RESEARCH 不要求候选方案');
    expect(analysis.checks).toContain('BACKGROUND_RESEARCH 只允许针对信息缺口给出事实性补查建议');
  });

  test('Review 分级路由契约：双信号路由 + Brief 路径化 + 底线不变量', () => {
    const review = skill('oceanus-review').content;
    const oracleSystem = createOracleAgent().system!;
    const formalChecks = REVIEW_SCENES['review']!.checks;
    const lightChecks = REVIEW_SCENES['diff-review']!.checks;
    // 双信号路由：docs-only → light；trivial → scoped；standard/architecture → full
    expect(review).toContain('分级路由正式委派给 @oracle');
    expect(review).toContain('docs-only diff');
    expect(review).toContain('intake complexity=trivial');
    expect(review).toContain('review_intensity: light');
    expect(review).toContain('review_intensity: scoped');
    expect(review).toContain('review_intensity: full');
    // 判据缺失回落 full（fail-safe）
    expect(review).toContain('判据缺失/不可判定');
    // 底线不变量：graded + fresh-session + 无零审查放行
    expect(review).toContain('不存在零审查放行路径');
    // 场景注册表与 oracle prompt 同步分级语义
    expect(formalChecks).toContain('scoped（intake complexity=trivial 时）');
    expect(lightChecks).toContain('review_intensity: light');
    expect(oracleSystem).toContain('按分级路由使用场景');
    // Brief 路径化三要素
    expect(review).toContain('路径引用与不超过 3 行的短摘要');
    expect(oracleSystem).toContain('内联每字段不超过 3 行');
    // 全量口径不被削弱（full 路径仍禁止跳过维度）
    expect(formalChecks).toContain('不得因某维度未在需求中明确提及而跳过');
  });

  test('CBM 区分 Intake 首次初始化与 Review 刷新', () => {
    expect(createSisyphusAgent().system).toContain('首次初始化');
    expect(createSisyphusAgent().system).toContain('代码调研开始前');
    expect(createSisyphusAgent().system).toContain('刷新');
    expect(skill('oceanus-review').content).toContain('刷新');
  });

  test('Intake CBM 初始化先于代码调研：步骤 1 预判触发 + 步骤 7 分类修正', () => {
    const intake = skill('oceanus-intake').content;
    expect(intake).toContain('CBM 预判初始化');
    expect(intake).toContain('先于任何代码调研');
    expect(intake).toContain('触发后不等待完成');
    expect(intake).toContain('补触发首次');
    expect(intake).toContain('不回滚，如实记录偏差');
    // 非代码任务不因普通文本工作触发索引的规则保留
    expect(intake).toContain('非代码任务不索引');
    // 步骤 10 核对语义与 cbm 字段触发时机枚举
    expect(intake).toContain('核对 CBM 初始化与记录');
    expect(intake).toContain('未触发及原因');
    // 技术环境调研步骤存在且产出 tech_context 字段
    expect(intake).toContain('技术环境调研');
    expect(intake).toContain('tech_context');
    // 步骤编号从 1 开始连续递增（1-12），无步骤 0 残留
    const stepNumbers = [...intake.matchAll(/^\d+\.\s/gm)].map((m) =>
      Number(m[0].replace(/[.\s]/g, '')),
    );
    expect(stepNumbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(intake).not.toContain('步骤 0');
  });

  test('Finish 不要求人工批准且不写入经验文件', () => {
    const complete: FinishInput = {
      review: 'accepted', completion: 'green', ledger: 'complete', evidence: 'fresh',
    };
    expect(decideFinish(complete)).toEqual({ complete: true, gaps: [] });
    expect(OCEANUS_FINISH_SKILL.content).not.toContain('human（APPROVED）');
    expect(OCEANUS_FINISH_SKILL.content).not.toContain('learnings/');
  });

  test('discuss 主流程要求 Intake，允许只读调研但禁止写入 worker', () => {
    const content = skill('oceanus-discuss').content;
    expect(content).toContain('主流程必须有 `intake_report`');
    expect(content).toContain('只读调研');
    expect(content).toContain('写入 worker');
    expect(content).toContain('多选');
  });
});
