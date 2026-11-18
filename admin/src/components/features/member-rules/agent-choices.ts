import { useMemo } from 'react'

import { useAgents } from '../../../facades/agents/queries'
import { useTeamInterface } from '../../../facades/team/interface'

export type AgentChoice = { id: string; name: string }

/**
 * The agents an admin can name for a member: every agent the team works with
 * that a member could talk to, not a spawned helper. `withAssistant` keeps the
 * Personal Assistant — one row that works for whoever talks to it — which
 * guidance may name and the allowed list never lists, because it is always
 * allowed. In a family the choices are its helpers: the app's own work agents
 * (the Agent Designer, the CFO) are not family helpers, as on the family's
 * Helpers page and in New chat.
 */
export const useMemberAgentChoices = (options: { withAssistant: boolean }) => {
  const agents = useAgents({ scope: 'all' })
  const family = useTeamInterface() === 'family'
  const choices = useMemo<AgentChoice[]>(() => (agents.data ?? [])
    .filter((agent) => !agent.parentAgentId)
    .filter((agent) => !family || agent.agentKind === 'personal_assistant' || agent.systemManaged !== true)
    .filter((agent) => options.withAssistant || agent.agentKind !== 'personal_assistant')
    .map((agent) => ({ id: agent.id, name: agent.name }))
    .sort((a, b) => a.name.localeCompare(b.name)), [agents.data, family, options.withAssistant])
  return { choices, isLoading: agents.isLoading, isError: agents.isError }
}
