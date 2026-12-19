import { OCEANUS_DISCUSS_SKILL } from './oceanus-discuss';
import { OCEANUS_EXECUTE_SKILL } from './oceanus-execute';
import { OCEANUS_INTAKE_SKILL } from './oceanus-intake';
import { OCEANUS_PLAN_SKILL } from './oceanus-plan';
import { OCEANUS_REVIEW_SKILL } from './oceanus-review';
import { OCEANUS_FINISH_SKILL } from './oceanus-finish';
import { OPENCODE_OCEANUS_SKILL } from './opencode-oceanus';
import { CLIPBOARD_IMAGE_OBSERVER_SKILL } from './clipboard-image-observer';
import { AGENT_BROWSER_SKILL } from './agent-browser';
import { BROWSER_SKILL } from './browser';
import { CODE_INTELLIGENCE_SKILL } from './code-intelligence';
import { OCEANUS_DEBUGGING_SKILL } from './oceanus-debugging';
import type { SkillDefinition } from './types';
import type { PluginConfig } from '../config/schema';
import { getAgentBrowserConfig } from '../config/utils';
import { BUILTIN_STAGE_IDS, type BuiltinStageId } from '../workflow/schema';
import { normalizeWorkflow } from '../workflow/resolve';
import { buildCustomStageSkill, disabledWorkflowFeatures, filterWorkflowText, renderBuiltinSkill } from '../workflow/render';

/**
 * Sisyphus 工作流与支持型 Skill，由插件通过 ctx.skill.transform 注入。
 * 安装插件即可使用，无需拷贝任何 skill 文件。
 */
export const OCEANUS_SKILLS = [
  OPENCODE_OCEANUS_SKILL,
  CODE_INTELLIGENCE_SKILL,
  OCEANUS_DEBUGGING_SKILL,
  OCEANUS_INTAKE_SKILL,
  OCEANUS_DISCUSS_SKILL,
  OCEANUS_PLAN_SKILL,
  OCEANUS_EXECUTE_SKILL,
  OCEANUS_REVIEW_SKILL,
  OCEANUS_FINISH_SKILL,
  CLIPBOARD_IMAGE_OBSERVER_SKILL,
  BROWSER_SKILL,
  AGENT_BROWSER_SKILL,
];

/** 按插件实例注入实际开关，不修改共享的技能模板。 */
export function skillsForBrowser(enabled: boolean) {
  if (enabled) return OCEANUS_SKILLS;
  return OCEANUS_SKILLS.map((skill) =>
    ['browser', 'agent-browser', 'oceanus-intake'].includes(skill.name)
      ? {
          ...skill,
          content: `${skill.content}\n当前配置：agentBrowser.enabled=false。禁止 CLI 探测、安装和调用；跳过验收批问，不自动选择替代工具。仅允许用户明确指定其他工具的普通操作。\n`,
        }
      : skill,
  );
}

const BUILTIN_PHASE_SKILLS: Record<BuiltinStageId, string> = {
  intake: 'oceanus-intake',
  discuss: 'oceanus-discuss',
  plan: 'oceanus-plan',
  execute: 'oceanus-execute',
  review: 'oceanus-review',
  finish: 'oceanus-finish',
};

/**
 * 按插件配置生成实际注入宿主的 Skills：
 * - 默认工作流（未配置或全 ask + 六阶段）与旧版完全一致；
 * - 自定义工作流按阶段列表注册/移除阶段 Skill，自定义阶段生成临时阶段 Skill；
 * - 关闭特性时过滤对应规则文本。
 */
export function buildOceanusSkills(config?: PluginConfig): SkillDefinition[] {
  const browserEnabled = getAgentBrowserConfig(config).enabled;
  const base = skillsForBrowser(browserEnabled);
  const workflow = normalizeWorkflow(config?.workflow);
  if (!workflow.customized) return base;
  const disabledFeatures = disabledWorkflowFeatures(workflow);
  const support = base
    .filter((skill) => skill.category !== 'phase')
    .map((skill) => {
      if (disabledFeatures.length === 0) return skill;
      return {
        ...skill,
        description: filterWorkflowText(skill.description, workflow),
        content: filterWorkflowText(skill.content, workflow),
      };
    });
  const baseByName = new Map(base.map((skill) => [skill.name, skill]));
  const phase: SkillDefinition[] = [];
  for (const stage of workflow.stages) {
    if (stage.kind === 'builtin') {
      const skill = baseByName.get(BUILTIN_PHASE_SKILLS[stage.id])
        ?? OCEANUS_SKILLS.find((item) => item.name === BUILTIN_PHASE_SKILLS[stage.id]);
      if (skill) phase.push(renderBuiltinSkill(skill, stage.id, workflow));
    } else {
      phase.push(buildCustomStageSkill(stage, workflow));
    }
  }
  return [...support, ...phase];
}

export { BUILTIN_STAGE_IDS };
