import { describe, expect, test } from 'bun:test';
import { OCEANUS_DISCUSS_SKILL } from './oceanus-discuss';
import { OCEANUS_INTAKE_SKILL } from './oceanus-intake';
import { OCEANUS_PLAN_SKILL } from './oceanus-plan';
import { OCEANUS_DEBUGGING_SKILL } from './oceanus-debugging';
import { AGENT_BROWSER_SKILL } from './agent-browser';
import { BROWSER_SKILL } from './browser';
import { OCEANUS_EXECUTE_SKILL } from './oceanus-execute';
import { OCEANUS_REVIEW_SKILL } from './oceanus-review';
import { OCEANUS_FINISH_SKILL } from './oceanus-finish';
import { CLIPBOARD_IMAGE_OBSERVER_SKILL } from './clipboard-image-observer';
import { buildOceanusPrompt } from '../agents/oceanus';

const content = OCEANUS_PLAN_SKILL.content;
const intakeContent = OCEANUS_INTAKE_SKILL.content;
const discussContent = OCEANUS_DISCUSS_SKILL.content;
const debuggingContent = OCEANUS_DEBUGGING_SKILL.content;
const executeContent = OCEANUS_EXECUTE_SKILL.content;
const reviewContent = OCEANUS_REVIEW_SKILL.content;

describe('Plan impact_estimate 与 advisory 契约', () => {
  test('调试 Skill 强制根因调查、单一假设与三轮升级', () => {
    expect(debuggingContent).toContain('没有完成根因调查，不得提出修复');
    expect(debuggingContent).toContain('根因调查');
    expect(debuggingContent).toContain('模式分析');
    expect(debuggingContent).toContain('单一假设验证');
    expect(debuggingContent).toContain('修复与防御');
    expect(debuggingContent).toContain('第 3 轮仍失败');
  });

  test('Execute 覆盖 TDD 双路径与反馈核验', () => {
    expect(executeContent).toMatch(/TDD 开启[\s\S]*RED[\s\S]*GREEN[\s\S]*REFACTOR/);
    expect(executeContent).toContain('TDD 关闭');
    expect(executeContent).toContain('characterization test');
    expect(executeContent).toContain('oceanus-debugging');
    expect(executeContent).toContain('不得因为反馈来自专家就直接照单全收');
  });

  test('Execute 要求修改后按项目约定格式化并核验换行', () => {
    expect(executeContent).toContain('## 源代码格式化');
    expect(executeContent).toContain('识别项目约定的 formatter 和格式化命令');
    expect(executeContent).toContain('不得为了减少输出把多条语句、多个 import 或整个方法压缩到同一行');
    expect(executeContent).toContain('不得假称已完成格式化');
  });

  test('Review 覆盖完成声明验证门和反馈技术核验', () => {
    expect(reviewContent).toMatch(/IDENTIFY[\s\S]*RUN[\s\S]*READ[\s\S]*VERIFY[\s\S]*CLAIM/);
    expect(reviewContent).toContain('测试通过不等于构建通过');
    expect(reviewContent).toContain('验证技术事实');
    expect(reviewContent).toContain('worker 报告成功 ≠ 文件范围正确');
  });

  test('SDD Review 报告使用带日期、需求名和版本的文件名', () => {
    expect(reviewContent).toContain('.oceanus/review/<YYYY-MM-DD>-<需求名>-review-v1.md');
    expect(reviewContent).not.toContain('.oceanus/review/Review v1.md');
    expect(OCEANUS_FINISH_SKILL.content).toContain(
      '.oceanus/review/<YYYY-MM-DD>-<需求名>-review-v1.md',
    );
    expect(OCEANUS_FINISH_SKILL.content).not.toContain('.oceanus/review/Review v1.md');
    expect(OCEANUS_FINISH_SKILL.content).toContain('不得使用固定的 `Review v1.md` 文件名');
  });

  test('Review 独立核验代码格式并要求格式证据', () => {
    expect(reviewContent).toContain('代码格式审查');
    expect(reviewContent).toContain('formatter 或 `format:check` 命令');
    expect(reviewContent).toContain('完整输出与退出码');
    expect(reviewContent).toContain('无可用 formatter');
    expect(reviewContent).toContain('作为 **BLOCKER** 列入回退清单');
    expect(reviewContent).toContain('代码格式审查、以及测试、构建、`real-surface` 证据');
  });

  test('Review 持对抗性立场：假设未达成、go-soft 清单与发现分级', () => {
    expect(reviewContent).toContain('假设目标未达成，直到代码证据证明相反');
    expect(reviewContent).toContain('占位实现满足存在性但不满足行为');
    expect(reviewContent).toContain('审查者变软的失效模式');
    expect(reviewContent).toContain('**BLOCKER**');
    expect(reviewContent).toContain('**WARNING**');
    expect(reviewContent).toContain('**INFO**');
    expect(reviewContent).toMatch(/UNCERTAIN[\s\S]{0,60}请求用户决策/);
    expect(reviewContent).toContain('锁定决策（`D-ID` 覆盖核验');
  });

  test('决策 ID 追溯链：discuss 三分类登记，plan 任务标注与四源审计', () => {
    expect(discussContent).toContain('决策 ID 化');
    expect(discussContent).toContain('锁定决策');
    expect(discussContent).toContain('自由裁量');
    expect(discussContent).toContain('### 排除项');
    expect(content).toContain('决策：<覆盖的锁定决策编号列表');
    expect(content).toContain('四源覆盖审计');
    expect(content).toContain('无 D-ID 可追溯');
  });

  test('澄清协议：灰区识别、提问节奏与范围守卫', () => {
    expect(discussContent).toContain('灰区识别与结构化澄清');
    expect(discussContent).toContain('领域边界陈述');
    expect(discussContent).toContain('已决查重');
    expect(discussContent).toContain('代码上下文标注');
    expect(discussContent).toContain('范围蔓延守卫');
    expect(discussContent).toContain('canonical refs');
    expect(discussContent).toContain('问前研究');
    expect(discussContent).toContain('权衡伙伴');
    expect(discussContent).toContain('可逆性评级');
    expect(discussContent).toContain('one-way');
  });

  test('discuss 优先处理复杂灰区，并要求其他灰区先做方案对比', () => {
    expect(discussContent).toMatch(/优先级排序[\s\S]*高优先级或复杂灰区/);
    expect(discussContent).toMatch(/默认灰区先讨论[\s\S]*至少 2 个真实可行方案/);
    expect(discussContent).toMatch(/选择其他灰区[\s\S]*多选/);
    expect(discussContent).toMatch(/逐区讨论[\s\S]*歧义、2–3 个具体方案及对比/);
  });

  test('计划协议：范围缩减禁令、Tracer-First、verify 接地与 truths', () => {
    expect(content).toContain('范围缩减禁令');
    expect(content).toContain('上下文成本');
    expect(content).toContain('绝不静默带缺口定稿');
    expect(content).toContain('Tracer-First 垂直切片');
    expect(content).toContain('架构缺口不允许');
    expect(content).toContain('验证命令接地规则');
    expect(content).toContain('grep 卫生');
    expect(content).toContain('注释文本纪律');
    expect(content).toContain('前置条件（可选');
    expect(content).toContain('## 可观察行为');
    expect(content).toContain('调研深度分级');
    expect(reviewContent).toContain('可观察行为（`truths` 逐条核验');
  });

  test('轻量适配：spot-check 兜底、检查点与 ledger 摘要', () => {
    expect(buildOceanusPrompt()).toContain('完成通知缺失时');
    expect(OCEANUS_EXECUTE_SKILL.content).toContain('检查点与恢复');
    expect(OCEANUS_EXECUTE_SKILL.content).toContain('stopped_at');
    expect(OCEANUS_EXECUTE_SKILL.content).toContain('state_head');
    expect(OCEANUS_FINISH_SKILL.content).not.toContain('经验沉淀');
    expect(OCEANUS_FINISH_SKILL.content).not.toContain('.oceanus/learnings/');
    expect(content).toContain('state_head');
  });

  test('Discuss 与 Plan 入口必须先回收后台调研', () => {
    for (const phaseContent of [discussContent, content]) {
      expect(phaseContent).toContain('阶段入口：回收后台调研');
      expect(phaseContent).toContain('session.wait({ sessionID })');
      expect(phaseContent).toContain('不得消费不完整调研');
      expect(phaseContent).toContain('not_applicable');
    }
  });

  test('Trivial 轻量路径支持显式质量升级', () => {
    expect(intakeContent).toContain('升级单项质量保障');
  });

  test('Intake 含技术环境调研步骤与 tech_context 报告字段', () => {
    expect(intakeContent).toContain('技术环境调研');
    expect(intakeContent).toContain('tech_context');
    expect(intakeContent).toContain('README.md');
    expect(intakeContent).toContain('pom.xml');
    expect(intakeContent).toContain('build.gradle');
    expect(intakeContent).toContain('open_questions，不伪造');
  });

  test('执行配置批问归属 Intake，discuss 只消费配置并执行方案批准', () => {
    expect(intakeContent).toContain('执行配置批问（一次单选预设');
    expect(intakeContent).toContain('execution_config');
    expect(intakeContent).not.toContain('Oracle 审查');
    expect(intakeContent).toContain('SDD');
    expect(intakeContent).toContain('TDD');
    expect(intakeContent).toContain('Review 循环执行');
    // browser_verify 第四项：仅前端任务（frontend_scope ≠ none）条件批问。
    expect(intakeContent).toContain('browser_verify');
    expect(intakeContent).toContain('frontend_scope');
    expect(intakeContent).toContain('not_asked: non-frontend');
    expect(intakeContent).toContain('not_available: disabled-by-config');
    expect(discussContent).toContain('主流程必须有 `intake_report`');
    expect(discussContent).toContain('方案总批准');
    expect(discussContent).not.toContain('执行配置批问');
  });

  test('批问默认全关，且非实现类任务跳过批问', () => {
    expect(intakeContent).toContain('默认推荐均关闭');
    expect(intakeContent).toContain('默认精简（推荐');
    expect(intakeContent).toContain('质量增强');
    expect(intakeContent).toContain('选“自定义”才展开逐项确认');
    expect(intakeContent).toContain('非实现类，**跳过批问**');
    expect(intakeContent).toContain('not_asked: non-implementation');
    expect(intakeContent).not.toContain('每阶段结束停顿汇报');
    // 配置项名称不再使用「Oracle 门禁审核」，也不残留已删除的「连续执行」。
    expect(intakeContent).not.toContain('Oracle 门禁审核');
    expect(intakeContent).not.toContain('连续执行');
  });

  test('三个 Skill 文本不再引用 metis/momus', () => {
    for (const text of [intakeContent, discussContent, content]) {
      expect(text).not.toContain('Metis');
      expect(text).not.toContain('Momus');
      expect(text).not.toContain('@metis');
      expect(text).not.toContain('@momus');
    }
  });

  test('Plan 说明使用中文自然语言', () => {
    expect(content).not.toMatch(/Plan changes after approval|re-run the @oracle/);
  });
  test('覆盖四种人工状态与 question 闭环', () => {
    expect(content).toContain('已批准');
    expect(content).toContain('自查完成');
  });

  test('固定记录 Gate Status 字段', () => {
    expect(content).toContain('计划状态');
    expect(content).toContain('Oracle advisory');
  });

  test('Sisyphus 先做 impact_estimate 且处理缺失覆盖不足', () => {
    expect(content).toContain('impact_estimate');
    expect(content).toContain('影响面必须先用 Intake 检索绑定与 code-intelligence 的索引工具实际查询');
    expect(content).toContain('计划自查');
  });

  test('Plan 变化按需求与验收变化重新规划', () => {
    expect(content).toMatch(/需求或验收标准变化/);
    expect(content).toMatch(/重新确认并修订 spec\/plan/);
  });

  test('Intake/Discuss 强制发现并询问用户歧义，不得自主决定', () => {
    expect(intakeContent).toContain('结构化歧义扫描（必须）');
    expect(intakeContent).toContain('ambiguities[]');
    expect(intakeContent).toContain('不得按推荐项、默认值或假设自行决定');
    expect(intakeContent).toContain('结构化假设（不得替代用户决策）');
    expect(intakeContent).toContain('必须立即转为 `question` 或 `hard_blockers`');
    expect(discussContent).toContain('生成灰区与歧义扫描');
    expect(discussContent).toContain('ambiguity_scan[]');
    expect(discussContent).toContain('resolved_by_fact');
    expect(discussContent).toContain('needs_user');
    expect(discussContent).toContain('不得对范围、验收、优先级、权限或不可逆操作提供模糊的“由你决定”');
    expect(discussContent).toContain('不得以 assumption 默认决定');
    expect(discussContent).toContain('不得默认按推荐方案推进');
  });

  test('Plan 全局约束从 spec 章节双向锚定', () => {
    expect(content).toContain('需求规格「全局约束」章节逐字复制');
    expect(content).toContain('无该章节时先回讨论阶段补齐');
  });

  test('需求澄清包含结构化上下文、歧义评分与硬阻塞', () => {
    expect(intakeContent).toContain('requirements_context');
    expect(intakeContent).toContain('需求清晰度门禁');
    expect(intakeContent).toContain('关键字段缺失');
    expect(intakeContent).toContain('assumptions[]');
    expect(intakeContent).toContain('consequence_if_wrong');
  });

  test('discuss 包含假设纠偏、边界探针与双向设计契约', () => {
    expect(discussContent).toContain('结构化假设与边界探针');
    expect(discussContent).toContain('specified');
    expect(discussContent).toContain('backstop');
    expect(discussContent).toContain('works_when');
    expect(discussContent).toContain('fails_when');
    expect(discussContent).toContain('## 禁止行为');
  });

  test('discuss 设计报告含需求三字段、全局约束与 pass/fail 验收', () => {
    expect(discussContent).toContain('## 需求\n');
    expect(discussContent).toContain('R-01');
    expect(discussContent).toContain('- 现状：');
    expect(discussContent).toContain('- 目标：');
    expect(discussContent).toContain('- 验收：');
    expect(discussContent).toContain('## 全局约束');
    expect(discussContent).toContain('计划头「全局约束」节从本节逐字复制');
    expect(discussContent).toContain('验收条件落「测试与验收标准」');
    expect(discussContent).toContain('判据只有 pass/fail 两态');
    expect(discussContent).toContain('每条需求至少一条验收、每条验收回指需求编号');
  });

  test('Plan 包含 Oracle advisory、schema 门禁和三轮修订闭环', () => {
    expect(content).toContain('关键字段 schema 门禁');
    expect(content).toContain('独立 Oracle advisory');
    expect(content).toContain('三轮修订闭环');
    expect(content).toContain('维度、严重程度、所需属性、描述、证据、修复建议');
  });

  test('Review 复用边界、truths 与 prohibitions 矩阵', () => {
    expect(reviewContent).toContain('edge_coverage');
    expect(reviewContent).toContain('prohibitions');
    expect(reviewContent).toContain('不重新发明验收口径');
  });
});

describe('多工具浏览器安全与门控契约', () => {
  const browserVerifyContent = BROWSER_SKILL.content;

  test('门控边界：off/not_asked/不可用时不触发且行为与现状一致', () => {
    expect(browserVerifyContent).toContain('browser_verify');
    expect(browserVerifyContent).toContain('不触发');
    expect(browserVerifyContent).toContain('完全一致');
    expect(browserVerifyContent).toContain('off、not_asked 或 frontend_scope=none 时不触发验收');
    expect(browserVerifyContent).toContain('frontend_scope=none');
  });

  test('模式一（通用操作）无门控且与验证语义隔离', () => {
    expect(browserVerifyContent).toContain('通用浏览器操作');
    expect(browserVerifyContent).toContain('无需任何执行配置');
    expect(browserVerifyContent).toContain('实验性操作不构成验收证据');
    expect(browserVerifyContent).toContain('只读代理不得越权');
    expect(browserVerifyContent).toContain('不自动重放提交');
    expect(browserVerifyContent).toContain('只关闭本任务创建的');
  });

  test('按目标与能力选择，已指定的宿主缺失时不得跨环境替代', () => {
    for (const rule of [
      '仅 Browse 可用时，经授权且满足断言即可使用，无需安装 CLI',
      '仅 CLI 可用时使用隔离会话',
      '先加载 browse:browse',
      'status 确认 connected',
      'OpenChamber',
      'OpenCode Desktop',
      '未附着、无权限或目标不明确',
      '不以新页面替代',
      'not_available: disabled-by-config，不自动换工具',
    ]) expect(browserVerifyContent).toContain(rule);
  });

  test('CLI 保留借用页面，不能附着时停止，仅新目标使用隔离会话', () => {
    const cli = AGENT_BROWSER_SKILL.content;
    expect(cli).toContain('复用原会话与标签页');
    expect(cli).toContain('不得为初始化执行 open、刷新或重导航，不关闭借用会话');
    expect(cli).toContain('无法安全附着或目标不唯一：停止');
    expect(cli).toContain('不新建替代页面');
    expect(cli).toContain('仅在没有指定已有目标且需要新页面时，新建任务专属隔离会话');
    expect(cli).toContain('close 关闭自建会话');
  });

  test('非 CLI 证据不虚构退出码，缺失的视觉证据不得放行', () => {
    expect(reviewContent).toContain('exit_code 标不适用');
    expect(browserVerifyContent).toContain('路径不可读时，视觉项未验证');
    expect(browserVerifyContent).toContain('普通截图不能代替像素 diff');
    expect(browserVerifyContent).toContain('UNCERTAIN');
    expect(executeContent).toContain('无法共享原页面时由主会话取证');
  });

  test('防静默安装：探测优先 + 用户确认门', () => {
    expect(browserVerifyContent).toContain('选中后先加载 agent-browser skill');
    expect(intakeContent).toContain('不访问页面、不安装');
    const cli = AGENT_BROWSER_SKILL.content;
    expect(cli).toContain('先加载 browser skill');
    expect(cli).toContain('**不得静默安装**');
    expect(cli).toContain('严禁未经用户确认静默安装');
    expect(cli).toContain('command -v agent-browser');
    expect(cli).toContain('npm ls -g agent-browser');
  });

  test('fail-open 降级与循环预算口径', () => {
    expect(browserVerifyContent).toContain('fail-open');
    expect(browserVerifyContent).toContain('browser_verify: degraded');
    expect(browserVerifyContent).toContain('≤3 轮');
    expect(browserVerifyContent).toContain('不阻塞其他工作，不伪称已验证');
  });

  test('上下文隔离与证据落盘约定', () => {
    expect(browserVerifyContent).toContain('.oceanus/media/browser/');
    expect(browserVerifyContent).toContain('严禁把截图或 base64 读入主上下文');
    expect(browserVerifyContent).toContain('@observer');
  });

  test('阶段与视觉流程必须显式加载统一入口，不得直接绑定 CLI', () => {
    for (const text of [
      intakeContent, content, executeContent, reviewContent, CLIPBOARD_IMAGE_OBSERVER_SKILL.content,
    ]) {
      expect(text).toContain('先加载 browser skill');
      expect(text).not.toContain('agent-browser');
    }
    expect(intakeContent).toContain('后续任何阶段的浏览器验证操作');
    expect(intakeContent).toContain('以 browser skill 为唯一来源');
    expect(executeContent).toContain('进入本节任何操作前先加载 browser skill');
    // designer 断链修复：subagent 不继承主会话 skill 内容，
    // execute 与视觉流程必须要求委派 prompt 显式携带加载指令。
    expect(executeContent).toContain('委派 prompt 必须显式包含');
    expect(CLIPBOARD_IMAGE_OBSERVER_SKILL.content).toContain('委派 prompt 必须显式指示');
    expect(CLIPBOARD_IMAGE_OBSERVER_SKILL.content).toContain('browser_verify 配置上下文');
  });
});
