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
import type { CatalogLockScope } from './mcp-catalog-effective-lock.js'
import { assertCatalogLifecycleIsUserManaged } from './managed-products.js'

/**
 * Who may lock or unlock an app for member self-service, and which lock.
 *
 * A lock reaches everyone its holder reaches, so the entry's reach decides who
 * may set which one (`mcp-catalog-effective-lock.ts` states what a lock is):
 *
 * - The entry's flag on an instance-wide entry (`organizationId: null` —
 *   every app the registry sync brings in, and the first-party ones) reaches
 *   every organisation on this Nessie, so only the instance administrator
 *   (`User.superAdmin`) sets it: `instance`.
 * - An organisation's owners and admins lock an app for their own
 *   organisation — their own entry through its flag, which reaches only them,
 *   and a shared entry through their organisation's own row: `organization`.
 *
 * The same split `canManageEntry` draws for editing an entry. Another
 * organisation's entry is never visible here at all.
 */

/** What the caller stands as, read once for every entry a surface decides about. */
export type CatalogLockStanding = {
  /** `User.superAdmin`: the administrator of this whole Nessie. */
  instanceAdministrator: boolean
  /** An owner or admin of the caller's organisation. */
  organizationAdministrator: boolean
  organizationId: string
}

export const loadCatalogLockStanding = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
): Promise<CatalogLockStanding> => ({
  instanceAdministrator: await isSuperAdminUser(prisma, actorContext),
  organizationAdministrator: isAdminActor(actorContext),
  organizationId: actorContext.tenant.organizationId,
})

/**
 * The locks this standing may set or lift on the entry, the one that reaches
 * every organisation first — the order a request that names no scope takes.
 * Empty when the caller may change none.
 */
export const catalogLockScopes = (
  standing: CatalogLockStanding,
  entry: Pick<McpCatalogEntryRow, 'organizationId'>,
): CatalogLockScope[] => {
  if (entry.organizationId === null) {
    const scopes: CatalogLockScope[] = []
    if (standing.instanceAdministrator) scopes.push('instance')
    if (standing.organizationAdministrator) scopes.push('organization')
    return scopes
  }
  return entry.organizationId === standing.organizationId && standing.organizationAdministrator
    ? ['organization']
    : []
}

/** Whether the caller may change any lock on the entry — the page's decision. */
export const canLockCatalogEntry = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  entry: Pick<McpCatalogEntryRow, 'organizationId'>,
): Promise<boolean> =>
  catalogLockScopes(await loadCatalogLockStanding(prisma, actorContext), entry).length > 0

const refusal = (
  entry: Pick<McpCatalogEntryRow, 'organizationId'>,
  requested: CatalogLockScope | undefined,
  allowed: readonly CatalogLockScope[],
): string => {
  if (requested === 'instance') {
    return entry.organizationId === null
      ? 'Only the instance administrator can lock an app for every organisation on this Nessie'
      : 'Your organisation added this app, so it can only be locked for your organisation'
  }
  if (requested === 'organization' && allowed.length > 0) {
    return 'Only organisation owners and admins can lock an app for their organisation'
  }
  return 'Only organisation owners and admins can lock or unlock apps'
}

/**
 * One organisation's own lock on a shared entry: a row written or removed,
 * never the entry's flag. Idempotent both ways — a second lock keeps the first
 * one's stamp, and unlocking what is open changes nothing.
 */
const setOrganizationLock = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  catalogEntryId: string,
  locked: boolean,
): Promise<void> => {
  const organizationId = actorContext.tenant.organizationId
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM mcp_catalog_entries WHERE id = ${catalogEntryId}::uuid FOR UPDATE`
    const entry = await tx.mcpCatalogEntry.findUnique({
      where: { id: catalogEntryId },
      select: { lockedOrganizationIds: true, organizationLockMeta: true },
    })
    if (!entry) return
    const meta = (entry.organizationLockMeta && typeof entry.organizationLockMeta === 'object' && !Array.isArray(entry.organizationLockMeta))
      ? { ...(entry.organizationLockMeta as Record<string, { lockedAt: string; lockedBy: string }>) }
      : {}
    if (locked) {
      if (entry.lockedOrganizationIds.includes(organizationId)) return
      meta[organizationId] = { lockedAt: new Date().toISOString(), lockedBy: actorContext.actor.actorId }
      await tx.mcpCatalogEntry.update({
        where: { id: catalogEntryId },
        data: {
          lockedOrganizationIds: [...entry.lockedOrganizationIds, organizationId],
          organizationLockMeta: meta,
        },
      })
      return
    }
    if (!entry.lockedOrganizationIds.includes(organizationId)) return
    delete meta[organizationId]
    await tx.mcpCatalogEntry.update({
      where: { id: catalogEntryId },
      data: {
        lockedOrganizationIds: entry.lockedOrganizationIds.filter((id) => id !== organizationId),
        organizationLockMeta: meta,
      },
    })
  })
}

/**
 * Lock or unlock an entry for member self-service. A locked entry cannot be
 * installed by members, but existing instances keep working until removed.
 *
 * `scope` names which lock to change; absent, it is the widest the caller
 * holds — the instance administrator's flag on a shared entry, as before
 * organisations could lock one for themselves. Asking for a lock the caller
 * does not hold is refused, never quietly narrowed to one they do.
 */
export const setCatalogEntryLocked = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  id: string,
  locked: boolean,
  scope?: CatalogLockScope,
): Promise<McpCatalogEntryRow | null> => {
  const existing = await getAccessibleCatalogEntry(prisma, actorContext, id)
  if (!existing) return null
  const allowed = catalogLockScopes(await loadCatalogLockStanding(prisma, actorContext), existing)
  const target = scope ?? allowed[0]
  if (target === undefined || !allowed.includes(target)) {
    throw new McpCatalogError(MCP_CATALOG_ERROR_CODES.FORBIDDEN, refusal(existing, scope, allowed))
  }
  await assertCatalogLifecycleIsUserManaged(prisma, id)
  if (target === 'organization' && existing.organizationId === null) {
    await setOrganizationLock(prisma, actorContext, existing.id, locked)
    return existing
  }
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
