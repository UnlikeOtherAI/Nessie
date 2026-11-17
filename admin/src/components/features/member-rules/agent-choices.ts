import { useMemo } from 'react'

import { useAgents } from '../../../facades/agents/queries'

export type AgentChoice = { id: string; name: string }

/**
 * The agents an admin can name for a member: every agent the team works with
 * that a member could talk to, not a spawned helper. `withAssistant` keeps the
 * Personal Assistant — one row that works for whoever talks to it — which
 * guidance may name and the allowed list never lists, because it is always
 * allowed.
 */
export const useMemberAgentChoices = (options: { withAssistant: boolean }) => {
  const agents = useAgents({ scope: 'all' })
  const choices = useMemo<AgentChoice[]>(() => (agents.data ?? [])
    .filter((agent) => !agent.parentAgentId)
    .filter((agent) => options.withAssistant || agent.agentKind !== 'personal_assistant')
    .map((agent) => ({ id: agent.id, name: agent.name }))
    .sort((a, b) => a.name.localeCompare(b.name)), [agents.data, options.withAssistant])
  return { choices, isLoading: agents.isLoading, isError: agents.isError }
}
