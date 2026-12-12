import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import {
  catalogLockedForOrganizationWhere,
  catalogOpenForOrganizationWhere,
  effectiveCatalogLocks,
  loadCatalogLocks,
  matchedCatalogLockScope,
  presentAppLocks,
  presentAppLockState,
  type CatalogLockFlag,
} from '../src/index.js'

/**
 * The effective lock: an app is locked for an organisation when its own flag
 * is set or that organisation has a row of its own — and one organisation's
 * row never locks it for another.
 */

const ORG_A = '00000000-0000-4000-8000-0000000000a1'
const ORG_B = '00000000-0000-4000-8000-0000000000b1'
const ORG_C = '00000000-0000-4000-8000-0000000000c1'
const OPERATOR = '00000000-0000-4000-8000-0000000000d1'
const ADMIN_A = '00000000-0000-4000-8000-0000000000d2'
const ADMIN_B = '00000000-0000-4000-8000-0000000000d3'

const FLAG_AT = new Date('2026-09-12T10:00:00.000Z')
const ROW_AT = new Date('2026-09-20T09:30:00.000Z')

const shared = (overrides: Partial<CatalogLockFlag> = {}): CatalogLockFlag => ({
  id: 'shared',
  organizationId: null,
  locked: false,
  lockedAt: null,
  lockedBy: null,
  ...overrides,
})

const row = { lockedAt: ROW_AT, lockedBy: ADMIN_A }

test('neither the flag nor a row: open', () => {
  assert.deepEqual(effectiveCatalogLocks(shared(), null), [])
})

test('the flag on a shared app locks it for every organisation', () => {
  assert.deepEqual(
    effectiveCatalogLocks(shared({ locked: true, lockedAt: FLAG_AT, lockedBy: OPERATOR }), null),
    [{ lockedAt: FLAG_AT, lockedBy: OPERATOR, scope: 'instance' }],
  )
})

test('the flag on an organisation\'s own app locks it for that organisation', () => {
  assert.deepEqual(
    effectiveCatalogLocks(shared({ locked: true, lockedAt: FLAG_AT, lockedBy: ADMIN_A, organizationId: ORG_A }), null),
    [{ lockedAt: FLAG_AT, lockedBy: ADMIN_A, scope: 'organization' }],
  )
})

test('an organisation\'s own row locks a shared app for that organisation', () => {
  assert.deepEqual(effectiveCatalogLocks(shared(), row), [
    { lockedAt: ROW_AT, lockedBy: ADMIN_A, scope: 'organization' },
  ])
})

test('both: the lock reaching every organisation first, then the organisation\'s own', () => {
  assert.deepEqual(
    effectiveCatalogLocks(shared({ locked: true, lockedAt: FLAG_AT, lockedBy: OPERATOR }), row),
    [
      { lockedAt: FLAG_AT, lockedBy: OPERATOR, scope: 'instance' },
      { lockedAt: ROW_AT, lockedBy: ADMIN_A, scope: 'organization' },
    ],
  )
  // An organisation's own app is locked by its flag; a row beside it (no
  // writer creates one) still locks it but adds nothing to say.
  assert.deepEqual(
    effectiveCatalogLocks(shared({ locked: true, lockedAt: FLAG_AT, lockedBy: ADMIN_A, organizationId: ORG_A }), row),
    [{ lockedAt: FLAG_AT, lockedBy: ADMIN_A, scope: 'organization' }],
  )
})

type Row = { catalogEntryId: string; lockedAt: Date; lockedBy: string; organizationId: string }

/** A fake that honours the one `where` `loadCatalogLocks` sends, so a leak across tenants would show. */
const prismaWithRows = (rows: Row[]) => {
  const reads: unknown[] = []
  const prisma = {
    mcpCatalogEntry: {
      findMany: async (args: { where: { id: { in: string[] }; lockedOrganizationIds: { has: string } } }) => {
        const orgId = args.where.lockedOrganizationIds.has
        reads.push({ organizationId: orgId, ids: args.where.id.in })
        return rows
          .filter((candidate) => candidate.organizationId === orgId && args.where.id.in.includes(candidate.catalogEntryId))
          .map((candidate) => ({
            id: candidate.catalogEntryId,
            organizationLockMeta: { [orgId]: { lockedAt: candidate.lockedAt.toISOString(), lockedBy: candidate.lockedBy } },
          }))
      },
    },
  } as unknown as PrismaClient
  return { prisma, reads }
}

test('one organisation\'s row is invisible to another', async () => {
  const { prisma, reads } = prismaWithRows([
    { catalogEntryId: 'shared', lockedAt: ROW_AT, lockedBy: ADMIN_A, organizationId: ORG_A },
    { catalogEntryId: 'other', lockedAt: ROW_AT, lockedBy: ADMIN_B, organizationId: ORG_B },
  ])
  const entries = [shared(), shared({ id: 'other' })]

  const forA = await loadCatalogLocks(prisma, ORG_A, entries)
  assert.deepEqual(forA.get('shared'), [{ lockedAt: ROW_AT, lockedBy: ADMIN_A, scope: 'organization' }])
  assert.deepEqual(forA.get('other'), [])

  const forB = await loadCatalogLocks(prisma, ORG_B, entries)
  assert.deepEqual(forB.get('shared'), [])
  assert.deepEqual(forB.get('other'), [{ lockedAt: ROW_AT, lockedBy: ADMIN_B, scope: 'organization' }])

  const forC = await loadCatalogLocks(prisma, ORG_C, entries)
  assert.deepEqual([...forC.values()], [[], []])
  // Every read names the organisation it answers for.
  assert.deepEqual(reads.map((where) => (where as { organizationId: string }).organizationId), [ORG_A, ORG_B, ORG_C])

  // Nothing to decide about, nothing read.
  assert.equal((await loadCatalogLocks(prisma, ORG_A, [])).size, 0)
  assert.equal(reads.length, 3)
})

test('the flag reaches every organisation that sees the entry', async () => {
  const { prisma } = prismaWithRows([])
  const locked = shared({ locked: true, lockedAt: FLAG_AT, lockedBy: OPERATOR })
  for (const organizationId of [ORG_A, ORG_B]) {
    const locks = await loadCatalogLocks(prisma, organizationId, [locked])
    assert.deepEqual(locks.get('shared')?.map((lock) => lock.scope), ['instance'])
  }
})

test('an entry the locked clause matched is named by its flag, else by the organisation\'s row', () => {
  assert.equal(matchedCatalogLockScope({ locked: true, organizationId: null }), 'instance')
  assert.equal(matchedCatalogLockScope({ locked: true, organizationId: ORG_A }), 'organization')
  assert.equal(matchedCatalogLockScope({ locked: false, organizationId: null }), 'organization')
})

test('the database clauses say the same rule, the tenancy floor included', () => {
  assert.deepEqual(catalogLockedForOrganizationWhere(ORG_A), {
    AND: [
      { OR: [{ organizationId: null }, { organizationId: ORG_A }] },
      { OR: [{ locked: true }, { lockedOrganizationIds: { has: ORG_A } }] },
    ],
  })
  assert.deepEqual(catalogOpenForOrganizationWhere(ORG_A), {
    locked: false,
    NOT: { lockedOrganizationIds: { has: ORG_A } },
  })
})

test('the store never names the author of a lock every organisation shares', () => {
  const locks = effectiveCatalogLocks(shared({ locked: true, lockedAt: FLAG_AT, lockedBy: OPERATOR }), row)
  assert.deepEqual(presentAppLocks(locks), [
    { lockedAt: FLAG_AT.toISOString(), lockedBy: null, scope: 'instance' },
    { lockedAt: ROW_AT.toISOString(), lockedBy: ADMIN_A, scope: 'organization' },
  ])
  assert.deepEqual(presentAppLockState(locks, ['organization']), {
    canLock: true,
    locks: presentAppLocks(locks),
    lockScopes: ['organization'],
  })
  assert.equal(presentAppLockState([], []).canLock, false)
})
