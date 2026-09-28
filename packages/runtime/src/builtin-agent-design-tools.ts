import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const AGENT_DESIGN_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [{
  id: 'agent_design_discover',
  category: 'agents',
  label: 'Inspect Work Systems for Agent Design',
  summary: 'Inspect existing projects, tickets and external board connections before proposing an agent workflow.',
  description: 'Read the requesting person’s accessible projects, boards, visible ticket counts, external board '
    + 'sources and personal board connections without creating or updating anything. Reports native provider '
    + 'capabilities separately from configured import/write mode, stored health and webhook registration. '
    + 'A stored connection or webhook is not proof of current remote permissions or event delivery. '
    + 'Use connector_list, account_connections_list, executor_list, agent_list, agent_trigger_list, '
    + 'project_structure_read and targeted agent_tool_catalog/tool_spec reads for the other parts of the design. '
    + 'Check only relevant systems; distinguish an unknown result from an empty inventory. Read again before '
    + 'applying an accepted proposal. No project filter is inferred from this conversation.',
  personalAssistantOnly: true,
  identityDelegatedOnly: true,
  requiresLiveRequester: true,
  safe: true,
  parameters: {
    type: 'object',
    properties: {
      projectId: { type: 'string', format: 'uuid', description: 'Optional explicit project from project_list.' },
    },
  },
}]
