import type { AgentRecord } from '../../../lib/api-client'
import { getAgentScope, type AgentScope } from '../../shared/agent-scope'

/**
 * The Agents list's three tabs (docs/plans/2026-09-26-admin-ux-overhaul.md
 * §6.3): Mine · Shared · Built-in, in the URL as `?scope=`. Which tab an agent
 * sits on is the shared classification (`getAgentScope`) the channel members
 * list reads too, so the two can never sort an agent differently; only the
 * words are the list's.
 */
export const AGENT_LIST_TABS = ['mine', 'shared', 'built-in'] as const
export type AgentListTab = (typeof AGENT_LIST_TABS)[number]

const TAB_FOR_SCOPE: Record<AgentScope, AgentListTab> = {
  global: 'built-in',
  personal: 'mine',
  team: 'shared',
}

export const agentListTab = (agent: AgentRecord): AgentListTab => TAB_FOR_SCOPE[getAgentScope(agent)]
