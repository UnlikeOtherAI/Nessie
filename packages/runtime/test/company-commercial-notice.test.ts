import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient, Prisma } from '@prisma/client'
import { canReadCommercialNotices, commercialNoticeMetadataWhere } from '../src/commercial-notice-access.js'
import type { UoaLiveEntitlementsPrisma } from '../src/uoa-live-entitlements.js'

const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
const settings = { authBaseUrl: 'https://authority.example.test', clientSecret: 'synthetic',
  configUrl: 'https://product.example.test/config', kid: 'test', sourceDomain: 'product.example.test',
  privateKeyPem: pair.privateKey.export({ type: 'pkcs1', format: 'pem' }).toString() }
const reader = { organizationId: 'local-company', userId: 'local-person', uoaIdentity: {
  organizationId: 'company', teamId: 'team', subject: 'person', tokenVersion: 7,
} }
const prisma = {
  organization: { findUnique: async () => ({ externalOrgId: 'company' }) },
  organizationMember: { findFirst: async () => ({ id: 'reference' }) },
  productAccountLink: { findUnique: async () => ({ activeOrgId: 'company', activeTeamId: 'team',
    status: 'linked', uoaSub: 'person', uoaTokenVersion: 7 }) },
  team: { findMany: async () => [{ id: 'local-team' }] },
} as unknown as UoaLiveEntitlementsPrisma

test('commercial notification reads recheck current company owner/admin role, never a previous delivery or team role', async () => {
  let role = 'owner'
  let calls = 0
  const deps = { settings, resolveHost: async () => ['8.8.8.8'], fetchImpl: (async () => {
    calls += 1
    return new Response(JSON.stringify({ org: { org_id: 'company', org_role: role, teams: ['team'],
      team_roles: { team: 'admin' } } }), { status: 200 })
  }) as never }
  assert.ok(await canReadCommercialNotices(prisma, reader, deps))
  role = 'member'
  assert.equal(await canReadCommercialNotices(prisma, reader, deps), false)
  role = 'admin'
  assert.ok(await canReadCommercialNotices(prisma, reader, deps))
  assert.equal(calls, 3, 'No delivery-time or durable role cache authorizes subsequent reads.')
  assert.equal(await canReadCommercialNotices(prisma, reader, { ...deps,
    fetchImpl: (async () => { throw new Error('synthetic unavailable authority') }) as never }), false)
})

const databaseTest = process.env.DATABASE_URL ? test : test.skip
databaseTest('incident metadata filter preserves ordinary credit attention and SQL/JSON null rows', async () => {
  const db = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  try {
    await db.organization.create({ data: { id: organizationId, name: 'Private notice filter' } })
    const project = await db.project.create({ data: { organizationId, name: 'Notice fixture' } })
    const team = await db.team.create({ data: { projectId: project.id, name: 'Notice fixture' } })
    // This is an unbound native test principal, not a persisted UOA profile.
    await db.user.create({ data: { id: userId, email: `${userId}@example.test`, displayName: 'Native fixture' } })
    const common = { organizationId, userId, billingTeamId: team.id, kind: 'billing_attention' as const }
    await db.userAlert.createMany({ data: [
      { ...common, eventKey: 'incident', metadata: { commercialNotice: { version: 1, stage: 'initial' } } },
      { ...common, eventKey: 'generic', metadata: { kind: 'credits_exhausted' } },
      { ...common, eventKey: 'sql-null', metadata: Prisma.DbNull },
      { ...common, eventKey: 'json-null', metadata: Prisma.JsonNull },
    ] })
    const visible = await db.userAlert.findMany({ where: { organizationId, userId,
      ...commercialNoticeMetadataWhere(false) }, select: { eventKey: true } })
    assert.deepEqual(visible.map(row => row.eventKey).sort(), ['generic', 'json-null', 'sql-null'])
    assert.equal(await db.userAlert.count({ where: { organizationId, userId,
      ...commercialNoticeMetadataWhere(true) } }), 4)
  } finally {
    await db.organization.deleteMany({ where: { id: organizationId } })
    await db.user.deleteMany({ where: { id: userId } })
    await db.$disconnect()
  }
})
