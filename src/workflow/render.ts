import { SISYPHUS_WORKFLOW_PROTOCOL } from '../agents/protocol';
import type { SkillDefinition } from '../skills/types';
import type { BuiltinStageId, WorkflowFeature, WorkflowFeaturePolicy } from './schema';
import { hasBuiltinStage, type ResolvedStage, type ResolvedWorkflow } from './resolve';

const FEATURE_KEYWORD_PATTERNS: Record<WorkflowFeature, RegExp> = {
  sdd: /SDD|\bledger\b|progress ledger|\.oceanus\/(?:spec|plan|progress|review)/i,
  tdd: /\bTDD\b|\btest-after\b|\bRED\b/,
  review_loop: /review_loop|Review 循环执行|复审闭环|自动重新进入 Review|重新 Review/i,
  browser_verify: /browser_verify|浏览器验证|browser skill|浏览器渲染验证/i,
};

const FEATURE_DESCRIPTIONS: Record<WorkflowFeature, string> = {
  sdd: 'SDD（文档驱动落盘）',
  tdd: 'TDD（测试先行）',
  review_loop: 'Review 循环执行（review_loop）',
  browser_verify: 'browser_verify（仅前端任务）',
};

const FEATURE_FALLBACK_NOTES: Partial<Record<WorkflowFeature, string>> = {
  sdd: '- 阶段文档使用会话内结构化记录与 phase_handoff 传递，不写入 `.oceanus/` 目录。',
  tdd: '- 测试纪律按执行证据等级执行，不强制先写失败测试。',
};

function stageDisplayTitle(stage: ResolvedStage): string {
  return stage.kind === 'builtin' ? stage.protocolName : stage.title;
}

export function workflowFeatureStatusLines(workflow: ResolvedWorkflow): string[] {
  return (Object.keys(workflow.effectiveFeatures) as WorkflowFeature[]).map((feature) => {
    const configured = workflow.features[feature];
    const effective = workflow.effectiveFeatures[feature];
    let suffix = '';
    if (configured !== effective) {
      if (feature === 'review_loop' && !workflow.hasReviewStage) {
        suffix = `（原配置为${configured === 'on' ? '强制开启' : configured === 'off' ? '关闭' : '每次询问'}，因当前阶段列表未包含 Review 阶段，按关闭执行）`;
      } else if (configured === 'ask' && !workflow.hasIntakeStage) {
        suffix = '（原配置为每次询问，因当前阶段列表未包含 Intake 阶段，按关闭执行）';
      }
    }
    const state = effective === 'on'
      ? '强制开启：按开启规则直接执行，不再向用户询问'
      : effective === 'off'
        ? `关闭：不执行相关规则，不向用户询问${suffix}`
        : '每次询问：在 Intake 阶段由当前任务的 execution_config 决定，后续阶段按该记录执行';
    return `- ${featureLabel(feature)}：${state}`;
  });
}

/** 注入模型可见的当前工作流状态，避免条件提示词无法判断开关是否生效。 */
export function workflowStatusBlock(workflow: ResolvedWorkflow, stage?: ResolvedStage): string {
  const order = workflow.stages
    .map((item, index) => `${index + 1}. ${stageDisplayTitle(item)}（${item.skillName}）`)
    .join(' → ');
  const lines = [
    '## 当前工作流配置',
    `- 阶段顺序（共 ${workflow.stages.length} 个）：${order}`,
  ];
  if (stage) {
    const prev = workflow.stages[stage.index - 1];
    const next = workflow.stages[stage.index + 1];
    lines.push(`- 当前阶段：${stageDisplayTitle(stage)}（${stage.skillName}）；上一阶段：${prev ? stageDisplayTitle(prev) : '无'}；下一阶段：${next ? stageDisplayTitle(next) : '无（本阶段为最后阶段）'}`);
  }
  lines.push('- 特性状态：', ...workflowFeatureStatusLines(workflow));
  lines.push('- 执行依据：以上配置是当前工作流的权威状态。阶段输入来自已完成阶段的 `phase_handoff` 与会话内可用产物；若某阶段未启用或其产物未生成，使用可用交接与记录并明确记录缺口，不得要求或臆造未启用阶段的产物；不得沿用与本节冲突的固定阶段编号或已关闭特性的规则。');
  return lines.join('\n');
}

export function injectWorkflowStatus(content: string, block: string): string {
  if (!block) return content;
  const frontmatter = /^(---\r?\n[\s\S]*?\r?\n---\r?\n)/.exec(content);
  if (frontmatter) {
    return `${frontmatter[1]}\n${block}\n\n${content.slice(frontmatter[1].length).trimStart()}`;
  }
  return `${block}\n\n${content}`;
}

export function featureLabel(feature: WorkflowFeature): string {
  return FEATURE_DESCRIPTIONS[feature];
}

export function disabledWorkflowFeatures(workflow: ResolvedWorkflow): WorkflowFeature[] {
  return (Object.keys(workflow.effectiveFeatures) as WorkflowFeature[]).filter(
    (feature) => workflow.effectiveFeatures[feature] === 'off',
  );
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function headingLevel(line: string): number | null {
  const match = /^(#{1,6})\s+/.exec(line);
  return match ? match[1].length : null;
}

function stripDisabledFeatureSections(text: string, disabled: WorkflowFeature[]): string {
  if (disabled.length === 0) return text;
  const patterns = disabled.map((feature) => FEATURE_KEYWORD_PATTERNS[feature]);
  const lines = text.split('\n');
  const output: string[] = [];
  let skipUntilLevel: number | null = null;
  for (const line of lines) {
    const level = headingLevel(line);
    if (skipUntilLevel !== null) {
      if (level !== null && level <= skipUntilLevel) {
        skipUntilLevel = null;
      } else {
        continue;
      }
    }
    if (level !== null && patterns.some((pattern) => pattern.test(line))) {
      skipUntilLevel = level;
      continue;
    }
    output.push(line);
  }
  return output.join('\n');
}

function stripLinesMatching(text: string, patterns: RegExp[], protect: (line: string) => boolean = () => false): string {
  if (patterns.length === 0) return text;
  return text
    .split('\n')
    .filter((line) => protect(line) || !patterns.some((pattern) => pattern.test(line)))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}

function stripInactiveStageText(text: string, workflow: ResolvedWorkflow): string {
  const removedBuiltins: BuiltinStageId[] = (['intake', 'discuss', 'plan', 'execute', 'review', 'finish'] as BuiltinStageId[])
    .filter((id) => !hasBuiltinStage(workflow, id));
  if (removedBuiltins.length === 0) return text;
  const patterns: RegExp[] = [];
  for (const id of removedBuiltins) {
    patterns.push(new RegExp(`oceanus-${escapeRegex(id)}`));
    if (id === 'review') {
      patterns.push(/\breview\b|正式审查|审查摘要|Completion Matrix|完成矩阵|oceanus-review/i);
    }
  }
  return stripLinesMatching(text, patterns, (line) => line.includes('3 轮中断上报模板'));
}

/**
 * 关闭特性时从任意 Oceanus 提示词中移除相关规则段落/行。
 * 默认配置（全部 ask）不会触发任何过滤。
 */
const TDD_OFF_DISCIPLINE = `## 测试与验证纪律

按执行证据等级完成验证；不得虚构测试或真实验证证据。

1. **strict 档** — 修改既有行为前先编写捕获当前行为的 characterization test 固定现状；新增能力记录不存在既有行为的依据，不虚构基线。完成时记录最终状态 GREEN 与真实表面证据（CLI 输出、live endpoint、手工 QA 或构建制品）。
2. **light 档** — 允许测试后置，但仍须运行并记录测试结果，不得虚构证据。
3. **exempt 档** — 按白名单记录理由和可审计验证。
4. **豁免白名单** — 纯格式、纯注释、无行为变化的依赖升级、纯重命名；须记录理由。
`;

const TDD_OFF_EVIDENCE = `## 执行证据等级

每个实现类任务在进入终态前必须声明并执行一个 evidence tier；非实现类任务使用来源与交付证据路径，代码档位标记不适用。不能以证据档位替代计划自查和验收证据。

1. **strict**（默认用于公共符号、接口、路由、配置契约或其它高风险变更）：必须记录同一变更状态上的既有行为基线（如适用）与最终状态 GREEN 及 real-surface 证据；real-surface 必须来自 CLI 输出、live endpoint、手工 QA 或构建制品，而不是测试通过的复述。
2. **light**（低风险且不触及公共符号）：允许测试后置，但仍必须运行并记录测试结果；不得虚构不存在的证据。
3. **exempt**：只限白名单中的纯格式、纯注释、无行为变化的依赖升级或纯重命名；必须在 Findings/ledger 中写明具体白名单项与跳过理由，仍需记录可审计的验证结果。

证据必须绑定时间点与当前代码状态：记录 HEAD 和覆盖范围内已跟踪及未跟踪文件的内容哈希或可复现快照标识，验证时重算比较；仅 HEAD 和路径不足以标识脏工作区。缺失任一 tier 要求，或证据对应的代码状态已改变而变 stale，任务保持未完成并退回补证；不得复用旧输出。发现公共符号或高风险影响时，必须升级为 strict，并在继续执行前补齐 strict 证据。
`;

const REVIEW_LOOP_OFF_SECTION = `## BLOCKER 处置

发现 BLOCKER 后，审查必须在报告中输出可执行的完整 BLOCKER 清单（每项包含准则、证据缺口、目标文件/任务、验证命令和验收标准），并立即把该清单交给当前流程中负责实现的先前阶段（若不存在可回退的实现阶段，则记录阻塞并请求用户决策）。不得等待用户再次提示，也不得只处理第一项。

负责实现的阶段完成**全部 blocker 任务**并取得当前状态的验证证据后，主流程直接自动进入当前阶段顺序中的下一阶段，不重新执行审查。完成矩阵中对应 BLOCKER 行更新为已修复并附验证证据；WARNING 和 INFO 仅记录不修复。修复持续失败或无法取得验证证据时，按 3 轮中断上报模板用 \`question\` 上报；UNCERTAIN 仍立即用 \`question\` 请求用户决策。
`;

const EXECUTE_BLOCKER_LOOP_OFF = `8. **BLOCKER 修复后的去向** — 当后续审查阶段回退的 BLOCKER 清单中全部任务都达到 \`completed\` 并取得当前状态验证证据后，直接进入当前阶段顺序中的下一阶段，不重新审查；修复持续失败或证据缺失时按 3 轮中断上报模板处理。不得在本阶段完成处等待用户提示。`;

function applyOffFeatureRewrites(content: string, workflow: ResolvedWorkflow): string {
  let out = content;

  if (workflow.effectiveFeatures.sdd === 'off') {
    out = out
      .replace(
        '执行者先读取前序阶段交接与可用的需求/计划记录：启用 SDD 时使用文件路径，关闭时使用可定位的唯一结构化会话记录引用；',
        '执行者先读取前序阶段交接与可用的需求/计划记录：使用文件路径或可定位的唯一结构化会话记录引用；',
      )
      .replace(
        '1. **加载计划与 ledger** — SDD 开启时从 `.oceanus/plan/` 与 `.oceanus/progress/<plan-name>.md` 加载；SDD 关闭时使用会话内计划与 todo。',
        '1. **加载计划** — 从会话内交接、计划记录与 todo 加载任务状态。',
      )
      .replace(
        '4. **任务开工前更新（SDD 模式）** — SDD 开启时，任务开工前把该任务 ledger 行从 `pending` 更新为 `in_progress`（含执行者与时间戳），ledger 由主 agent 串行写入。SDD 关闭时用 `todowrite` 同步 todo 即可，不写文件。绝不要因为更新 progress-ledger 而中断或推迟当前任务。',
        '4. **任务开工前更新** — 任务开工前把该任务状态从 `pending` 更新为 `in_progress`（含执行者与时间戳），并同步 todo。绝不要因为更新任务状态而中断或推迟当前任务。',
      )
      .replace(
        '然后记录 `completed`/`failed`/`blocked`（SDD 模式写入 ledger 行，含证据、时间戳、备注；非 SDD 更新 todo）。',
        '然后记录 `completed`/`failed`/`blocked`（含证据、时间戳、备注），并同步 todo 与会话内交接记录。',
      )
      .replace(
        '7. **同步 todo 列表** — 保持内存中的 todo 与 ledger（SDD 模式）一致：',
        '7. **同步 todo 列表** — 保持内存中的 todo 与任务状态一致：',
      )
      .replace(
        '- [ ] SDD 模式：ledger 在任务开工前与每任务终态后更新；非 SDD：todo 与任务状态一致',
        '- [ ] todo 与任务状态一致，任务开工前与每任务终态后及时更新',
      )
      .replace(
        /^7\. SDD 开启时[^\n]*/m,
        '7. 使用会话内 todo 跟踪计划任务与状态（不额外落盘）。',
      )
      .replace(
        /^SDD 开启时，将每条已批准需求[^\n]*/m,
        '保持已批准需求及验收标准与计划任务、实现和验证证据的对应关系；范围或验收变化先返回当前流程中适当的先前阶段更新，再同步计划。规格指导实现而不替代测试。',
      )
      .replace(
        '- [ ] ledger 或会话内 todo 已初始化',
        '- [ ] 会话内 todo 已初始化',
      )
      .replace(
        '当存在落盘的审查产物（启用 SDD 且审查阶段启用时）读取本轮 `.oceanus/review/<YYYY-MM-DD>-<需求名>-review-v1.md` 报告、Ledger 与 workspaceRef；不得使用固定的 `Review v1.md` 文件名。否则使用会话内的审查结论与任务状态。',
        '当存在落盘的审查产物时读取本轮审查报告、任务记录与 workspaceRef；不得使用固定的 `Review v1.md` 文件名。否则使用会话内的审查结论与任务状态。',
      )
      .replace(
        'Review（accepted）、Completion Matrix（green）、ledger（complete）、evidence（fresh）',
        '审查结论已接受、完成矩阵全绿、任务记录完整、evidence（fresh）',
      );
  }

  if (workflow.effectiveFeatures.tdd === 'off') {
    out = out
      .replace(/## 失败优先纪律[\s\S]*?(?=\n## 执行证据等级)/, TDD_OFF_DISCIPLINE)
      .replace(/## 执行证据等级[\s\S]*?(?=\n## 检查清单)/, TDD_OFF_EVIDENCE)
      .replace(
        '- [ ] 已按 TDD × 证据等级组合矩阵记录对应证据，不虚构 RED 或真实表面证据',
        '- [ ] 已按执行证据等级记录对应验证证据，不虚构测试或真实表面证据',
      )
      .replace(
        '- [ ] 已声明证据等级：strict 按 TDD 配置记录基线或 RED、GREEN 和真实表面；light 与 exempt 按各自规则',
        '- [ ] 已声明证据等级：strict 记录基线（如适用）、最终 GREEN 与真实表面；light 与 exempt 按各自规则',
      )
      .replace(
        '- 遵循上面的 TDD × 证据等级组合矩阵；仅 strict 档要求真实表面证据，不得将关闭 TDD 的任务要求为 RED。',
        '- 遵循上面的执行证据等级；仅 strict 档要求真实表面证据，不得虚构未产生过的测试或证据。',
      );
  }

  if (workflow.effectiveFeatures.review_loop === 'off') {
    out = out
      .replace(
        /## BLOCKER 处置（执行配置 review_loop 控制）[\s\S]*?(?=\n## )/,
        `${REVIEW_LOOP_OFF_SECTION}\n`,
      );
    if (workflow.hasReviewStage) {
      out = out.replace(/^8\. \*\*BLOCKER 修复后的去向[^\n]*/m, EXECUTE_BLOCKER_LOOP_OFF);
    } else {
      out = out.replace(
        /^8\. \*\*BLOCKER 修复后的去向[^\n]*/m,
        '8. **退回修复后的去向** — 当后续阶段或用户要求修复时，完成全部修复并取得当前状态验证证据后，按当前阶段的交接进入下一步；持续失败时按 3 轮中断上报模板处理。',
      );
    }
  }

  if (workflow.effectiveFeatures.browser_verify === 'off') {
    out = out.replace(
      '；browser_verify 开启的前端任务，真实表面验证含选定工具的 渲染截图/交互断言，见「浏览器验证」节',
      '',
    );
  }

  return out;
}

export function filterWorkflowText(text: string, workflow: ResolvedWorkflow): string {
  const disabled = disabledWorkflowFeatures(workflow);
  if (disabled.length === 0) return text;
  const patterns = disabled.map((feature) => FEATURE_KEYWORD_PATTERNS[feature]);
  const sectionSafe = stripDisabledFeatureSections(text, disabled);
  return stripLinesMatching(sectionSafe, patterns);
}

function featureNotes(workflow: ResolvedWorkflow): string {
  const notes = disabledWorkflowFeatures(workflow)
    .map((feature) => FEATURE_FALLBACK_NOTES[feature])
    .filter((note): note is string => Boolean(note));
  return notes.length > 0 ? `\n\n## 当前工作流补充\n${notes.join('\n')}` : '';
}

function activeAskFeatures(workflow: ResolvedWorkflow): WorkflowFeature[] {
  return (Object.keys(workflow.effectiveFeatures) as WorkflowFeature[]).filter(
    (feature) => workflow.effectiveFeatures[feature] === 'ask',
    );
}

function activeOnFeatures(workflow: ResolvedWorkflow): WorkflowFeature[] {
  return (Object.keys(workflow.effectiveFeatures) as WorkflowFeature[]).filter(
    (feature) => workflow.effectiveFeatures[feature] === 'on',
  );
}

function replaceIntakeExecutionConfig(content: string, workflow: ResolvedWorkflow): string {
  const ask = activeAskFeatures(workflow);
  const on = activeOnFeatures(workflow);
  let executionStep: string;
  if (ask.length === 0) {
    executionStep = `9. **执行配置记录** — 可选工作流特性已由插件配置固定，不再向用户询问执行配置；直接按当前配置执行，并在 \`intake_report.execution_config\` 记录固定配置与依据。\n`;
  } else {
    const askText = ask.map((feature) => FEATURE_DESCRIPTIONS[feature]).join('、');
    const onText = on.length > 0
      ? `已固定的启用项直接生效：${on.map((feature) => FEATURE_DESCRIPTIONS[feature]).join('、')}。`
      : '';
    executionStep = `9. **执行配置批问（仅询问未固定项）** — 用一次 \`question\` 只询问以下尚未固定的特性：${askText}。${onText}不再询问其他已固定项；用户选择自定义时只展开上述未固定项。\n`;
  }
  let next = content;
  const replacedStep = next.replace(
    /^9\. \*\*执行配置批问[\s\S]*?(?=^10\. )/m,
    `${executionStep}`,
  );
  if (replacedStep === next) {
    // 兼容步骤编号或格式变化的文案：直接移除旧执行配置段落，避免残留已关闭特性的提示。
    next = next.replace(/^9\. \*\*执行配置批问[\s\S]*?(?=^10\. )/m, `${executionStep}`);
  } else {
    next = replacedStep;
  }
  next = next.replace(
    /^- `execution_config`：.*$/m,
    '- `execution_config`：本任务启用的特性、确定方式（插件固定或用户批问）、依据及降级记录。',
  );
  return next;
}

export function buildTransitionSection(stage: ResolvedStage, workflow: ResolvedWorkflow): string {
  const next = workflow.stages[stage.index + 1];
  const summary = stage.summary;
  if (!next) {
    return `## 阶段切换
完成本阶段后，先输出简洁的“${stage.summaryLabel}”：${summary}，无内容的项写“无”，不展开完整报告或粘贴代码块。
本阶段是当前工作流的最后阶段：输出摘要后结束流程，不再加载下一阶段 Skill；终态必须区分 \`completed\`、\`failed\`、\`blocked\` 和 \`pending\`，并附验证证据与更新时间。
`;
  }
  return `## 阶段切换
完成本阶段后，先输出简洁的“${stage.summaryLabel}”：${summary}，无内容的项写“无”，不展开完整报告或粘贴代码块。
摘要后发一行中文进度并调用 skill({ id: "${next.skillName}" }) 进入 ${next.title} 阶段；不得跳过，也不得等待用户重复提示。
`;
}

function replaceTransitionSection(content: string, stage: ResolvedStage, workflow: ResolvedWorkflow): string {
  const match = /\n## 阶段切换(?:（仅限六阶段主流程）)?\r?\n/.exec(content);
  const head = match ? content.slice(0, match.index).trimEnd() : content.trimEnd();
  return `${head}\n\n${buildTransitionSection(stage, workflow)}`;
}

function specializeFinishWithoutReview(content: string): string {
  return content
    .replace(/^description:\s*(?:阶段 6——)?Finish：.*$/m, 'description: Finish：依据前序阶段交接、验证证据与任务状态判定交付状态；只做正常只读交付汇总。')
    .replace(/^input:.*$/m, 'input: 上一阶段交接、验证证据与任务状态')
    .replace(/^entry:.*$/m, 'entry: 上一阶段完成并交接')
    .replace(/^verification:.*$/m, 'verification: 只读检查上一阶段交接与验证证据完整性');
}

function appendWorkflowNotes(content: string, workflow: ResolvedWorkflow, builtin?: BuiltinStageId): string {
  let next = content;
  if (builtin === 'finish' && !hasBuiltinStage(workflow, 'review')) {
    next += '\n\n## 当前工作流补充\n当前工作流未启用独立审查阶段：依据前序阶段交接、验证证据与任务状态直接判定交付状态。\n- 只做正常只读交付汇总，不测试、不构建、不调用代码检索工具、不委派 subagent、不修改文件。\n- 仅当验收标准均有新鲜证据覆盖、任务状态完整且无未决阻塞时判定完成；任一缺口或不确定性必须如实说明并保持未完成。\n';
  }
  return next + featureNotes(workflow);
}

export function renderBuiltinSkill(
  skill: SkillDefinition,
  builtin: BuiltinStageId,
  workflow: ResolvedWorkflow,
): SkillDefinition {
  if (!workflow.customized) return skill;
  const stage = workflow.stages.find(
    (item): item is Extract<ResolvedStage, { kind: 'builtin' }> =>
      item.kind === 'builtin' && item.id === builtin,
  );
  if (!stage) return skill;
  let content = skill.content;
  if (builtin === 'intake') content = replaceIntakeExecutionConfig(content, workflow);
  if (builtin === 'finish' && !hasBuiltinStage(workflow, 'review')) {
    content = specializeFinishWithoutReview(content);
  }
  const noAskIntake = builtin === 'intake' && activeAskFeatures(workflow).length === 0;
  if (noAskIntake) {
    content = content.replace(/执行配置批问/g, '执行配置记录').replace(/批问/g, '配置核对');
  }
  content = applyOffFeatureRewrites(content, workflow);
  content = filterWorkflowText(content, workflow);
  content = stripInactiveStageText(content, workflow);
  content = appendWorkflowNotes(content, workflow, builtin);
  content = replaceTransitionSection(content, stage, workflow);
  content = injectWorkflowStatus(content, workflowStatusBlock(workflow, stage));
  let description = filterWorkflowText(
    builtin === 'finish' && !hasBuiltinStage(workflow, 'review')
      ? 'Finish：依据前序阶段交接、可用审查记录、证据与任务状态判定交付状态；只做正常只读交付汇总。'
      : skill.description,
    workflow,
  );
  if (noAskIntake) description = description.replace(/执行配置批问/g, '执行配置记录').replace(/批问/g, '配置核对');
  return { ...skill, description, content };
}

export function buildCustomStageSkill(stage: Extract<ResolvedStage, { kind: 'custom' }>, workflow: ResolvedWorkflow): SkillDefinition {
  const description = stage.description || `${stage.title}：Oceanus 自定义阶段，由 Sisyphus 执行。`;
  const transition = buildTransitionSection(stage, workflow);
  const content = `---
name: ${stage.skillName}
category: phase
description: ${description}
input: 上一阶段 phase_handoff 与当前工作区上下文
owner: Sisyphus
output: ${stage.output}
entry: 上一阶段完成并交接
exit: 完成自定义阶段要求并形成结构化的阶段交接
failure: 记录缺口或阻塞，按需使用 question 请求用户决策
verification: 复核本阶段产出与证据
humanReview: required
---

# ${stage.title}

## 目标

${description}

由 Sisyphus 主 Agent 直接执行本自定义阶段；需要时可按主 Agent 常驻调度协议委派只读专家或写入 Worker，但阶段推进、结果整合和用户沟通仍由 Sisyphus 负责。

## 执行步骤

${stage.instructions.trim()}

## 输出与交接

形成结构化 \`phase_handoff\`：状态、输入来源、已完成项、未决问题、下一步、风险、证据和更新时间；产出引用 \`${stage.output}\` 作为本阶段结果标识。

${transition}`;
  return {
    name: stage.skillName,
    category: 'phase',
    description,
    slash: true,
    content: injectWorkflowStatus(`${content}`, workflowStatusBlock(workflow, stage)),
  };
}

export function filterWorkflowPrompt(text: string, workflow: ResolvedWorkflow): string {
  return stripInactiveStageText(filterWorkflowText(text, workflow), workflow);
}

export function renderWorkflowProtocol(workflow: ResolvedWorkflow): string {
  if (!workflow.customized) return SISYPHUS_WORKFLOW_PROTOCOL;
  const stageLines = workflow.stages.map((stage, index) => {
    const name = stage.kind === 'builtin' ? stage.protocolName : stage.title;
    return `${index + 1}. **${name}**：加载 \`${stage.skillName}\`，${stage.description}`;
  });
  const first = workflow.stages[0];
  const last = workflow.stages[workflow.stages.length - 1];
  const chain = workflow.stages.map((stage) => (stage.kind === 'builtin' ? stage.protocolName : stage.title)).join(' → ');
  const summaries = workflow.stages.map(
    (stage) => `- **${stage.summaryLabel}**（${stage.kind === 'builtin' ? stage.protocolName : stage.title}）：${stage.summary}。`,
  );
  const invariants: string[] = [
    '- 不跳过阶段；Trivial 任务可以在阶段内压缩步骤，但必须记录 `condensed_steps` 与理由。',
    '- 需求、验收或范围变化返回当前流程中适当的先前阶段；结构性计划变化返回规划相关阶段（若流程包含 Plan）。',
    '- Intake 阶段（若启用）在代码调研开始前发现已有检索能力、选择工具并初始化索引，索引可用后立即验证查询并记录检索绑定；多个候选时由主 Agent 询问用户。检索绑定随阶段交接和子代理任务传递；Plan/Execute/Review（若启用）的结构检索必须实际调用绑定的工具。',
  ];
  if (hasBuiltinStage(workflow, 'review')) {
    invariants.push(
      '- Oracle 正式审查在 Review 阶段执行并输出 graded 结论；Sisyphus 负责委派、证据核验、BLOCKER 回退和阶段推进。',
      '- Review 是 Execute 后的正式审查阶段（以当前阶段顺序为准）；正式审查按实际变更风险分级（light / audit / full，不得零审查放行）；其他阶段只做阶段内自查。',
      '- Review 发现 BLOCKER 时立即退回 Execute 修复；WARNING 记录后可继续；UNCERTAIN 在任何模式下都阻塞并请求用户决策；INFO 不阻塞。',
    );
    const reviewLoop = workflow.effectiveFeatures.review_loop;
    if (reviewLoop === 'off') {
      invariants.push('- 自动复审循环已关闭：BLOCKER 修复并取得当前状态验证证据后，直接进入当前阶段顺序中的下一阶段，不重新审查。');
    } else if (reviewLoop === 'on') {
      invariants.push('- 自动复审循环已开启：Review 发现 BLOCKER 后把完整清单交给 Execute，全部修复并验证后自动重新 Review，最多 3 轮，通过后才进入下一阶段。');
    } else {
      invariants.push('- BLOCKER 处置按任务执行配置决定：开启自动复审循环时修复后重新 Review（最多 3 轮）；关闭时一次性修复并取得当前状态证据后直接进入下一阶段。');
    }
  } else {
    invariants.push('- 当前流程未启用独立 Review 阶段：其他阶段只做阶段内自查，不创建正式 Review 门禁；Oracle 仍可按需提供 consult/analysis 建议。');
  }
  invariants.push(
    '- 所有工作在当前目录完成；并行写入仅遵循常驻 Agent 调度协议的文件所有权规则。',
    '- 终态必须区分 `completed`、`failed`、`blocked` 和 `pending`，并附验证证据与更新时间。',
    `- 当前阶段顺序为：${chain}。提示词中若出现当前流程未包含的阶段或阶段文档要求，跳过该要求并沿用最近一次 phase_handoff。`,
  );
  const exitRules = hasBuiltinStage(workflow, 'finish')
    ? hasBuiltinStage(workflow, 'review')
      ? '- 没有新鲜、完整且覆盖验收标准的证据，不得声称完成。Review 负责正式证据审查；Finish 只接受上一阶段交接、Review 结论（若启用）、任务状态和 evidence 均满足要求的输入，只做只读交付汇总，不测试、不构建、不调用代码检索工具、不修改文件、不委派 subagent。'
      : '- 没有新鲜、完整且覆盖验收标准的证据，不得声称完成。Finish 只接受上一阶段交接、验证证据与任务状态均满足要求的输入，只做只读交付汇总，不测试、不构建、不修改文件、不委派 subagent。'
    : `- 当前流程没有 Finish 阶段：最后一个阶段（${last.kind === 'builtin' ? last.protocolName : last.title}）必须汇总交付状态、缺口与残余风险，并明确终态和验证证据。`;
  return `## Sisyphus 工作流总契约

${workflowStatusBlock(workflow)}

### 阶段顺序

必须按以下顺序运行，不得跳过：

${stageLines.join('\n')}

### 全局不变量

${invariants.join('\n')}

### 阶段交接

每次阶段切换保留最小 \`phase_handoff\` 语义：\`status\`、\`current_phase\`、\`input_sources\`、\`completed\`、\`open_questions\`、\`next_action\`、\`risks\`、\`evidence\` 和 \`updated\`。优先复用已有阶段报告、会话上下文、计划、todo 或 ledger，不重复复制已有信息；不向用户打印内部完整报告或固定 Markdown 交接外壳。

每个阶段完成后输出简洁中文摘要，只列结论与关键决策：

${summaries.join('\n')}

无内容的项写“无”。摘要只用于让用户看到已确认内容，不以摘要请求用户批准或说继续；需要批准、决策或阻塞时仍调用 \`question\`。摘要后紧接着在同一轮调用下一阶段的 skill 工具。

每个阶段必须实际调用 skill 工具并收到对应技能正文后才能执行。新任务先调用 skill({ id: "${first.skillName}" })；只加载首阶段、复述阶段名或沿用上一任务的技能内容均不算推进。

### 自主续航与暂停边界

- 阶段的 \`completed\` 不是等待下一条用户消息的信号。完成 \`phase_handoff\` 后，立即在同一工作流中加载并执行下一阶段；${chain} 必须连续推进，不得仅汇报交接结果后无故停止。
- 每次开始或恢复工作时，根据最近的 \`phase_handoff\`、计划/todo/ledger、用户决策和新鲜证据识别当前阶段与 \`next_action\`；从第一个未终态动作继续，不依赖聊天记忆，也不要求用户重复发出“继续”。

仅当缺少会改变范围、验收、方案方向或不可逆操作的用户决策，必须由用户批准，必须由用户在真实环境完成操作，或触发既定的三轮失败/复审上限时，才可以暂停。证据缺口、可自行调研的代码事实、可按既定计划执行的任务和已定义的 BLOCKER 修复不得作为等待用户的理由。需要暂停时必须调用 \`question\` 工具建立阻塞边界；先简要说明原因，再给出互斥、可执行的选项，其中必须明确标注推荐项及理由，并提供“其他/自定义”入口。

### 完成边界

${exitRules}
`;
}

export function workflowLabel(workflow: ResolvedWorkflow): string {
  if (!workflow.customized) return '六阶段';
  return `${workflow.stages.length} 阶段`;
}

export function workflowRoleText(workflow: ResolvedWorkflow): string {
  if (!workflow.customized) {
    return '你是 Sisyphus，六阶段开发工作流负责人。主 Agent 负责用户澄清、取舍、批准、权限、结果整合、最终验证和交付判定。阶段 Skill 提供阶段专属操作细节；六阶段总契约与 subagent 调度规则以本 Agent 常驻提示词为准。';
  }
  return `你是 Sisyphus，${workflow.stages.length} 阶段开发工作流负责人。主 Agent 负责用户澄清、取舍、批准、权限、结果整合、最终验证和交付判定。阶段 Skill 提供阶段专属操作细节；工作流总契约与 subagent 调度规则以本 Agent 常驻提示词为准。`;
}

export function workflowDescription(workflow: ResolvedWorkflow): string {
  if (!workflow.customized) {
    return '六阶段工作流负责人：为各复杂度工程任务执行 intake → discuss → plan → execute → review → finish；Trivial 任务采用阶段内压缩路径。';
  }
  const chain = workflow.stages
    .map((stage) => (stage.kind === 'builtin' ? stage.id : stage.id))
    .join(' → ');
  return `工作流负责人：为各复杂度工程任务执行 ${chain}；Trivial 任务采用阶段内压缩路径。`;
}

export type { WorkflowFeaturePolicy };
