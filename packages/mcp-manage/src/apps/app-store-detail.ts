import type { Prisma, PrismaClient } from '@prisma/client'
import { hasBoardSourceAdapter } from '@nessie/board-sources'
import type { AppDetailRecord, AuthorizedActionContext } from '@nessie/schemas'
import { selectedTeamIdOf } from '@nessie/team-admin'

import { loadCatalogLocks } from '../mcp-catalog-effective-lock.js'
import { catalogLockScopes, loadCatalogLockStanding } from '../mcp-catalog-locking.js'
import { listInstancesVisibleToUser, mcpRoleFromRoles, resolveMcpUserAccess } from '../mcp-instances.js'
import { isManagedIntegrationCatalogRecord } from '../managed-products.js'
import { canStartOAuthForInstance } from '../mcp-oauth-completion.js'
import { canManageEntry, isSuperAdminUser, type McpCatalogEntryRow } from '../mcp-catalog.js'
import { loadAppClassifications } from './app-classification.js'
import { isEditableCustomTransportSource } from '../mcp-catalog-transport.js'
import {
  listAgentsWithAppAccess,
  type AppAccessRegistryRow,
} from './app-agent-access.js'
import { deriveConnectionStatus, disambiguateConnectionDisplayNames, presentAppConnection } from './app-connections.js'
import {
  builtinAppsNotEnabled, builtinIntegrationPaths, loadBuiltinApps, loadBuiltinConnectionStatuses,
} from './app-builtin-integration.js'
import { canManageAppConnectionScope } from './app-connection-management.js'
import { loadUnreachableAppIds } from './app-health.js'
import {
  presentAppCapabilities,
  presentAppDetail,
  STORE_CATALOG_SELECT,
} from './app-presenter.js'
import { storeCatalogWhere } from './app-store-visibility.js'

/**
 * One app, addressed by the slug in `/admin/apps/:slug`.
 *
 * The same visibility gate as the list, so an app a caller cannot see in the
 * store is not reachable by guessing its slug either.
 */

/** Canonical lowercase-or-uppercase UUID, the shape `McpCatalogEntry.id` takes. */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * `slug` is nullable by design — a name carrying no `[a-z0-9]` character
 * slugifies to nothing, and the store migration also nulled the few slugs that
 * collided rather than aborting. Those apps are listed with `slug: null`, so
 * their cards link to `/admin/apps/<id>`; matching on the slug column alone would
 * 404 the very rows the null was supposed to keep reachable.
 *
 * The id arm is gated on the UUID shape because Postgres rejects a malformed
 * uuid comparison outright — an arbitrary slug must not become a 500.
 */
const appIdentityWhere = (
  identifier: string,
): Prisma.McpCatalogEntryWhereInput =>
  UUID_PATTERN.test(identifier)
    ? { OR: [{ slug: identifier }, { id: identifier }] }
    : { slug: identifier }

type ProjectionRow = AppAccessRegistryRow & {
  label: string
  description: string
}

/**
 * Every tool this app's connected accounts project, review state included:
 * the About tab's capabilities answer "what can this app do", which is true of a
 * projection whether or not an owner has approved it for use yet. Whether an
 * agent may *call* one is a separate question, and `listAgentsWithAppAccess`
 * is where it gets asked.
 */
const loadProjections = async (
  prisma: PrismaClient,
  organizationId: string,
  instanceIds: readonly string[],
): Promise<ProjectionRow[]> => {
  if (instanceIds.length === 0) return []
  return prisma.toolRegistryEntry.findMany({
    where: {
      organizationId,
      handlerKind: 'mcp',
      mcpInstanceId: { in: [...instanceIds] },
      enabled: true,
    },
    select: {
      description: true,
      id: true,
      inputSchema: true,
      mcpInstanceId: true,
      enabled: true,
      status: true,
      metadata: true,
      outputSchema: true,
      toolId: true,
      transportConfig: true,
      label: true,
    },
  })
}

/** The Manage doorway reads the catalogue's own owner/admin decision. */
export const canEditCustomAppTransport = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  entry: (Pick<McpCatalogEntryRow, 'ownerUserId' | 'organizationId'> & { appSource: string }) | null,
): Promise<boolean> => Boolean(
  entry && isEditableCustomTransportSource(entry)
  && await canManageEntry(prisma, actorContext, entry),
)

export const getStoreApp = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  identifier: string,
): Promise<AppDetailRecord | null> => {
  const organizationId = actorContext.tenant.organizationId
  const row = await prisma.mcpCatalogEntry.findFirst({
    // `AND`ed rather than spread: `storeCatalogWhere` already owns a top-level
    // `OR`, and merging two objects that both carry one silently drops a gate.
    where: { AND: [appIdentityWhere(identifier), storeCatalogWhere(actorContext)] },
    select: STORE_CATALOG_SELECT,
  })
  if (!row) return null

  // Narrowed after the fact rather than by a `catalogEntryId` filter, so the
  // one entitlement predicate decides which connections exist here exactly as
  // it does on the grid — the counts on the two surfaces cannot drift.
  const access = await resolveMcpUserAccess(
    prisma,
    organizationId,
    actorContext.actor.actorId,
    selectedTeamIdOf(actorContext.tenant),
    mcpRoleFromRoles(actorContext.actor.roles),
    actorContext,
  )
  const visibleInstances = await listInstancesVisibleToUser(
    prisma,
    organizationId,
    actorContext.actor.actorId,
    access,
  )
  const instances = visibleInstances.filter(
    (instance) => instance.catalogEntryId === row.id,
  )
  const builtinApps = row.distribution === 'builtin' ? await loadBuiltinApps(prisma, { id: row.id }) : []
  const [projections, unreachable, locks, standing, classifications, superuser, builtinStatuses] = await Promise.all([
    loadProjections(prisma, organizationId, instances.map((i) => i.id)),
    loadUnreachableAppIds(prisma, [row.id]),
    loadCatalogLocks(prisma, organizationId, [row]),
    loadCatalogLockStanding(prisma, actorContext),
    loadAppClassifications(prisma, [row.id]),
    isSuperAdminUser(prisma, actorContext),
    loadBuiltinConnectionStatuses(prisma, actorContext, builtinApps),
  ])
  const appName = row.displayName ?? row.label
  // A product-managed entry refuses every generic lifecycle control, the lock
  // included (`assertCatalogLifecycleIsUserManaged`), so nobody is offered it.
  const managed = isManagedIntegrationCatalogRecord(
    row,
    row.integratedProducts.map((product) => product.slug),
  )
  const customEntry = row.appSource === 'custom' || row.appSource === 'nessie'
    ? await prisma.mcpCatalogEntry.findUnique({
      select: { appSource: true, organizationId: true, ownerUserId: true },
      where: { id: row.id },
    })
    : null

  return presentAppDetail(row, {
    canCurate: superuser && !managed && row.organizationId === null && row.visibility === 'public',
    classification: classifications.get(row.id),
    canEditTransport: !managed && await canEditCustomAppTransport(prisma, actorContext, customEntry),
    // What locks it for this caller's organisation, and which of those locks
    // this caller's own control sets or lifts.
    locks: locks.get(row.id) ?? [],
    lockScopes: managed ? [] : catalogLockScopes(standing, row),
    setupSurface: boardSourceSetupSurface(row.name ?? '', row.displayName ?? row.label),
    connectionStatuses: [
      ...instances.map((instance) => deriveConnectionStatus(instance.lifecycleState)),
      ...builtinStatuses.get(row.id) ?? [],
    ],
    serverUnreachable: unreachable.has(row.id),
    integrationPath: builtinIntegrationPaths(builtinApps).get(row.id) ?? null,
    operatorNotEnabled: builtinAppsNotEnabled(builtinApps).has(row.id),
    capabilities: presentAppCapabilities(projections),
    connections: disambiguateConnectionDisplayNames(
      await Promise.all(instances.map(async (instance) => {
        const canManage = canManageAppConnectionScope(
          { access, actorContext, prisma },
          instance.scopeType,
          instance.scopeId,
        )
        const canReconnect = canStartOAuthForInstance(
          prisma,
          organizationId,
          actorContext.actor.actorId,
          instance,
          selectedTeamIdOf(actorContext.tenant),
          mcpRoleFromRoles(actorContext.actor.roles),
          actorContext,
        )
        const [canDisconnect, reconnectAllowed] = await Promise.all([canManage, canReconnect])
        return presentAppConnection(instance, appName, {
          canDisconnect,
          canReconnect: reconnectAllowed,
          canRefreshCapabilities: canDisconnect,
        })
      })),
      new Map(instances.map((instance) => [instance.id, instance.createdAt])),
    ),
    // The caller's own context, not just the tenant id: which agents this
    // names is an entitlement question, answered by the same rule
    // `GET /api/v1/agents` answers it with.
    agentsWithAccess: await listAgentsWithAppAccess(
      prisma,
      actorContext,
      instances.map(instance => instance.scopeType === 'custom'
        ? { ...instance, customAudienceAdmitted: access.customScopeIds?.includes(instance.scopeId) === true }
        : instance),
      projections,
    ),
  })
}

/**
 * Linear, Jira, Trello and GitHub are one app each with two ways in: the MCP
 * connector an agent talks to in a run, and a project board source that keeps a
 * board fresh. This answers whether the second one is available *on this
 * deployment* — the registry is the authority, not the catalogue name — so the
 * detail page offers it only when it can actually complete.
 */
const BOARD_SOURCE_SLUGS: Record<string, 'jira' | 'linear' | 'trello' | 'github'> = {
  linear: 'linear',
  atlassian: 'jira',
  jira: 'jira',
  github: 'github',
  trello: 'trello',
}

const boardSourceSetupSurface = (
  name: string,
  label: string,
): AppDetailRecord['setupSurface'] => {
  const provider = BOARD_SOURCE_SLUGS[name.toLowerCase()]
  if (!provider || !hasBoardSourceAdapter(provider)) return null
  return {
    kind: 'project_sources',
    provider,
    label: `Use ${label} as a project board source`,
  }
}
