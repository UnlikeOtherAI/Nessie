import type { Prisma } from '@prisma/client'

/** Scope IDs already admitted inside the selected team by the caller. */
export type McpInstanceReach = {
  userId: string | null
  teamIds: readonly string[]
  projectIds: readonly string[]
  channelIds: readonly string[]
}

export const mcpInstanceReachWhere = (reach: McpInstanceReach): Prisma.McpServerInstanceWhereInput => ({
  OR: [
    ...(reach.userId ? [{ scopeType: 'user' as const, scopeId: reach.userId }] : []),
    { scopeType: 'organization' },
    { scopeType: 'system' },
    { scopeType: 'team', scopeId: { in: [...reach.teamIds] } },
    { scopeType: 'channel', scopeId: { in: [...reach.channelIds] } },
    { scopeType: 'project', scopeId: { in: [...reach.projectIds] } },
  ],
})
