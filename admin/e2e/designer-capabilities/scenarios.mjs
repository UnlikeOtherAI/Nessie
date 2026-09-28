export const GRANTED_ANSWER = 'CTO now has browser access and speaks with the Puck voice.'
export const ACCOUNTS_ANSWER = 'Browserbase and Kimi are connected.'
export const EMAIL_ANSWER = 'Use the secure email form below to connect your account.'
export const SLACK_ANSWER = 'The Slack card shows your connection state and lets you sign in.'
export const REVOKED_ANSWER = 'I removed CTO browser access. Its voice remains Puck.'

const toolTurn = (toolName, args, index) => ({
  toolCalls: [{ toolName, arguments: args, toolCallId: `designer-evaluation-${index}` }],
  usage: { inputTokens: 100, outputTokens: 30 },
})

export const buildDesignerScenarios = (parseScenario, { scope, browserTool }) => ({
  grant: parseScenario({
    name: 'designer-private-grant-and-output-recovery',
    turns: [
      {
        finishReason: 'length',
        reasoning: 'I need to inspect the agent and carry out the requested access and voice changes.',
        stream: { chunkSize: 12 },
        text: '',
        usage: { inputTokens: 100, outputTokens: 2_048 },
      },
      toolTurn('tool_catalog', {
        action: 'load', operationIds: ['account_connections_list', 'agent_tool_catalog',
          'agent_tool_access_inspect', 'agent_tool_access_set', 'agent_update'],
      }, 0),
      toolTurn('account_connections_list', {}, 'accounts'),
      toolTurn('agent_tool_catalog', { query: 'executor_agent_grant_prepare' }, 'catalogue'),
      toolTurn('agent_tool_access_inspect', { agentId: scope.agentId }, 1),
      toolTurn('agent_tool_access_set', {
        agentId: scope.agentId, toolRegistryEntryId: browserTool.id, enabled: true,
      }, 2),
      toolTurn('agent_update', { agentId: scope.agentId, voiceName: 'Puck' }, 3),
      { text: GRANTED_ANSWER, usage: { inputTokens: 100, outputTokens: 20 } },
    ],
    utility: { text: '{}' },
  }),
  accounts: parseScenario({
    name: 'personal-assistant-connected-accounts',
    turns: [
      toolTurn('tool_catalog', { action: 'load', operationIds: ['account_connections_list'] }, 'pa-spec'),
      toolTurn('account_connections_list', {}, 'pa-accounts'),
      { text: ACCOUNTS_ANSWER },
    ],
    utility: { text: '{}' },
  }),
  email: parseScenario({
    name: 'personal-assistant-email-setup-discovery',
    turns: [
      toolTurn('tool_catalog', { action: 'open', capabilityId: 'email-calendar' }, 'email-guide'),
      toolTurn('tool_catalog', { action: 'load',
        operationIds: ['email_account_list', 'email_account_connect'] }, 'email-spec'),
      toolTurn('email_account_list', {}, 'email-list'),
      toolTurn('email_account_connect', { scope: 'user' }, 'email-connect'),
      { text: EMAIL_ANSWER },
    ],
    utility: { text: '{}' },
  }),
  communications: parseScenario({
    name: 'personal-assistant-slack-setup-discovery',
    turns: [
      toolTurn('tool_catalog', { action: 'open', capabilityId: 'email-calendar' }, 'comms-guide'),
      toolTurn('tool_catalog', { action: 'load', operationIds: ['comms_connect_card'] }, 'comms-spec'),
      toolTurn('comms_connect_card', { providers: ['slack'] }, 'comms-connect'),
      { text: SLACK_ANSWER },
    ],
    utility: { text: '{}' },
  }),
  revoke: parseScenario({
    name: 'designer-private-revoke',
    turns: [
      toolTurn('tool_catalog', { action: 'load', operationIds: ['agent_tool_access_set'] }, 'revoke-0'),
      toolTurn('agent_tool_access_set', {
        agentId: scope.agentId, toolRegistryEntryId: browserTool.id, enabled: false,
      }, 'revoke-1'),
      { text: REVOKED_ANSWER, usage: { inputTokens: 100, outputTokens: 20 } },
    ],
    utility: { text: '{}' },
  }),
})
