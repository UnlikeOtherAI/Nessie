import type { Prisma, PrismaClient } from '@prisma/client'
import { getOrgPolicy, TeamScopeError } from '@nessie/db'
import { freshTeamAuthority } from '@nessie/runtime'
import { z } from 'zod'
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
  lockedAt: Date | null
  lockedBy: string | null
}

type CatalogLockReader = Pick<PrismaClient, 'mcpCatalogEntry'>
const LOCK_PAGE_SIZE = 100
const metadataSelect = { id: true, organizationId: true, teamId: true, dataKind: true,
  controlProvenanceDigest: true, isolationState: true, visibility: true, status: true,
  locked: true, lockedAt: true, lockedBy: true } as const
const decisionsSchema = z.object({ decisions: z.array(z.object({
  catalogEntryId: z.string().uuid(), locked: z.boolean(),
}).strict()).min(1).max(LOCK_PAGE_SIZE) }).strict()

const requireOriginalOrganization = async (organizationId: string) => {
  const original = await freshTeamAuthority()
  if (original.scope.organizationId !== organizationId) throw new TeamScopeError()
  return original
}

/** Only admitted rows and the fixed original-org decision can produce an effective lock. */
const readOriginalCatalogLocks = async (
  prisma: CatalogLockReader, organizationId: string, ids: readonly string[],
): Promise<Map<string, CatalogLock[]>> => {
  const original = await requireOriginalOrganization(organizationId)
  const unique = [...new Set(ids)]
  const result = new Map<string, CatalogLock[]>()
  for (let offset = 0; offset < unique.length; offset += LOCK_PAGE_SIZE) {
    const pageIds = unique.slice(offset, offset + LOCK_PAGE_SIZE)
    const rows = await prisma.mcpCatalogEntry.findMany({ where: { id: { in: pageIds } }, select: metadataSelect })
    await requireOriginalOrganization(organizationId)
    if (rows.length !== pageIds.length) throw new TeamScopeError('An original catalogue decision is unavailable.')
    const publicIds: string[] = []
    for (const row of rows) {
      if (row.isolationState !== 'active') throw new TeamScopeError()
      if (row.dataKind === 'PLATFORM_DESCRIPTOR' && row.organizationId === null && row.teamId === null
        && row.visibility === 'public' && row.status === 'published'
        && /^[0-9a-f]{64}$/.test(row.controlProvenanceDigest ?? '')) {
        publicIds.push(row.id)
      } else if (row.dataKind !== 'TEAM_CATALOG_ENTRY' || row.organizationId !== organizationId
        || row.teamId !== original.scope.teamId) throw new TeamScopeError()
      result.set(row.id, effectiveCatalogLocks({ ...row,
        lockedBy: row.organizationId === null ? null : row.lockedBy }, null))
    }
    if (publicIds.length === 0) continue
    const current = await requireOriginalOrganization(organizationId)
    const projection = decisionsSchema.parse(await getOrgPolicy().getEffectiveOrgPolicy(current.control,
      { purpose: 'catalog_restrictions', catalogEntryIds: publicIds }))
    await requireOriginalOrganization(organizationId)
    const decisions = new Map(projection.decisions.map((decision) => [decision.catalogEntryId, decision.locked]))
    if (decisions.size !== publicIds.length || projection.decisions.length !== publicIds.length
      || publicIds.some((id) => !decisions.has(id))) throw new TeamScopeError()
    for (const id of publicIds) {
      if (decisions.get(id)) result.set(id, [...result.get(id)!,
        { scope: 'organization', lockedAt: null, lockedBy: null }])
    }
  }
  await requireOriginalOrganization(organizationId)
  return result
}

/** Bounded metadata pages; no protected policy relation is joined into serving content. */
const catalogIdsForDecision = async (
  prisma: CatalogLockReader, organizationId: string,
): Promise<string[]> => {
  const original = await requireOriginalOrganization(organizationId)
  const ids: string[] = []
  let lastId: string | null = null
  for (;;) {
    const rows: Array<{ id: string }> = await prisma.mcpCatalogEntry.findMany({
      where: { isolationState: 'active', ...(lastId ? { id: { gt: lastId } } : {}), OR: [
        { organizationId, teamId: original.scope.teamId, dataKind: 'TEAM_CATALOG_ENTRY' },
        { organizationId: null, teamId: null, dataKind: 'PLATFORM_DESCRIPTOR', visibility: 'public',
          status: 'published', controlProvenanceDigest: { not: null } },
      ] },
      orderBy: { id: 'asc' }, take: LOCK_PAGE_SIZE, select: { id: true },
    })
    await requireOriginalOrganization(organizationId)
    ids.push(...rows.map((row) => row.id))
    if (rows.length < LOCK_PAGE_SIZE) return ids
    lastId = rows.at(-1)!.id
  }
}

const originalLockPredicate = async (
  prisma: CatalogLockReader, organizationId: string, locked: boolean, candidateIds?: readonly string[],
): Promise<Prisma.McpCatalogEntryWhereInput> => {
  const ids = candidateIds ?? await catalogIdsForDecision(prisma, organizationId)
  const decisions = await readOriginalCatalogLocks(prisma, organizationId, ids)
  return { id: { in: [...decisions].filter(([, locks]) => (locks.length > 0) === locked).map(([id]) => id) } }
}

export const catalogLockedForOrganizationWhere = (
  prisma: CatalogLockReader, organizationId: string, candidateIds?: readonly string[],
): Promise<Prisma.McpCatalogEntryWhereInput> => originalLockPredicate(prisma, organizationId, true, candidateIds)

export const catalogOpenForOrganizationWhere = (
  prisma: CatalogLockReader, organizationId: string, candidateIds?: readonly string[],
): Promise<Prisma.McpCatalogEntryWhereInput> => originalLockPredicate(prisma, organizationId, false, candidateIds)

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
  prisma: CatalogLockReader,
  organizationId: string,
  entries: readonly CatalogLockFlag[],
): Promise<Map<string, CatalogLock[]>> =>
  readOriginalCatalogLocks(prisma, organizationId, entries.map((entry) => entry.id))
