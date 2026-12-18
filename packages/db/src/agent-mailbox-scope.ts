import type { Prisma } from '@prisma/client'
import { buildVisibleAgentWhere } from './agent-visibility.js'
import { notGuestWhere } from './team-scope.js'

/** SQL audience fence; API admission and delivery additionally recheck live identity. */
export const mailboxReadableWhere = (input: {
  organizationId: string; teamId: string; userId: string
  isOrganizationAdmin?: boolean; uoaMembershipVerified?: boolean
}): Prisma.AgentMailboxWhereInput => ({
  organizationId: input.organizationId, teamId: input.teamId, retiredAt: null, deletedAt: null,
  channel: { project: { is: { OR: [
    { teamId: input.teamId, team: { is: notGuestWhere(input.userId) } },
    { teamId: null, teams: { some: { id: input.teamId, ...notGuestWhere(input.userId) } } },
  ] } } },
  agent: { organizationId: input.organizationId, deletedAt: null, parentAgentId: null },
  OR: [
    { principalUserId: input.userId, agent: {
      OR: [{ agentKind: 'personal_assistant' }, { executionMode: 'external_mcp' }],
    } },
    { principalUserId: null, agent: { systemManaged: true,
      agentKind: { not: 'personal_assistant' }, executionMode: { not: 'external_mcp' } } },
    { principalUserId: null, agent: { systemManaged: false, executionMode: { not: 'external_mcp' },
      visibility: 'team', ...(input.isOrganizationAdmin
        ? { teamId: input.teamId } : buildVisibleAgentWhere(input)) } },
    { principalUserId: input.userId, agent: { systemManaged: false, visibility: 'private',
      ownerUserId: input.userId, ...buildVisibleAgentWhere(input) } },
  ],
})
