import type { Prisma } from '@prisma/client'

/** Scope IDs already admitted inside the selected team by the caller. */
export type McpInstanceReach = {
  userId: string
  customScopeIds?: readonly string[]
  managedCustomScopeIds?: readonly string[]
  teamIds: readonly string[]
  projectIds: readonly string[]
  channelIds: readonly string[]
}

export const mcpInstanceReachWhere = (reach: McpInstanceReach): Prisma.McpServerInstanceWhereInput => ({
  OR: [
    { scopeType: 'user', scopeId: reach.userId },
    { scopeType: 'organization' },
    { scopeType: 'system' },
    ...(reach.customScopeIds?.length || reach.managedCustomScopeIds?.length
      ? [{ scopeType: 'custom' as const, scopeId: { in: [...(reach.customScopeIds ?? []), ...(reach.managedCustomScopeIds ?? [])] } }] : []),
    { scopeType: 'team', scopeId: { in: [...reach.teamIds] } },
    { scopeType: 'channel', scopeId: { in: [...reach.channelIds] } },
    { scopeType: 'project', scopeId: { in: [...reach.projectIds] } },
  ],
})
