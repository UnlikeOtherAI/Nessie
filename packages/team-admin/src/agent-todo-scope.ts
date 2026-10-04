import type { Prisma } from '@prisma/client'
import { NO_SELECTED_TEAM_ID } from '@nessie/db'

import { parseSystemHomeKey } from '@nessie/schemas'

import { getGlobalAgentBlueprint } from './global-agent-blueprints.js'

/**
 * Whose inventory: the team it is in, and the person for a built-in agent's
 * private one (null is an ordinary agent's shared inventory in that team). A
 * to-do or template of another team is never read (docs/standards/team-model.md).
 */
export type AgentTodoScope = { principalUserId?: string | null; teamId: string }

export { hasPersonalAgentTodoScope } from '@nessie/schemas'

/** A missing principal cannot read legacy unscoped rows on a built-in agent. */
export const agentTodoScopeWhere = (scope: AgentTodoScope) => ({
  principalUserId: scope.principalUserId ?? null,
  teamId: scope.teamId || NO_SELECTED_TEAM_ID,
  ...(!scope.principalUserId ? {
    agent: { is: { agentKind: { not: 'personal_assistant' as const }, systemSlug: null } },
  } : {}),
}) satisfies Prisma.AgentTodoWhereInput

/**
 * Exact private home — the principal's own home with this agent, in whichever
 * team the home is — never a prefix or an ambient team/session claim.
 */
export const isPersonalAgentTodoHome = (input: {
  agentKind: string
  systemSlug?: string | null
  organizationId: string
  principalUserId: string
  dmKey?: string | null
  systemChannelType?: string | null
}): boolean => {
  const home = parseSystemHomeKey(input.dmKey)
  if (!home || home.organizationId !== input.organizationId || home.userId !== input.principalUserId) return false
  if (input.agentKind === 'personal_assistant') {
    return input.systemChannelType === 'personal_assistant' && home.kind === 'personal_assistant'
  }
  const blueprint = getGlobalAgentBlueprint(input.systemSlug)
  return blueprint?.home === 'per_user_dm'
    && input.systemChannelType === 'system_agent'
    && home.kind === 'global_agent'
    && home.slug === blueprint.slug
}
