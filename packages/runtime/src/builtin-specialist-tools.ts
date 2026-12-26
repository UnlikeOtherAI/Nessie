import type { BuiltinToolDefinition } from './builtin-tools-types.js'

const agentId = { type: 'string', format: 'uuid', description: 'Agent ID from agent_list or the specialist roster.' }
// What each ready-made specialist is, said once for both tools that add one.
const template = {
  type: 'string', maxLength: 40,
  description: 'The key of a ready-made specialist. researcher: looks things up on the public web and reports '
    + 'back with sources, on the lowest-cost model level the person may choose. Nessie may offer others, and one '
    + 'may come with specialists of its own: a refused key is answered with the keys on offer.',
}
const purpose = {
  type: 'string', maxLength: 1000,
  description: 'When to hand it work and what it returns. Omit for its standard wording.',
}

export const SPECIALIST_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: 'agent_specialists_read',
    category: 'agents',
    label: 'Read Specialist Team',
    summary: 'Read an agent team and the specialists available to configure.',
    description: 'Read the saved specialist graph for an agent and available candidates. '
      + 'These are regular agents with their own instructions, tools and model. '
      + 'The graph is separate from temporary workers. Read it before changing team structure.',
    personalAssistantOnly: true,
    identityDelegatedOnly: true,
    safe: true,
    parameters: { type: 'object', properties: { coordinatorAgentId: agentId }, required: ['coordinatorAgentId'] },
  },
  {
    id: 'agent_specialists_set',
    category: 'agents',
    label: 'Configure Specialist',
    summary: 'Make an existing specialist available to a coordinator.',
    description: 'Set or update a coordinator-to-specialist relationship. Create each agent first with '
      + 'agent_create and configure its own model, instructions and tools. The person must be able to '
      + 'configure both agents. Purpose says when to delegate, expected deliverable and review responsibilities. '
      + 'Multiple coordinators may use one specialist; cycles are refused. This grants no resource access.',
    personalAssistantOnly: true,
    identityDelegatedOnly: true,
    safe: false,
    parameters: {
      type: 'object',
      properties: {
        coordinatorAgentId: agentId,
        specialistAgentId: agentId,
        purpose: { type: 'string', maxLength: 1000, description: 'Delegation purpose and expected return/review contract.' },
        enabled: { type: 'boolean', description: 'Whether the coordinator may delegate to this specialist.' },
      },
      required: ['coordinatorAgentId', 'specialistAgentId', 'purpose', 'enabled'],
    },
  },
  {
    id: 'agent_specialists_hire',
    category: 'agents',
    label: 'Add Ready-Made Specialist',
    summary: 'Create a ready-made specialist and connect it to a coordinator.',
    description: 'Create a ready-made specialist and make it available to a coordinator in one step. '
      + 'Prefer it to agent_create when one fits the job. The person must be able to edit the coordinator. '
      + 'A coordinator keeps one of each: adding it again returns the one it has. '
      + 'It starts with web search and page reading; grant a browser or deep research separately.',
    personalAssistantOnly: true,
    identityDelegatedOnly: true,
    safe: false,
    parameters: {
      type: 'object',
      properties: { coordinatorAgentId: agentId, template, purpose },
      required: ['coordinatorAgentId', 'template'],
    },
  },
  {
    id: 'agent_specialists_remove',
    category: 'agents',
    label: 'Remove Specialist Relationship',
    summary: 'Remove a specialist relationship while keeping both agents.',
    description: 'Remove a saved coordinator-to-specialist relationship. Both agents keep their configuration '
      + 'and remain ordinary agents. An editor of either agent can revoke the relationship.',
    personalAssistantOnly: true,
    identityDelegatedOnly: true,
    safe: false,
    parameters: {
      type: 'object', properties: { coordinatorAgentId: agentId, specialistAgentId: agentId },
      required: ['coordinatorAgentId', 'specialistAgentId'],
    },
  },
  {
    id: 'agent_specialists_present',
    category: 'agents',
    label: 'Show Specialist Team',
    summary: 'Show a saved team chart in this conversation.',
    description: 'Post the current saved team chart. Each viewer sees only agents they can currently reach. '
      + 'Call after saving the team; the chart records that revision. To propose a team before saving, '
      + 'write a Mermaid flowchart TD fenced block with rectangular nodes and describe it as Proposed. '
      + 'Solid arrows show reusable specialists; dashed arrows show temporary workers.',
    personalAssistantOnly: true,
    identityDelegatedOnly: true,
    safe: false,
    parameters: { type: 'object', properties: { coordinatorAgentId: agentId }, required: ['coordinatorAgentId'] },
  },
  {
    id: 'agent_specialist_delegate',
    category: 'agents',
    label: 'Delegate to Specialist',
    summary: 'Assign a specialist job and receive its result automatically.',
    description: 'Delegate to an enabled specialist in your roster, using its own model, instructions and '
      + 'tools. Give a self-contained brief and expected output. Independent assignments run in parallel. '
      + 'Use dependsOn for jobs that need earlier invocation results. You can continue independent work '
      + 'and finish your turn: results automatically resume you for review and synthesis. Do not poll or '
      + 'ask the specialist to manually message you back. Temporary delegate/history_lookup/spawn_subtask '
      + 'workers remain available according to your toolset; use them for disposable branches.',
    sharedAgentOnly: true,
    safe: false,
    parameters: {
      type: 'object',
      properties: {
        agentId,
        brief: { type: 'string', minLength: 1, maxLength: 8000 },
        dependsOn: { type: 'array', items: { type: 'string', format: 'uuid' }, maxItems: 8 },
      },
      required: ['agentId', 'brief'],
    },
  },
  {
    id: 'agent_specialist_hire',
    category: 'agents',
    label: 'Add Specialist to Yourself',
    summary: 'Add a specialist to your own roster when the person asks for one.',
    description: 'Add a specialist to your own roster, acting as the person you are talking to. '
      + 'Use it when they ask you to use a sub-agent, a cheaper helper or a team and agent_specialist_status '
      + 'shows none that fits. One of three: `template` for a ready-made one; `agentId` and `purpose` for an '
      + 'agent that already exists, which keeps its own specialists and runs them for you; or `name`, `role`, '
      + '`instructions` and `purpose` for a new one, which gets the ordinary tools and the lowest-cost model '
      + 'level the person may choose. It stays on your roster. The result gives its agent ID for '
      + 'agent_specialist_delegate. Tell the person what you added. Refused when they may not edit you. '
      + 'When your skills list has a guide to designing your team, read it first.',
    sharedAgentOnly: true,
    agentManagement: true,
    requiresLiveRequester: true,
    safe: false,
    parameters: {
      type: 'object',
      properties: {
        template,
        purpose,
        agentId: {
          type: 'string', format: 'uuid',
          description: 'An existing agent to take on, from agent_specialist_status with candidates.',
        },
        name: { type: 'string', maxLength: 80, description: 'A new specialist’s name, unique in the team.' },
        role: { type: 'string', maxLength: 200, description: 'Its job in a few words.' },
        instructions: {
          type: 'string', maxLength: 20000,
          description: 'What it is for and how it works, as plain instructions to a colleague.',
        },
      },
    },
  },
  {
    id: 'agent_specialist_status',
    category: 'agents',
    label: 'Read Specialist Job Status',
    summary: 'Read your configured specialist roster and jobs in the current task.',
    description: 'Read your available specialists with their purpose and model, plus current invocation '
      + 'states and results for this task, optionally one invocation ID. '
      + 'Use to resolve a specific status question; completion resumes the coordinator automatically. '
      + 'Set `candidates` to also list the existing agents the person could add to your roster.',
    sharedAgentOnly: true,
    safe: true,
    parameters: {
      type: 'object',
      properties: {
        invocationId: { type: 'string', format: 'uuid' },
        candidates: { type: 'boolean', description: 'Also list existing agents the person may add to your roster.' },
      },
    },
  },
]
