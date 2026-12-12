import assert from 'node:assert/strict'
import test from 'node:test'

import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import {
  canLockCatalogEntry,
  catalogLockedForOrganizationWhere,
  catalogLockScopes,
  createCatalogEntry,
  createInstance,
  findApplicableLock,
  MCP_CATALOG_ERROR_CODES,
  MCP_INSTANCE_ERROR_CODES,
  McpCatalogError,
  McpInstanceError,
  setCatalogEntryLocked,
  type CatalogLockStanding,
  type McpCatalogEntryRow,
} from '../src/index.js'

/**
 * Admin locking: members cannot install a locked app, nor re-register its
 * endpoint under a fresh name; owners/admins are exempt. Who may set which
 * lock follows the entry's reach: the instance administrator locks an app
 * every organisation shares for all of them (its flag), an organisation's
 * owners and admins lock any app they can see for their own organisation —
 * their own entry through its flag, a shared one through a row of their own.
 */

const ORG = '00000000-0000-4000-8000-00000000000a'
const OTHER_ORG = '00000000-0000-4000-8000-00000000000b'
const MEMBER = '00000000-0000-4000-8000-0000000000c1'
const ADMIN = '00000000-0000-4000-8000-0000000000c2'
const OPERATOR = '00000000-0000-4000-8000-0000000000c3'

const actor = (userId: string, roles: string[]): AuthorizedActionContext =>
  ({
    tenant: { organizationId: ORG },
    actor: { actorId: userId, actorType: 'user', roles },
    actionContext: {},
  }) as unknown as AuthorizedActionContext

const lockedEntry = {
  id: 'entry-1',
  organizationId: ORG,
  name: 'stripe',
  label: 'Stripe',
  description: '',
  protocol: 'http',
  authMethod: 'none',
  authConfig: { method: 'none' },
  defaultTransportConfig: { transport: 'http', url: 'https://mcp.stripe.com' },
  status: 'published',
  visibility: 'public',
  locked: true,
  lockedAt: new Date(),
  lockedBy: ADMIN,
  ownerUserId: null,
} as unknown as McpCatalogEntryRow

// Every registry app is instance-wide (`organizationId: null`): one flag would
// reach every organisation, so a tenant admin's lock is a row of their own.
const sharedEntry = {
  ...lockedEntry,
  id: 'shared-entry',
  label: 'Linear',
  locked: false,
  lockedAt: null,
  lockedBy: null,
  organizationId: null,
  defaultTransportConfig: { transport: 'http', url: 'https://mcp.linear.app' },
} as unknown as McpCatalogEntryRow

type MemberRoleByUser = Record<string, 'owner' | 'admin' | 'member'>
type LockRow = { catalogEntryId: string; lockedAt: Date; lockedBy: string; organizationId: string }

const makePrisma = (options: {
  entry?: McpCatalogEntryRow
  lockedEntries?: McpCatalogEntryRow[]
  roles?: MemberRoleByUser
  rows?: LockRow[]
  superAdmins?: string[]
}) => {
  const created: Record<string, unknown>[] = []
  const updates: Record<string, unknown>[] = []
  const lockQueries: unknown[] = []
  const rows: LockRow[] = options.rows ?? []
  const roles: MemberRoleByUser = options.roles ?? { [MEMBER]: 'member', [ADMIN]: 'admin' }
  const sameRow = (row: LockRow, where: { catalogEntryId: string; organizationId: string }) =>
    row.catalogEntryId === where.catalogEntryId && row.organizationId === where.organizationId
  const prisma = {
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(prisma),
    $queryRaw: async () => [],
    // An unbound local organisation: personal scopes are checked against the local member resolver.
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    teamMember: { findMany: async () => [] },
    channelMember: { findMany: async () => [] },
    projectMember: { findMany: async () => [] },
    mcpCatalogEntry: {
      findFirst: async () => options.entry ?? lockedEntry,
      findUnique: async ({ where }: { where: { id: string } }) => {
        const matched = rows.filter((row) => row.catalogEntryId === where.id)
        return {
          ...(options.entry ?? lockedEntry),
          id: where.id,
          lockedOrganizationIds: matched.map((row) => row.organizationId),
          organizationLockMeta: Object.fromEntries(
            matched.map((row) => [row.organizationId, { lockedAt: row.lockedAt.toISOString(), lockedBy: row.lockedBy }]),
          ),
        }
      },
      findMany: async (args: { where: unknown }) => {
        lockQueries.push(args.where)
        return options.lockedEntries ?? [lockedEntry]
      },
      update: async (args: { where: { id: string }; data: Record<string, unknown> }) => {
        if ('lockedOrganizationIds' in args.data && 'organizationLockMeta' in args.data) {
          const ids = args.data.lockedOrganizationIds as string[]
          const meta = args.data.organizationLockMeta as Record<string, { lockedAt: string; lockedBy: string }>
          for (let index = rows.length - 1; index >= 0; index -= 1) {
            if (rows[index]!.catalogEntryId === args.where.id && !ids.includes(rows[index]!.organizationId)) {
              rows.splice(index, 1)
            }
          }
          for (const orgId of ids) {
            if (!rows.some((row) => sameRow(row, { catalogEntryId: args.where.id, organizationId: orgId }))) {
              const info = meta[orgId]
              rows.push({
                catalogEntryId: args.where.id,
                organizationId: orgId,
                lockedBy: info?.lockedBy ?? ADMIN,
                lockedAt: info?.lockedAt ? new Date(info.lockedAt) : new Date(),
              })
            }
          }
          return { ...(options.entry ?? lockedEntry), ...args.data }
        }
        updates.push(args.data)
        return { ...(options.entry ?? lockedEntry), ...args.data }
      },
      create: async (args: { data: Record<string, unknown> }) => {
        created.push(args.data)
        return { id: 'new-entry', ...args.data }
      },
    },
    organizationMember: {
      findUnique: async ({ where }: { where: { organizationId_userId: { userId: string } } }) => {
        const role = roles[where.organizationId_userId.userId]
        return role ? { role, deactivatedAt: null, id: 'm1' } : null
      },
    },
    user: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        ({ superAdmin: (options.superAdmins ?? []).includes(where.id), uoaSub: null }),
    },
    mcpServerInstance: {
      findMany: async () => [],
      create: async (args: { data: Record<string, unknown> }) => {
        created.push(args.data)
        return { id: 'new-instance', ...args.data }
      },
    },
  } as unknown as PrismaClient
  return { created, lockQueries, prisma, rows, updates }
}

const forbidden = (pattern: RegExp) => (error: unknown) =>
  error instanceof McpCatalogError
  && error.code === MCP_CATALOG_ERROR_CODES.FORBIDDEN
  && pattern.test(error.message)

// ─── The decision ───────────────────────────────────────────────────────────

const standing = (overrides: Partial<CatalogLockStanding>): CatalogLockStanding => ({
  instanceAdministrator: false,
  organizationAdministrator: false,
  organizationId: ORG,
  ...overrides,
})

test('which locks each actor may set, on each kind of entry', () => {
  const own = { organizationId: ORG }
  const shared = { organizationId: null }
  const foreign = { organizationId: OTHER_ORG }
  const cases: Array<[string, CatalogLockStanding, string[], string[], string[]]> = [
    // actor, standing, own entry, shared entry, another organisation's entry
    ['a member', standing({}), [], [], []],
    ['an organisation admin', standing({ organizationAdministrator: true }), ['organization'], ['organization'], []],
    ['the instance administrator', standing({ instanceAdministrator: true }), [], ['instance'], []],
    [
      'the instance administrator who is also an organisation admin',
      standing({ instanceAdministrator: true, organizationAdministrator: true }),
      ['organization'],
      ['instance', 'organization'],
      [],
    ],
  ]
  for (const [who, held, onOwn, onShared, onForeign] of cases) {
    assert.deepEqual(catalogLockScopes(held, own), onOwn, `${who} on their own entry`)
    assert.deepEqual(catalogLockScopes(held, shared), onShared, `${who} on a shared entry`)
    assert.deepEqual(catalogLockScopes(held, foreign), onForeign, `${who} on another organisation's entry`)
  }
})

test('canLockCatalogEntry reads the same decision from the live standing', async () => {
  const { prisma } = makePrisma({ superAdmins: [OPERATOR] })
  assert.equal(await canLockCatalogEntry(prisma, actor(ADMIN, ['admin']), { organizationId: ORG }), true)
  assert.equal(await canLockCatalogEntry(prisma, actor(ADMIN, ['admin']), { organizationId: null }), true)
  assert.equal(await canLockCatalogEntry(prisma, actor(MEMBER, []), { organizationId: ORG }), false)
  assert.equal(await canLockCatalogEntry(prisma, actor(MEMBER, []), { organizationId: null }), false)
  assert.equal(await canLockCatalogEntry(prisma, actor(OPERATOR, []), { organizationId: null }), true)
  assert.equal(await canLockCatalogEntry(prisma, actor(ADMIN, ['admin']), { organizationId: OTHER_ORG }), false)
})

// ─── The write ──────────────────────────────────────────────────────────────

test('a member can lock nothing', async () => {
  const { prisma, rows, updates } = makePrisma({ entry: sharedEntry })
  await assert.rejects(
    setCatalogEntryLocked(prisma, actor(MEMBER, []), 'shared-entry', true),
    forbidden(/owners and admins/),
  )
  await assert.rejects(
    setCatalogEntryLocked(prisma, actor(MEMBER, []), 'entry-1', false),
    forbidden(/owners and admins/),
  )
  assert.deepEqual(rows, [])
  assert.deepEqual(updates, [])
})

test('an organisation admin locks a shared app for their organisation alone, with a row', async () => {
  const { prisma, rows, updates } = makePrisma({ entry: sharedEntry })
  const admin = actor(ADMIN, ['admin'])
  const result = await setCatalogEntryLocked(prisma, admin, 'shared-entry', true)
  assert.equal(result?.id, 'shared-entry')
  assert.deepEqual(updates, [], 'the flag every organisation reads is untouched')
  assert.equal(rows.length, 1)
  assert.equal(rows[0]?.organizationId, ORG)
  assert.equal(rows[0]?.catalogEntryId, 'shared-entry')
  assert.equal(rows[0]?.lockedBy, ADMIN, 'the author is a user id, never a copied name')

  // Idempotent both ways.
  await setCatalogEntryLocked(prisma, admin, 'shared-entry', true, 'organization')
  assert.equal(rows.length, 1)
  await setCatalogEntryLocked(prisma, admin, 'shared-entry', false)
  assert.deepEqual(rows, [])
  await setCatalogEntryLocked(prisma, admin, 'shared-entry', false)
  assert.deepEqual(updates, [])
})

test('an organisation admin cannot set the lock every organisation shares', async () => {
  const { prisma, rows, updates } = makePrisma({ entry: sharedEntry })
  await assert.rejects(
    setCatalogEntryLocked(prisma, actor(ADMIN, ['admin']), 'shared-entry', true, 'instance'),
    forbidden(/instance administrator/),
  )
  assert.deepEqual(rows, [], 'refused, never quietly narrowed to a lock of their own')
  assert.deepEqual(updates, [])
})

test('unlocking one organisation leaves another organisation\'s own lock in place', async () => {
  const theirs: LockRow = {
    catalogEntryId: 'shared-entry',
    lockedAt: new Date(),
    lockedBy: OPERATOR,
    organizationId: OTHER_ORG,
  }
  const { prisma, rows } = makePrisma({ entry: sharedEntry, rows: [theirs] })
  await setCatalogEntryLocked(prisma, actor(ADMIN, ['admin']), 'shared-entry', true)
  await setCatalogEntryLocked(prisma, actor(ADMIN, ['admin']), 'shared-entry', false)
  assert.deepEqual(rows, [theirs])
})

test('the instance administrator locks a shared app for every organisation with its flag', async () => {
  const { prisma, rows, updates } = makePrisma({ entry: sharedEntry, superAdmins: [OPERATOR] })
  const result = await setCatalogEntryLocked(prisma, actor(OPERATOR, ['member']), 'shared-entry', true)
  assert.equal(result?.locked, true)
  assert.equal(updates.length, 1)
  assert.equal(updates[0]?.lockedBy, OPERATOR)
  assert.deepEqual(rows, [])
})

test('the instance administrator who administers an organisation may lock it for that one alone', async () => {
  const { prisma, rows, updates } = makePrisma({
    entry: sharedEntry,
    roles: { [OPERATOR]: 'owner' },
    superAdmins: [OPERATOR],
  })
  const operator = actor(OPERATOR, ['owner'])
  await setCatalogEntryLocked(prisma, operator, 'shared-entry', true, 'organization')
  assert.equal(rows.length, 1)
  assert.deepEqual(updates, [])
  // A request naming no lock takes the widest: every organisation, as before.
  await setCatalogEntryLocked(prisma, operator, 'shared-entry', true)
  assert.equal(updates.length, 1)
  assert.equal(updates[0]?.locked, true)
})

test('an organisation\'s own app is locked with its flag, which reaches only that organisation', async () => {
  const unlocked = { ...lockedEntry, locked: false, lockedAt: null, lockedBy: null } as McpCatalogEntryRow
  const { prisma, rows, updates } = makePrisma({ entry: unlocked })
  const result = await setCatalogEntryLocked(prisma, actor(ADMIN, ['admin']), 'entry-1', true)
  assert.equal(result?.locked, true)
  assert.equal(result?.lockedBy, ADMIN)
  assert.deepEqual(rows, [])
  assert.equal(updates.length, 1)
  await assert.rejects(
    setCatalogEntryLocked(prisma, actor(ADMIN, ['admin']), 'entry-1', true, 'instance'),
    forbidden(/only be locked for your organisation/),
  )
  // Idempotent when already in the requested state.
  const { prisma: again, updates: none } = makePrisma({})
  const already = await setCatalogEntryLocked(again, actor(ADMIN, ['admin']), 'entry-1', true)
  assert.equal(already?.locked, true)
  assert.deepEqual(none, [])
})

// ─── The gate ───────────────────────────────────────────────────────────────

test('the install gate asks for the lock in force for the organisation, flag or row', async () => {
  // Nothing on the entry itself: a row of this organisation's is what locks it.
  const { lockQueries, prisma } = makePrisma({ entry: sharedEntry, lockedEntries: [sharedEntry] })
  await assert.rejects(
    createInstance(prisma, actor(MEMBER, []), {
      catalogEntryId: 'shared-entry',
      scopeType: 'user',
      scopeId: MEMBER,
    }),
    (error: unknown) =>
      error instanceof McpInstanceError
      && error.code === MCP_INSTANCE_ERROR_CODES.LOCKED
      && /locked by your organisation's admins/.test(error.message),
  )
  assert.deepEqual(lockQueries, [catalogLockedForOrganizationWhere(ORG)])
})

test('createInstance refuses a member installing a locked connector', async () => {
  const { prisma } = makePrisma({})
  await assert.rejects(
    createInstance(prisma, actor(MEMBER, []), {
      catalogEntryId: 'entry-1',
      scopeType: 'user',
      scopeId: MEMBER,
    }),
    (error: unknown) =>
      error instanceof McpInstanceError
      && error.code === MCP_INSTANCE_ERROR_CODES.LOCKED,
  )
})

test('a refusal names the instance administrator\'s lock as reaching every organisation', async () => {
  const instanceLocked = { ...sharedEntry, locked: true, lockedBy: OPERATOR } as McpCatalogEntryRow
  const { prisma } = makePrisma({ entry: instanceLocked })
  await assert.rejects(
    createInstance(prisma, actor(MEMBER, []), {
      catalogEntryId: 'shared-entry',
      scopeType: 'user',
      scopeId: MEMBER,
    }),
    (error: unknown) =>
      error instanceof McpInstanceError
      && error.code === MCP_INSTANCE_ERROR_CODES.LOCKED
      && /locked for every organisation on this Nessie/.test(error.message),
  )
})

test('createInstance lets owners/admins install a locked connector', async () => {
  const { prisma, created } = makePrisma({})
  const instance = await createInstance(prisma, actor(ADMIN, ['admin']), {
    catalogEntryId: 'entry-1',
    scopeType: 'organization',
    scopeId: ORG,
  })
  assert.equal(instance.id, 'new-instance')
  assert.equal(created.length, 1)
})

test('createInstance reserves first-party DeepWater for managed provisioning', async () => {
  const deepWaterEntry = {
    ...lockedEntry,
    id: 'deep-water-entry',
    name: 'deep-water',
    organizationId: null,
    label: 'Deep Water',
    locked: false,
    defaultTransportConfig: {
      transport: 'http',
      url: 'https://example.com/v1/mcp/deepwater',
    },
    integratedProducts: [{ slug: 'deep-water' }],
  } as unknown as McpCatalogEntryRow
  const { prisma, created } = makePrisma({
    entry: deepWaterEntry,
    lockedEntries: [],
  })

  await assert.rejects(
    createInstance(prisma, actor(MEMBER, []), {
      catalogEntryId: deepWaterEntry.id,
      scopeType: 'user',
      scopeId: MEMBER,
    }),
    (error: unknown) =>
      error instanceof McpInstanceError
      && error.code === MCP_INSTANCE_ERROR_CODES.MANAGED_BY_INTEGRATION,
  )
  const provisioned = await createInstance(prisma, actor(MEMBER, []), {
    catalogEntryId: deepWaterEntry.id,
    scopeType: 'user',
    scopeId: MEMBER,
    managedProvision: true,
  })
  assert.equal(provisioned.id, 'new-instance')
  assert.equal(created.length, 1)
})

test('findApplicableLock matches the same endpoint registered under another entry', async () => {
  const { prisma } = makePrisma({})
  const lock = await findApplicableLock(
    prisma,
    ORG,
    null,
    'https://mcp.stripe.com/',
  )
  assert.equal(lock?.label, 'Stripe')
  assert.equal(lock?.scope, 'organization')
  assert.equal(await findApplicableLock(prisma, ORG, null, 'https://other.example/mcp'), null)
})

test('findApplicableLock finds an entry locked only by the organisation\'s own row', async () => {
  const { prisma } = makePrisma({ lockedEntries: [sharedEntry] })
  const lock = await findApplicableLock(prisma, ORG, sharedEntry)
  assert.deepEqual(lock, { label: 'Linear', scope: 'organization' })
  // An entry the organisation's locked set does not hold is open.
  const { prisma: open } = makePrisma({ lockedEntries: [] })
  assert.equal(await findApplicableLock(open, ORG, sharedEntry), null)
})

test('createCatalogEntry blocks members re-registering a locked endpoint', async () => {
  const { prisma } = makePrisma({})
  await assert.rejects(
    createCatalogEntry(prisma, actor(MEMBER, []), {
      name: 'stripe-again',
      label: 'Stripe again',
      protocol: 'http',
      authMethod: 'none',
      authConfig: { method: 'none' },
      defaultTransportConfig: { transport: 'http', url: 'https://mcp.stripe.com' },
    }),
    (error: unknown) =>
      error instanceof McpCatalogError
      && error.code === MCP_CATALOG_ERROR_CODES.LOCKED,
  )
})

test('createCatalogEntry lets admins register a locked endpoint', async () => {
  const { prisma, created } = makePrisma({})
  const entry = await createCatalogEntry(prisma, actor(ADMIN, ['admin']), {
    name: 'stripe-admin',
    label: 'Stripe (admin)',
    protocol: 'http',
    authMethod: 'none',
    authConfig: { method: 'none' },
    defaultTransportConfig: { transport: 'http', url: 'https://mcp.stripe.com' },
  })
  assert.equal(entry.id, 'new-entry')
  assert.equal(created.length, 1)
})
