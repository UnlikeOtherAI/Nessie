import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, LockedAppListResponse } from '@nessie/schemas'
import { selectedTeamIdOf } from '@nessie/team-admin'

import {
  catalogLockedForOrganizationWhere,
  loadCatalogLocks,
} from '../mcp-catalog-effective-lock.js'
import { catalogLockScopes, loadCatalogLockStanding } from '../mcp-catalog-locking.js'
import { isManagedIntegrationCatalogRecord } from '../managed-products.js'
import { listInstancesVisibleToUser, mcpRoleFromRoles, resolveMcpUserAccess } from '../mcp-instances.js'
import { deriveConnectionStatus, groupConnectionsByApp } from './app-connections.js'
import { loadUnreachableAppIds } from './app-health.js'
import { presentLockedApp, STORE_CATALOG_SELECT } from './app-presenter.js'
import { SHELF_ORDER } from './app-store-list.js'
import { storeCatalogWhere } from './app-store-visibility.js'
import { loadAppClassifications } from './app-classification.js'

/**
 * Every app the store lists that is locked for the caller's organisation —
 * the instance administrator's locks and the organisation's own — read whole,
 * for Company connections' Locked apps.
 *
 * Whole, not paged, and not a filter over a page: the catalogue runs to
 * thousands of apps, but the locked ones are a handful of decisions somebody
 * made, so the database narrows to them first (`catalogLockedForOrganizationWhere`)
 * and nothing is cut. Each row says which locks hold it and which of those the
 * caller may lift, so the list and the app page's Lock read one decision.
 *
 * Who may read it is the route's call (Company connections' audience); every
 * row is still one the caller's own store would show them.
 */
export const listLockedStoreApps = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
): Promise<LockedAppListResponse> => {
  const organizationId = actorContext.tenant.organizationId
  const rows = await prisma.mcpCatalogEntry.findMany({
    // `AND`ed rather than spread: both clauses carry a top-level `OR`.
    where: { AND: [storeCatalogWhere(actorContext), catalogLockedForOrganizationWhere(organizationId)] },
    orderBy: SHELF_ORDER,
    select: STORE_CATALOG_SELECT,
  })
  const [instances, locks, unreachable, standing, classifications] = await Promise.all([
    resolveMcpUserAccess(prisma, organizationId, actorContext.actor.actorId,
      selectedTeamIdOf(actorContext.tenant), mcpRoleFromRoles(actorContext.actor.roles), actorContext).then((access) =>
      listInstancesVisibleToUser(prisma, organizationId, actorContext.actor.actorId, access)),
    loadCatalogLocks(prisma, organizationId, rows),
    loadUnreachableAppIds(prisma, rows.map((row) => row.id)),
    loadCatalogLockStanding(prisma, actorContext),
    loadAppClassifications(prisma, rows.map((row) => row.id)),
  ])
  const connections = groupConnectionsByApp(instances)

  return {
    apps: rows.map((row) => {
      const managed = isManagedIntegrationCatalogRecord(
        row,
        row.integratedProducts.map((product) => product.slug),
      )
      return presentLockedApp(row, {
        classification: classifications.get(row.id),
        connectionStatuses: (connections.get(row.id) ?? []).map((instance) =>
          deriveConnectionStatus(instance.lifecycleState),
        ),
        locks: locks.get(row.id) ?? [],
        // A product-managed app refuses every generic lifecycle control.
        lockScopes: managed ? [] : catalogLockScopes(standing, row),
        serverUnreachable: unreachable.has(row.id),
      })
    }),
  }
}
