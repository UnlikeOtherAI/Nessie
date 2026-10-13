import { resolveChannelOwningTeamId } from '@nessie/db'
import type { BasisScopeRow, DisclosureViewer } from './disclosure-predicate.js'
import { resolveDisclosureViewer, type DisclosureAccessPrisma } from './disclosure-viewer.js'

/**
 * A grant is only as good as its granter's current access, so each granter is
 * re-resolved here — once per distinct granter rather than once per grant row,
 * which is what makes a page of restricted messages cost a bounded number of
 * queries instead of one resolution per row.
 */
export const resolveGranterViewers = async (
  prisma: DisclosureAccessPrisma,
  organizationId: string,
  /** The room the grant is read in; a granter's access is judged in its team. */
  channelId: string,
  granterIds: readonly string[],
  requiredScopes: readonly BasisScopeRow[],
): Promise<Map<string, DisclosureViewer>> => {
  const distinct = [...new Set(granterIds)]
  if (distinct.length === 0) return new Map()
  const teamId = await resolveChannelOwningTeamId(prisma, { channelId, organizationId })
  const resolved = await Promise.all(
    distinct.map(async (userId) =>
      [userId, await resolveDisclosureViewer(prisma, organizationId, userId, {
        allowStoredUoaIdentity: true,
        requiredScopes,
        teamId,
      })] as const),
  )
  return new Map(resolved)
}

