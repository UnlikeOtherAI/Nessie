import type { Prisma, PrismaClient } from '@prisma/client'
import type { AppLockScope } from '@nessie/schemas'

/**
 * Whether an app is locked for one organisation — the one rule every install
 * gate, list filter and presenter asks, stated once so no read decides it by
 * hand.
 *
 * Two things can lock an app for an organisation:
 *
 * - the entry's own `locked` flag, which reaches everyone the entry reaches:
 *   every organisation on this Nessie for an instance-wide entry
 *   (`organizationId: null`, set by the instance administrator), the one
 *   organisation for that organisation's own entry;
 * - a `McpCatalogOrganizationLock` row, one organisation's own lock on an app
 *   every organisation shares, which reaches that organisation alone.
 *
 * An entry is locked for an organisation when the flag is set or that
 * organisation has a row. Another organisation's row never counts: every read
 * below names the organisation it answers for.
 *
 * `scope` says how far a lock reaches, which is also who may lift it:
 * `instance` for the flag on a shared entry (the instance administrator),
 * `organization` for the flag on an organisation's own entry or its row on a
 * shared one (that organisation's owners and admins).
 */

/** The wire's own vocabulary (`AppLockScopeSchema`), so the two cannot drift. */
export type CatalogLockScope = AppLockScope

export type CatalogLock = {
  scope: CatalogLockScope
  lockedAt: Date | null
  /** The acting person's user id; a name is the people read's to give. */
  lockedBy: string | null
}

/** The flag half of the rule: the entry's own lock columns and its reach. */
export type CatalogLockFlag = {
  id: string
  organizationId: string | null
  locked: boolean
  lockedAt: Date | null
  lockedBy: string | null
}

/** One organisation's row, as the reads below select it. */
export type CatalogOrganizationLockStamp = {
  lockedAt: Date
  lockedBy: string
}

/**
 * Entries locked for `organizationId`. The tenancy floor is part of the
 * answer, not the caller's to remember: another organisation's own entry
 * carries a flag that locks nothing here. Composed under `AND`, because both
 * halves are a top-level `OR` and spreading one over the other drops a gate.
 */
export const catalogLockedForOrganizationWhere = (
  organizationId: string,
): Prisma.McpCatalogEntryWhereInput => ({
  AND: [
    { OR: [{ organizationId: null }, { organizationId }] },
    {
      OR: [
        { locked: true },
        { lockedOrganizationIds: { has: organizationId } },
      ],
    },
  ],
})

/**
 * Entries a member of `organizationId` may still connect: no flag and no row
 * of theirs. Compose it under the caller's own visibility floor, as every
 * catalogue read is; on its own it never admits a locked entry.
 */
export const catalogOpenForOrganizationWhere = (
  organizationId: string,
): Prisma.McpCatalogEntryWhereInput => ({
  locked: false,
  NOT: { lockedOrganizationIds: { has: organizationId } },
})

/** How far an entry's own flag reaches: everyone the entry reaches. */
const flagScope = (entry: Pick<CatalogLockFlag, 'organizationId'>): CatalogLockScope =>
  entry.organizationId === null ? 'instance' : 'organization'

/**
 * How far the lock reaches on an entry `catalogLockedForOrganizationWhere`
 * matched: its own flag when that is set, otherwise the organisation's row.
 */
export const matchedCatalogLockScope = (
  entry: Pick<CatalogLockFlag, 'locked' | 'organizationId'>,
): CatalogLockScope => (entry.locked ? flagScope(entry) : 'organization')

/**
 * The locks in force on one entry for one organisation, the one that reaches
 * every organisation first. Empty when its members may connect it.
 *
 * At most one lock of each scope: an organisation's own entry is locked by its
 * flag, so a row beside that flag (which no writer creates) adds nothing to
 * say — it still locks, exactly as `catalogLockedForOrganizationWhere` counts
 * it.
 */
export const effectiveCatalogLocks = (
  entry: CatalogLockFlag,
  organizationLock: CatalogOrganizationLockStamp | null,
): CatalogLock[] => {
  const locks: CatalogLock[] = []
  if (entry.locked) {
    locks.push({
      scope: flagScope(entry),
      lockedAt: entry.lockedAt,
      lockedBy: entry.lockedBy,
    })
  }
  if (organizationLock && !locks.some((lock) => lock.scope === 'organization')) {
    locks.push({
      scope: 'organization',
      lockedAt: organizationLock.lockedAt,
      lockedBy: organizationLock.lockedBy,
    })
  }
  return locks
}

/**
 * The locks in force for `organizationId` on each of `entries`, keyed by entry
 * id — one read of that organisation's rows for the whole set, combined with
 * each entry's own flag.
 */
export const loadCatalogLocks = async (
  prisma: PrismaClient,
  organizationId: string,
  entries: readonly CatalogLockFlag[],
): Promise<Map<string, CatalogLock[]>> => {
  if (entries.length === 0) return new Map()
  const rows = await prisma.mcpCatalogEntry.findMany({
    where: {
      id: { in: [...new Set(entries.map((entry) => entry.id))] },
      lockedOrganizationIds: { has: organizationId },
    },
    select: { id: true, organizationLockMeta: true },
  })
  const rowByEntry = new Map<string, CatalogOrganizationLockStamp>()
  for (const row of rows) {
    const meta = (row.organizationLockMeta && typeof row.organizationLockMeta === 'object' && !Array.isArray(row.organizationLockMeta))
      ? (row.organizationLockMeta as Record<string, { lockedAt?: string; lockedBy?: string }>)[organizationId]
      : undefined
    if (meta && typeof meta.lockedAt === 'string' && typeof meta.lockedBy === 'string') {
      rowByEntry.set(row.id, { lockedAt: new Date(meta.lockedAt), lockedBy: meta.lockedBy })
    }
  }
  return new Map(
    entries.map((entry) => [entry.id, effectiveCatalogLocks(entry, rowByEntry.get(entry.id) ?? null)]),
  )
}
