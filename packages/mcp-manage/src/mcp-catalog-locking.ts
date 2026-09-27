import { isAdminActor } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import {
  MCP_CATALOG_ERROR_CODES,
  McpCatalogError,
  getAccessibleCatalogEntry,
  isSuperAdminUser,
  type McpCatalogEntryRow,
} from './mcp-catalog.js'
import { assertCatalogLifecycleIsUserManaged } from './managed-products.js'

/**
 * Who may lock or unlock an entry for member self-service.
 *
 * A lock is one flag on the entry, so it reaches everyone the entry reaches.
 * An organisation's own entry reaches that organisation: its owners and admins
 * decide. An instance-wide entry (`organizationId: null` — every app the
 * registry sync brings in, and the first-party ones) reaches every
 * organisation on this Nessie, so only the instance administrator
 * (`User.superAdmin`) may flip it; one tenant's admin locking Slack would take
 * it away from every other tenant. The same split `canManageEntry` draws for
 * editing an entry.
 */
export const canLockCatalogEntry = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  entry: Pick<McpCatalogEntryRow, 'organizationId'>,
): Promise<boolean> => {
  if (entry.organizationId === null) return isSuperAdminUser(prisma, actorContext)
  return entry.organizationId === actorContext.tenant.organizationId && isAdminActor(actorContext)
}

/**
 * Lock/unlock an entry for member self-service. A locked entry cannot be
 * installed by members, but existing instances keep working until removed.
 */
export const setCatalogEntryLocked = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  id: string,
  locked: boolean,
): Promise<McpCatalogEntryRow | null> => {
  const existing = await getAccessibleCatalogEntry(prisma, actorContext, id)
  if (!existing) return null
  if (!(await canLockCatalogEntry(prisma, actorContext, existing))) {
    throw new McpCatalogError(
      MCP_CATALOG_ERROR_CODES.FORBIDDEN,
      existing.organizationId === null
        ? 'Only the instance administrator can lock an app every organisation shares'
        : 'Only organisation owners/admins can lock or unlock connectors',
    )
  }
  await assertCatalogLifecycleIsUserManaged(prisma, id)
  if (existing.locked === locked) return existing
  return prisma.mcpCatalogEntry.update({
    where: { id },
    data: {
      locked,
      lockedAt: locked ? new Date() : null,
      lockedBy: locked ? actorContext.actor.actorId : null,
    },
  })
}
