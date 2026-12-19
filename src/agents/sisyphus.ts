import {
  type AgentDefinition,
  type ModelRef,
  buildCompactPromptSections,
  renderPrompt,
  resolvePrompt,
} from './oceanus';
import { normalizeWorkflow, type ResolvedWorkflow } from '../workflow/resolve';
import { workflowDescription, workflowRoleText } from '../workflow/render';

export function createSisyphusAgent(
  model?: ModelRef,
  customPrompt?: string,
  customAppendPrompt?: string,
  disabledAgents?: Set<string>,
  waitForUserEnabled = true,
  workflowInput?: ResolvedWorkflow,
): AgentDefinition {
  const workflow = workflowInput ?? normalizeWorkflow(undefined);
  const compactSections = buildCompactPromptSections(disabledAgents, waitForUserEnabled, 'sisyphus', workflow);
  compactSections.role = workflowRoleText(workflow);
  const composed = renderPrompt(compactSections);
  const system = resolvePrompt(
    'sisyphus',
    customPrompt,
    undefined,
    composed,
    customAppendPrompt,
  );

  const definition: AgentDefinition = {
    name: 'sisyphus',
    description: workflowDescription(workflow),
    mode: 'primary',
    color: '#3FFFCC',
    system,
    requestBody: { temperature: 0.4 },
  };

  if (model) {
    definition.model = model;
  }

  return definition;
}
