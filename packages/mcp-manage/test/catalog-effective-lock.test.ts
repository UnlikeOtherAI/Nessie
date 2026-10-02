import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'

import { liveTeamAdmissionFixture } from '../../runtime/test/helpers/live-team-admission-fixture.js'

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
const TEAM_A = '00000000-0000-4000-8000-0000000000a2'
const TEAM_B = '00000000-0000-4000-8000-0000000000b2'
const OPERATOR = '00000000-0000-4000-8000-0000000000d1'
const ADMIN_A = '00000000-0000-4000-8000-0000000000d2'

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

type Row = {
  id: string
  organizationId: string | null
  teamId: string | null
  dataKind: 'TEAM_CATALOG_ENTRY' | 'PLATFORM_DESCRIPTOR'
  controlProvenanceDigest: string | null
  isolationState: 'active' | 'retired'
  visibility: 'public' | 'private'
  status: 'published' | 'draft'
  locked: boolean
  lockedAt: Date | null
  lockedBy: string | null
}

/** A fake for the row read; authority still comes through the production admission path. */
const prismaWithRows = (rows: Row[]) => {
  const reads: Array<{ where: { id: { in: string[] } } }> = []
  const prisma = {
    mcpCatalogEntry: {
      findMany: async (args: { where: { id: { in: string[] } } }) => {
        reads.push(args)
        return rows.filter((candidate) => args.where.id.in.includes(candidate.id))
      },
    },
  } as unknown as PrismaClient
  return { prisma, reads }
}

const ownedEntry = (id: string, overrides: Partial<Row> = {}): Row => ({
  id,
  organizationId: ORG_A,
  teamId: TEAM_A,
  dataKind: 'TEAM_CATALOG_ENTRY',
  controlProvenanceDigest: null,
  isolationState: 'active',
  visibility: 'private',
  status: 'published',
  locked: false,
  lockedAt: null,
  lockedBy: null,
  ...overrides,
})

test('the original Team admission scopes catalog lock reads and open or locked decisions', async () => {
  const ids = {
    locked: '00000000-0000-4000-8000-0000000000e1',
    open: '00000000-0000-4000-8000-0000000000e2',
  }
  const { prisma, reads } = prismaWithRows([
    ownedEntry(ids.locked, { locked: true, lockedAt: ROW_AT, lockedBy: ADMIN_A }),
    ownedEntry(ids.open),
  ])
  const admission = await liveTeamAdmissionFixture(false, {
    organizationId: ORG_A, teamId: TEAM_A, principalId: ADMIN_A,
  })

  await admission.run(async () => {
    const locks = await loadCatalogLocks(prisma, ORG_A, [
      shared({ id: ids.locked }), shared({ id: ids.open }),
    ])
    assert.deepEqual(locks.get(ids.locked), [
      { lockedAt: ROW_AT, lockedBy: ADMIN_A, scope: 'organization' },
    ])
    assert.deepEqual(locks.get(ids.open), [])

    assert.deepEqual(await catalogLockedForOrganizationWhere(prisma, ORG_A, [ids.locked, ids.open]), {
      id: { in: [ids.locked] },
    })
    assert.deepEqual(await catalogOpenForOrganizationWhere(prisma, ORG_A, [ids.locked, ids.open]), {
      id: { in: [ids.open] },
    })
    assert.deepEqual(await loadCatalogLocks(prisma, ORG_A, []), new Map())
  })
  assert.equal(reads.length, 3)
  assert.deepEqual(reads.map((read) => read.where.id.in), [
    [ids.locked, ids.open], [ids.locked, ids.open], [ids.locked, ids.open],
  ])
})

test('a different organization or Team cannot receive another Team\'s lock decision', async () => {
  const id = '00000000-0000-4000-8000-0000000000e3'
  const { prisma } = prismaWithRows([
    ownedEntry(id, { organizationId: ORG_B, teamId: TEAM_B, locked: true }),
  ])
  const admission = await liveTeamAdmissionFixture(false, {
    organizationId: ORG_A, teamId: TEAM_A, principalId: ADMIN_A,
  })

  await admission.run(async () => {
    await assert.rejects(loadCatalogLocks(prisma, ORG_B, [shared({ id })]), TeamScopeError)
    await assert.rejects(loadCatalogLocks(prisma, ORG_A, [shared({ id })]), TeamScopeError)
  })
})

test('the catalog lock matcher keeps instance and organization lock scopes distinct', () => {
  assert.equal(matchedCatalogLockScope({ locked: true, organizationId: null }), 'instance')
  assert.equal(matchedCatalogLockScope({ locked: true, organizationId: ORG_A }), 'organization')
  assert.equal(matchedCatalogLockScope({ locked: false, organizationId: null }), 'organization')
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
