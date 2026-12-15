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

export type { SkillDefinition } from './types';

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
