/**
 * Whether the team's people may each start their own one-to-one chat with this
 * agent (docs/standards/agent-member-conversations.md): an admin switched it
 * on, and the agent is still the kind the switch is for. The route that starts
 * the chat asks the same question of the row
 * (`isMemberConversationAgentSingleDm` in the API), so a list never offers
 * what the route refuses.
 */
export const opensMemberConversations = (agent: {
  agentKind: string
  memberConversations?: boolean
  parentAgentId: string | null
  surfacePolicy: string
  systemManaged: boolean
  visibility: 'private' | 'team'
}): boolean =>
  agent.memberConversations === true && agent.agentKind === 'shared' && agent.surfacePolicy === 'shared'
  && agent.visibility === 'team' && !agent.systemManaged && agent.parentAgentId === null
