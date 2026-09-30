import type { Prisma } from '@prisma/client'

import { personalAssistantDmKey } from './approval-card.js'
import { getGlobalAgentBlueprint, globalAgentHomeDmKey } from './global-agent-blueprints.js'

/** Stable human reference only. Null is the ordinary agent's shared inventory. */
export type AgentTodoScope = { principalUserId?: string | null }

export { hasPersonalAgentTodoScope } from '@nessie/schemas'

/** A missing principal cannot read legacy unscoped rows on a built-in agent. */
export const agentTodoScopeWhere = (scope: AgentTodoScope) => ({
  principalUserId: scope.principalUserId ?? null,
  ...(!scope.principalUserId ? {
    agent: { is: { agentKind: { not: 'personal_assistant' as const }, systemSlug: null } },
  } : {}),
}) satisfies Prisma.AgentTodoWhereInput

/** Exact private home, never a prefix or an ambient team/session claim. */
export const isPersonalAgentTodoHome = (input: {
  agentKind: string
  systemSlug?: string | null
  organizationId: string
  principalUserId: string
  dmKey?: string | null
  systemChannelType?: string | null
}): boolean => {
  if (input.agentKind === 'personal_assistant') {
    return input.systemChannelType === 'personal_assistant'
      && input.dmKey === personalAssistantDmKey({
        organizationId: input.organizationId, userId: input.principalUserId,
      })
  }
  const blueprint = getGlobalAgentBlueprint(input.systemSlug)
  return blueprint?.home === 'per_user_dm'
    && input.systemChannelType === 'system_agent'
    && input.dmKey === globalAgentHomeDmKey({
      organizationId: input.organizationId, slug: blueprint.slug, userId: input.principalUserId,
    })
}
