import type { SkillDefinition } from './types';

type ReviewStatus = 'accepted' | 'pending' | 'rejected' | 'missing';
type CompletionStatus = 'green' | 'red' | 'incomplete';
type LedgerStatus = 'complete' | 'failed' | 'blocked' | 'pending';
type EvidenceStatus = 'fresh' | 'stale' | 'missing';

export interface FinishInput {
  review: ReviewStatus;
  completion: CompletionStatus;
  ledger: LedgerStatus;
  evidence: EvidenceStatus;
}

export interface FinishDecision { complete: boolean; gaps: string[] }

export function decideFinish(input: FinishInput): FinishDecision {
  const gaps: string[] = [];
  if (input.review !== 'accepted') gaps.push(`审查 ${input.review}`);
  if (input.completion !== 'green') gaps.push(`完成矩阵 ${input.completion}`);
  if (input.ledger !== 'complete') gaps.push(`任务记录 ${input.ledger}`);
  if (input.evidence !== 'fresh') gaps.push(`证据 ${input.evidence}`);
  return { complete: gaps.length === 0, gaps };
}

const OCEANUS_FINISH_SKILL: SkillDefinition = {
  name: 'oceanus-finish',
  category: 'phase',
  description: 'Finish：依据前序阶段交接、可用的审查/完成矩阵、任务记录与证据自包含判定交付状态；只做正常只读交付汇总。',
  slash: true,
  content: `---
name: oceanus-finish
category: phase
description: Finish：依据前序阶段交接、可用的审查/完成矩阵、任务记录与证据自包含判定交付状态；只做正常只读交付汇总。
input: 前序阶段交接、可用的审查报告/完成矩阵、任务记录与 workspaceRef
owner: Sisyphus
output: 最终交付摘要
entry: 前序阶段完成并交接（若启用独立审查则包含审查结论）
exit: 依据报告完成汇总
failure: 报告缺失或有缺口则如实说明
verification: 只读检查前序阶段交接与证据完整性
humanReview: none
---

# Sisyphus — Finish

Sisyphus 主 Agent 持有最终交付上下文；不委派任何 agent。

所有任务均在当前目录完成；本阶段只做状态与交付证据汇总；是否还有下一阶段以当前阶段顺序与阶段切换为准。输出简洁交付摘要：已完成内容、验证结果、未完成项与残余风险；使用中文标题和字段名，状态枚举保留原值。

以下判定是提示词契约：纯函数测试只验证函数本身，不代表宿主实际调用该函数或存在程序强制门禁。

  当存在落盘的审查产物（启用 SDD 且审查阶段启用时）读取本轮 \`.oceanus/review/<YYYY-MM-DD>-<需求名>-review-v1.md\` 报告、Ledger 与 workspaceRef；不得使用固定的 \`Review v1.md\` 文件名。否则使用会话内的审查结论与任务状态。

Finish 按本文件导出的 decideFinish 纯函数的判定逻辑执行（该语义由 finish.test.ts 锁定），严格默认拒绝：仅当四类输入同时精确满足 Review（accepted）、Completion Matrix（green）、ledger（complete）、evidence（fresh）时才判定完成。Oracle advisory 不是完成条件；如曾调用 Oracle，应将其建议与采纳情况作为 Review 证据的一部分记录。任一条件不满足都必须明确输出缺口和不确定性。Finish 不测试、不构建、不调用代码检索工具、不委派 subagent、不修改文件，只做正常只读交付汇总。
`,
};

export { OCEANUS_FINISH_SKILL };
