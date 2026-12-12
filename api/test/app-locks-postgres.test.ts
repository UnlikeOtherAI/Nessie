import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import {
  AppDetailRecordSchema,
  isAdminActor,
  LockedAppListResponseSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import Fastify, { type FastifyInstance } from 'fastify'

import { sendApiError } from '../src/lib/api.js'
import { registerAppRoutes } from '../src/sections/integrations/routes/apps.js'
import { registerMcpCatalogRoutes } from '../src/sections/integrations/routes/mcp/catalog.js'
import { registerMcpInstanceRoutes } from '../src/sections/integrations/routes/mcp/instances.js'
import type { McpSubRegistrarContext } from '../src/sections/integrations/routes/mcp/shared.js'
import type { RouteDeps } from '../src/routes/types.js'

// Per-organisation app locks against a real database: an organisation admin
// locks an app every organisation shares for their own organisation with a
// row, the instance administrator for all of them with the entry's flag; the
// locked-apps read lists both for the caller's organisation and nobody
// else's; and a member's install of a row-locked app is refused exactly as a
// flag-locked one is, while another organisation's members are untouched.

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Person = 'admin' | 'member' | 'operator' | 'otherAdmin' | 'otherMember'
type Reply = { data?: unknown; error?: { code: string; message?: string } }

type Harness = {
  app: FastifyInstance
  as: (person: Person) => void
  close: () => Promise<void>
  entries: { flag: string; open: string; own: string; row: string }
  organizations: { mine: string; other: string }
  slugs: { flag: string; open: string; own: string; row: string }
  suffix: string
  users: Record<Person, string>
}

const createHarness = async (prisma: PrismaClient): Promise<Harness> => {
  // Letters only, so the store's full-text search reads it as one word.
  const suffix = randomUUID().slice(0, 8).replace(/[0-9]/g, (digit) => 'ghijklmnop'[Number(digit)]!)
  const people: Person[] = ['admin', 'member', 'operator', 'otherAdmin', 'otherMember']
  const created = await Promise.all(people.map((person) => prisma.user.create({
    data: {
      displayName: `${person} ${suffix}`,
      email: `app-locks-${person}-${suffix}@example.test`,
      superAdmin: person === 'operator',
    },
  })))
  const users = Object.fromEntries(people.map((person, index) => [person, created[index]!.id])) as Record<Person, string>
  const [mine, other] = await Promise.all([
    prisma.organization.create({ data: { name: `app-locks-${suffix}` } }),
    prisma.organization.create({ data: { name: `app-locks-other-${suffix}` } }),
  ])
  // The instance administrator is an ordinary member of the first
  // organisation: their standing is the user row's, not an organisation role.
  const seats: Record<Person, { organizationId: string; role: 'admin' | 'member' }> = {
    admin: { organizationId: mine.id, role: 'admin' },
    member: { organizationId: mine.id, role: 'member' },
    operator: { organizationId: mine.id, role: 'member' },
    otherAdmin: { organizationId: other.id, role: 'admin' },
    otherMember: { organizationId: other.id, role: 'member' },
  }
  await prisma.organizationMember.createMany({
    data: people.map((person) => ({ ...seats[person], userId: users[person] })),
  })

  // Apps every organisation shares, plus one the first organisation added.
  // Each has an endpoint of its own, so no lock reaches another through the
  // endpoint match, and a public address literal, so nothing is resolved.
  const app = async (key: string, organizationId: string | null) => prisma.mcpCatalogEntry.create({
    data: {
      authConfig: { method: 'none' },
      authMethod: 'none',
      createdBy: users.operator,
      defaultTransportConfig: { transport: 'http', url: `https://93.184.216.34/mcp/${suffix}/${key}` },
      description: `Locking ${key}`,
      label: `Locksmith ${key} ${suffix}`,
      moderationState: 'approved',
      name: `locksmith-${key}-${suffix}`,
      organizationId,
      protocol: 'http',
      slug: `locksmith-${key}-${suffix}`,
      status: 'published',
      trustLevel: 'verified',
      visibility: 'public',
    },
  })
  const [row, flag, open, own] = await Promise.all([
    app('row', null),
    app('flag', null),
    app('open', null),
    app('own', mine.id),
  ])

  let current: Person = 'member'
  const actor = (): AuthorizedActionContext => ({
    actionContext: { requestId: randomUUID() },
    actor: { actorId: users[current], actorType: 'user', roles: [seats[current].role] },
    tenant: { organizationId: seats[current].organizationId },
  }) as unknown as AuthorizedActionContext
  const requireActorContext = () => actor()

  const server = Fastify()
  const mcp = {
    mcpSecretStore: {} as never,
    oauthSecretStore: {} as never,
    prisma,
    requireActorContext,
    requireOwner: () => false,
    secretResolver: {} as never,
  } as unknown as McpSubRegistrarContext
  await server.register(async (scoped) => {
    registerAppRoutes(scoped, {
      fileService: {} as never,
      prisma,
      requireActorContext,
      requireOrgAdmin: (context: AuthorizedActionContext, reply: Parameters<typeof sendApiError>[0]) => {
        if (isAdminActor(context)) return true
        sendApiError(reply, 403, 'FORBIDDEN', 'Owner or admin access required')
        return false
      },
    } as unknown as RouteDeps)
    registerMcpCatalogRoutes(scoped, mcp)
    registerMcpInstanceRoutes(scoped, mcp)
  }, { prefix: '/api/v1/integrations' })
  await server.ready()

  const entries = { flag: flag.id, open: open.id, own: own.id, row: row.id }
  return {
    app: server,
    as: (person) => { current = person },
    close: async () => {
      await server.close()
      // Instances and lock rows go with their organisation; the shared apps
      // are this suite's own rows, removed by id.
      await prisma.organization.deleteMany({ where: { id: { in: [mine.id, other.id] } } })
      await prisma.mcpCatalogEntry.deleteMany({ where: { id: { in: Object.values(entries) } } })
      await prisma.user.deleteMany({ where: { id: { in: Object.values(users) } } })
    },
    entries,
    organizations: { mine: mine.id, other: other.id },
    slugs: { flag: flag.slug!, open: open.slug!, own: own.slug!, row: row.slug! },
    suffix,
    users,
  }
}

const call = async (h: Harness, method: 'GET' | 'POST', url: string, payload?: object) => {
  const response = await h.app.inject({ method, payload, url })
  return { body: JSON.parse(response.body || '{}') as Reply, status: response.statusCode }
}

const lockedApps = async (h: Harness) => {
  const { body, status } = await call(h, 'GET', '/api/v1/integrations/apps?locked=true')
  assert.equal(status, 200)
  const { apps } = LockedAppListResponseSchema.parse(body.data)
  // The database is shared: only this suite's own apps are this suite's business.
  return new Map(apps.filter((app) => app.name.endsWith(h.suffix)).map((app) => [app.id, app]))
}

runDatabaseTest('an organisation admin locks a shared app for their organisation; a member cannot', async (t) => {
  const prisma = new PrismaClient()
  const h = await createHarness(prisma)
  t.after(async () => {
    await h.close()
    await prisma.$disconnect()
  })

  h.as('member')
  const refused = await call(h, 'POST', `/api/v1/integrations/mcp/catalog/${h.entries.row}/lock`, {})
  assert.equal(refused.status, 403)
  assert.equal(refused.body.error?.code, 'MCP_CATALOG_ENTRY_FORBIDDEN')
  assert.equal(await prisma.mcpCatalogOrganizationLock.count({ where: { catalogEntryId: h.entries.row } }), 0)

  h.as('admin')
  const locked = await call(h, 'POST', `/api/v1/integrations/mcp/catalog/${h.entries.row}/lock`, { scope: 'organization' })
  assert.equal(locked.status, 200)
  assert.equal((locked.body.data as { locked: boolean }).locked, true, 'the response is the lock in force for the caller')
  assert.equal((locked.body.data as { lockScope: string }).lockScope, 'organization')
  const rows = await prisma.mcpCatalogOrganizationLock.findMany({ where: { catalogEntryId: h.entries.row } })
  assert.equal(rows.length, 1)
  assert.equal(rows[0]?.organizationId, h.organizations.mine)
  assert.equal(rows[0]?.lockedBy, h.users.admin)
  const entry = await prisma.mcpCatalogEntry.findUniqueOrThrow({ where: { id: h.entries.row } })
  assert.equal(entry.locked, false, 'the flag every organisation reads is untouched')

  // The lock every organisation shares stays the instance administrator's.
  const wider = await call(h, 'POST', `/api/v1/integrations/mcp/catalog/${h.entries.row}/lock`, { scope: 'instance' })
  assert.equal(wider.status, 403)
  assert.match(wider.body.error?.message ?? '', /instance administrator/)
  const bad = await call(h, 'POST', `/api/v1/integrations/mcp/catalog/${h.entries.row}/lock`, { scope: 'everyone' })
  assert.equal(bad.status, 400)

  // The app page says what holds it and which lock the admin may change.
  const detail = await call(h, 'GET', `/api/v1/integrations/apps/${h.slugs.row}`)
  assert.equal(detail.status, 200)
  const page = AppDetailRecordSchema.parse(detail.body.data)
  assert.equal(page.locked, true)
  assert.equal(page.canLock, true)
  assert.deepEqual(page.lockScopes, ['organization'])
  assert.deepEqual(page.locks.map((lock) => [lock.scope, lock.lockedBy]), [['organization', h.users.admin]])

  const unlocked = await call(h, 'POST', `/api/v1/integrations/mcp/catalog/${h.entries.row}/unlock`, {})
  assert.equal(unlocked.status, 200)
  assert.equal((unlocked.body.data as { locked: boolean }).locked, false)
  assert.equal(await prisma.mcpCatalogOrganizationLock.count({ where: { catalogEntryId: h.entries.row } }), 0)
})

runDatabaseTest('the locked-apps read lists flag and row locks for the caller\'s organisation only', async (t) => {
  const prisma = new PrismaClient()
  const h = await createHarness(prisma)
  t.after(async () => {
    await h.close()
    await prisma.$disconnect()
  })

  h.as('operator')
  const instance = await call(h, 'POST', `/api/v1/integrations/mcp/catalog/${h.entries.flag}/lock`, {})
  assert.equal(instance.status, 200)
  assert.equal((instance.body.data as { lockScope: string }).lockScope, 'instance')
  h.as('admin')
  assert.equal((await call(h, 'POST', `/api/v1/integrations/mcp/catalog/${h.entries.row}/lock`, {})).status, 200)
  assert.equal((await call(h, 'POST', `/api/v1/integrations/mcp/catalog/${h.entries.own}/lock`, {})).status, 200)
  h.as('otherAdmin')
  assert.equal((await call(h, 'POST', `/api/v1/integrations/mcp/catalog/${h.entries.open}/lock`, {})).status, 200)

  h.as('admin')
  const mine = await lockedApps(h)
  assert.deepEqual(
    new Set(mine.keys()),
    new Set([h.entries.flag, h.entries.row, h.entries.own]),
    'another organisation\'s own lock is not this one\'s',
  )
  assert.deepEqual(mine.get(h.entries.flag)?.locks.map((lock) => [lock.scope, lock.lockedBy]), [['instance', null]])
  assert.deepEqual(mine.get(h.entries.flag)?.lockScopes, ['organization'])
  assert.deepEqual(mine.get(h.entries.row)?.locks.map((lock) => [lock.scope, lock.lockedBy]), [
    ['organization', h.users.admin],
  ])
  assert.deepEqual(mine.get(h.entries.own)?.locks.map((lock) => lock.scope), ['organization'])
  for (const app of mine.values()) assert.equal(app.locked, true)

  h.as('otherAdmin')
  const theirs = await lockedApps(h)
  assert.deepEqual(new Set(theirs.keys()), new Set([h.entries.flag, h.entries.open]))

  // The same answer everywhere the lock is read: the catalogue list and a card.
  h.as('member')
  const listed = await call(h, 'GET', `/api/v1/integrations/apps?query=${h.suffix}`)
  assert.equal(listed.status, 200)
  const cards = new Map(
    ((listed.body.data as { apps: Array<{ id: string; locked: boolean }> }).apps).map((app) => [app.id, app.locked]),
  )
  assert.equal(cards.get(h.entries.row), true)
  assert.equal(cards.get(h.entries.flag), true)
  assert.equal(cards.get(h.entries.open), false, 'locked for the other organisation only')

  // Company connections' audience, and the read taken whole.
  const member = await call(h, 'GET', '/api/v1/integrations/apps?locked=true')
  assert.equal(member.status, 403)
  h.as('admin')
  const narrowed = await call(h, 'GET', '/api/v1/integrations/apps?locked=true&query=locksmith')
  assert.equal(narrowed.status, 400)
})

runDatabaseTest('a member\'s install of a row-locked app is refused as a flag-locked one is', async (t) => {
  const prisma = new PrismaClient()
  const h = await createHarness(prisma)
  t.after(async () => {
    await h.close()
    await prisma.$disconnect()
  })

  h.as('admin')
  assert.equal((await call(h, 'POST', `/api/v1/integrations/mcp/catalog/${h.entries.row}/lock`, {})).status, 200)
  h.as('operator')
  assert.equal((await call(h, 'POST', `/api/v1/integrations/mcp/catalog/${h.entries.flag}/lock`, {})).status, 200)

  const install = async (person: Person, catalogEntryId: string) => {
    h.as(person)
    return call(h, 'POST', '/api/v1/integrations/mcp/instances', {
      catalogEntryId,
      scopeId: h.users[person],
      scopeType: 'user',
    })
  }
  for (const catalogEntryId of [h.entries.row, h.entries.flag]) {
    const refused = await install('member', catalogEntryId)
    assert.equal(refused.status, 403)
    assert.equal(refused.body.error?.code, 'MCP_INSTANCE_LOCKED')
  }
  assert.match((await install('member', h.entries.row)).body.error?.message ?? '', /your organisation's admins/)
  assert.match((await install('member', h.entries.flag)).body.error?.message ?? '', /every organisation/)

  // The first organisation's row is its own: the other one's members still connect it.
  const elsewhere = await install('otherMember', h.entries.row)
  assert.equal(elsewhere.status, 201)
  // And the flag reaches them too.
  assert.equal((await install('otherMember', h.entries.flag)).body.error?.code, 'MCP_INSTANCE_LOCKED')
})
