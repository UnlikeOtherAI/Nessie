import { buildVisibleAgentWhere } from '@nessie/db'
import type { Prisma } from '@prisma/client'

/** The same selected-team recipient boundary is used when saving and delivering a watch. */
export const crmRecordWatchAgentWhere = (organizationId: string, teamId: string,
  userId: string): Prisma.AgentWhereInput => ({
  AND: [buildVisibleAgentWhere({ organizationId, teamId, userId, uoaMembershipVerified: true }),
    { agentKind: 'shared', executionMode: { not: 'external_mcp' },
      visibility: { in: ['private', 'team'] }, deletedAt: null }],
})
