import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { verifyAuditChain, writeAuditEntry } from '@nessie/db'

import { registerAuditLogRoutes } from '../src/routes/audit-log.js'
import { csvCell } from '../src/services/audit-export.js'
import { IDS, actorContext, localOwner, makeApp, seedTenants } from './conformance/harness.js'
import { TenantStore } from './conformance/tenant-store.js'

/**
 * Admin › Security's Export and Verify integrity.
 *
 * The export is every entry the list's filters match, for the caller's own
 * organisation only, as CSV a spreadsheet opens without running anything a
 * person typed; taking it is itself recorded. Verify says how many entries it
 * could not check, so "all N verified" is never a claim about entries written
 * before the hash chain existed.
 */

const entry = (overrides: Record<string, unknown>) => ({
  actorId: IDS.userA,
  actorType: 'user',
  action: 'agent.created',
  channelId: null,
  createdAt: new Date('2026-07-01T00:00:00.000Z'),
  entryHash: 'hash',
  ipAddress: null,
  metadata: null,
  organizationId: IDS.orgA,
  outcome: 'success',
  prevHash: null,
  projectId: null,
  reason: null,
  requestId: 'r1',
  resourceId: IDS.agentA,
  resourceType: 'agent',
  teamId: null,
  userAgent: null,
  ...overrides,
})

const seed = (store: TenantStore) => {
  seedTenants(store)
  store.seed('auditLog', [
    entry({ id: '10000000-0000-4000-8000-000000000001' }),
    entry({
      action: 'channel.deleted',
      id: '10000000-0000-4000-8000-000000000002',
      outcome: 'denied',
      reason: '=HYPERLINK("https://evil.test","click")',
    }),
    // Written before the chain existed: listed and exported, never verified.
    entry({ entryHash: null, metadata: { nested: [{ password: 'old fixture value' }] }, id: '10000000-0000-4000-8000-000000000003' }),
    // Another organisation's entry, which no filter may ever reach.
    entry({ id: '10000000-0000-4000-8000-000000000004', organizationId: IDS.orgB }),
  ])
}

const csvLines = (body: string) => body.split('\r\n').filter((line) => line.length > 0)

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const auditDatabase = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const otherOrganizationId = randomUUID()
  const teamId = randomUUID()
  const app = makeApp((server, deps) => registerAuditLogRoutes(server, { ...deps, prisma }),
    new TenantStore(), actorContext({ organizationId, projectId: IDS.projectA,
      roles: ['owner'], teamId, userId: IDS.userA }))
  t.after(async () => {
    await app.close()
    await prisma.organization.deleteMany({ where: { id: { in: [organizationId, otherOrganizationId] } } })
    await prisma.$disconnect()
  })
  await prisma.organization.createMany({ data: [organizationId, otherOrganizationId]
    .map(id => ({ id, name: `Audit ${id}` })) })
  return { app, prisma, organizationId, otherOrganizationId, teamId }
}

const seedDatabase = async (t: TestContext) => {
  const context = await auditDatabase(t)
  const common = { actorType: 'user' as const, actorId: IDS.userA, resourceType: 'agent', outcome: 'success' as const,
    action: 'agent.created', requestId: randomUUID(), organizationId: context.organizationId }
  const visible = await context.prisma.auditLog.create({ data: common })
  const legacy = await context.prisma.auditLog.create({ data: { ...common,
    metadata: { nested: [{ password: 'old fixture value' }] } } })
  const foreign = await context.prisma.auditLog.create({
    data: { ...common, organizationId: context.otherOrganizationId },
  })
  await context.prisma.auditLog.create({ data: { ...common, action: 'channel.deleted', outcome: 'denied',
    reason: '=HYPERLINK("https://evil.test","click")' } })
  return { ...context, visible, legacy, foreign }
}

databaseTest('the export is the caller organisation’s trail as CSV, with a header row', async (t) => {
  const { app, visible, legacy, foreign } = await seedDatabase(t)

  const res = await app.inject({ method: 'GET', url: '/api/v1/workflows/audit-log/export' })
  assert.equal(res.statusCode, 200)
  assert.match(String(res.headers['content-type']), /^text\/csv; charset=utf-8/)
  assert.match(String(res.headers['content-disposition']), /^attachment; filename="audit-log-\d{4}-\d{2}-\d{2}\.csv"$/)
  assert.equal(res.headers['cache-control'], 'no-store')

  assert.doesNotMatch(res.body, /old fixture value/)
  assert.match(res.body, /\[REDACTED\]/)
  const [header, ...rows] = csvLines(res.body)
  assert.equal(
    header,
    'created_at,actor_type,actor_id,action,outcome,reason,resource_type,resource_id,'
      + 'team_id,project_id,channel_id,request_id,ip_address,user_agent,metadata,entry_id',
  )
  const ids = rows.map((row) => row.split(',').at(-1))
  // The export's own record is written before the file streams, so it is in
  // the file too — the trail says who took it, including to whoever reads it.
  assert.ok(ids.includes(visible.id))
  assert.ok(ids.includes(legacy.id))
  assert.equal(ids.includes(foreign.id), false)
})

databaseTest('the export applies the list’s filters', async (t) => {
  const { app } = await seedDatabase(t)

  const res = await app.inject({ method: 'GET', url: '/api/v1/workflows/audit-log/export?outcome=denied' })
  assert.equal(res.statusCode, 200)
  const [, ...rows] = csvLines(res.body)
  assert.equal(rows.length, 1)
  assert.match(rows[0] ?? '', /,channel\.deleted,denied,/)
})

databaseTest('a cell a spreadsheet would run is written as text', async (t) => {
  const { app } = await seedDatabase(t)

  const res = await app.inject({ method: 'GET', url: '/api/v1/workflows/audit-log/export?outcome=denied' })
  assert.ok(res.body.includes('"\'=HYPERLINK(""https://evil.test"",""click"")"'))
})

databaseTest('team audit list, detail, summary and CSV hide private trigger rows while the full chain verifies', async (t) => {
  const { app, prisma, organizationId, teamId } = await auditDatabase(t)
  const agent = await prisma.agent.create({ data: { organizationId, name: `Audit agent ${organizationId}` } })
  const trigger = async (config: { createdByUserId?: string } = {}) => prisma.agentTrigger.create({
    data: { agentId: agent.id, type: 'scheduled', config },
  })
  const shared = await trigger()
  const owned = await trigger({ createdByUserId: IDS.userA })
  const promoted = await trigger()
  const archived = await trigger()
  const sentry = await prisma.agentTrigger.create({ data: { agentId: agent.id, type: 'webhook',
    config: { createdByUserId: IDS.userA, sentry: { organizationSlug: 'audit-fixture' } } } })
  const record = async (resourceId: string, action: string, metadata?: Record<string, string>) => {
    const requestId = randomUUID()
    await writeAuditEntry(prisma, { organizationId, teamId, actorType: 'user', actorId: IDS.userA,
      resourceType: 'agent_trigger', resourceId, action, outcome: 'success', requestId, metadata })
    return prisma.auditLog.findFirstOrThrow({ where: { organizationId, requestId } })
  }
  const sharedLegacy = await record(shared.id, 'trigger.paused')
  const ownedLegacy = await record(owned.id, 'trigger.paused')
  const ownedFormerlyTeam = await record(owned.id, 'trigger.created', { visibility: 'team' })
  const promotedLegacy = await record(promoted.id, 'trigger.paused')
  const transition = await record(promoted.id, 'trigger.updated', { visibility: 'team', triggerAuditVisibility: 'private' })
  const promotedTeam = await record(promoted.id, 'trigger.updated', { triggerAuditVisibility: 'team' })
  const archivedTeam = await record(archived.id, 'trigger.created', { visibility: 'team' })
  const archivedDeletion = await record(archived.id, 'trigger.deleted')
  const archivedUnknown = await record(randomUUID(), 'trigger.deleted')
  const sentryLegacy = await record(sentry.id, 'trigger.paused')
  await prisma.agentTrigger.delete({ where: { id: archived.id } })

  const visible = [sharedLegacy, promotedTeam, archivedTeam, archivedDeletion, sentryLegacy]
  const hidden = [ownedLegacy, ownedFormerlyTeam, promotedLegacy, transition, archivedUnknown]
  const list = await app.inject('/api/v1/workflows/audit-log?resourceType=agent_trigger')
  assert.equal(list.statusCode, 200)
  const page = list.json() as { data: Array<{ id: string }>; meta: { total: number } }
  assert.equal(page.meta.total, visible.length)
  assert.deepEqual(new Set(page.data.map(row => row.id)), new Set(visible.map(row => row.id)))
  const firstPage = (await app.inject('/api/v1/workflows/audit-log?resourceType=agent_trigger&limit=2')).json()
  const nextPage = (await app.inject(`/api/v1/workflows/audit-log?resourceType=agent_trigger&limit=2&cursor=${
    encodeURIComponent(firstPage.meta.nextCursor)}`)).json()
  assert.deepEqual([...firstPage.data, ...nextPage.data].map(row => row.id), page.data.slice(0, 4).map(row => row.id))
  const summary = await app.inject('/api/v1/workflows/audit-log/summary?groupBy=resourceType')
  assert.deepEqual(summary.json().data.entries, [{ key: 'agent_trigger', count: visible.length }])

  const csv = await app.inject('/api/v1/workflows/audit-log/export?resourceType=agent_trigger')
  assert.equal(csv.statusCode, 200)
  for (const entry of visible) {
    assert.equal((await app.inject(`/api/v1/workflows/audit-log/${entry.id}`)).statusCode, 200)
    assert.ok(csv.body.includes(entry.id))
  }
  for (const entry of hidden) {
    assert.equal((await app.inject(`/api/v1/workflows/audit-log/${entry.id}`)).statusCode, 404)
    assert.equal(csv.body.includes(entry.id), false)
  }
  const chain = await verifyAuditChain(prisma, organizationId)
  assert.equal(chain.valid, true)
  assert.equal(chain.checkedCount, visible.length + hidden.length + 1, 'the CSV export itself is also audited')
  assert.equal(await prisma.auditLog.count({ where: { organizationId, resourceType: 'agent_trigger' } }),
    visible.length + hidden.length)
})

test('taking an export is recorded, with the filters it was taken with', async () => {
  const store = new TenantStore()
  seed(store)
  const app = makeApp(registerAuditLogRoutes, store, localOwner())

  await app.inject({ method: 'GET', url: '/api/v1/workflows/audit-log/export?outcome=denied&action=channel.deleted' })
  const client = store.client as unknown as {
    auditLog: { findMany: (args: unknown) => Promise<Array<Record<string, unknown>>> }
  }
  const exported = await client.auditLog.findMany({ where: { action: 'audit.exported' } })
  assert.equal(exported.length, 1)
  assert.equal(exported[0]?.organizationId, IDS.orgA)
  assert.deepEqual(exported[0]?.metadata, {
    filters: { action: 'channel.deleted', outcome: 'denied' },
  })
  await app.close()
})

test('owners and admins may export the trail; members and viewers may not', async () => {
  for (const role of ['owner', 'admin', 'member', 'viewer']) {
  const store = new TenantStore()
  seed(store)
  const admin = actorContext({
    organizationId: IDS.orgA,
    projectId: IDS.projectA,
    roles: [role],
    teamId: IDS.teamA,
    userId: IDS.userA,
  })
  const app = makeApp(registerAuditLogRoutes, store, admin)

  const res = await app.inject({ method: 'GET', url: '/api/v1/workflows/audit-log/export' })
  assert.equal(res.statusCode, role === 'owner' || role === 'admin' ? 200 : 403)
  await app.close()
  }
})

test('an unreadable date is the caller’s error, not a 500', async () => {
  const store = new TenantStore()
  seed(store)
  const app = makeApp(registerAuditLogRoutes, store, localOwner())

  const res = await app.inject({ method: 'GET', url: '/api/v1/workflows/audit-log/export?from=banana' })
  assert.equal(res.statusCode, 400)
  await app.close()
})

databaseTest('verify counts the selected team’s entries and names a break only where that team can open it', async (t) => {
  const { app, prisma, organizationId, otherOrganizationId, teamId } = await auditDatabase(t)
  const otherTeamId = randomUUID()
  const common = { actorType: 'user' as const, actorId: IDS.userA, resourceType: 'agent', outcome: 'success' as const,
    action: 'agent.created' }
  const write = async (team: string) => {
    const requestId = randomUUID()
    await writeAuditEntry(prisma, { ...common, organizationId, teamId: team, requestId })
    return prisma.auditLog.findFirstOrThrow({ where: { organizationId, requestId } })
  }
  // Written before the chain existed: one each for this team, another team and another organisation.
  for (const [organization, team] of [
    [organizationId, teamId], [organizationId, otherTeamId], [otherOrganizationId, teamId],
  ] as const) {
    await prisma.auditLog.create({ data: { ...common, organizationId: organization, teamId: team, requestId: randomUUID() } })
  }
  const own = await write(teamId)
  await write(otherTeamId)
  const second = await write(teamId)
  const foreign = await write(otherTeamId)

  const verify = async () => (await app.inject('/api/v1/workflows/audit-log/verify')).json().data
  assert.deepEqual(await verify(), { valid: true, checkedCount: 2, unchainedCount: 1 })

  await prisma.auditLog.update({ where: { id: foreign.id }, data: { action: 'agent.deleted' } })
  assert.deepEqual(await verify(), {
    valid: false, checkedCount: 2, unchainedCount: 1, firstBreak: { reason: 'entry_hash_mismatch' },
  })

  await prisma.auditLog.update({ where: { id: second.id }, data: { action: 'agent.deleted' } })
  assert.deepEqual(await verify(), {
    valid: false, checkedCount: 1, unchainedCount: 1, firstBreak: { id: second.id, reason: 'entry_hash_mismatch' },
  })
  assert.equal((await app.inject(`/api/v1/workflows/audit-log/${own.id}`)).statusCode, 200)
})

test('a CSV cell is quoted only when it has to be', () => {
  assert.equal(csvCell(null), '')
  assert.equal(csvCell(undefined), '')
  assert.equal(csvCell('plain'), 'plain')
  assert.equal(csvCell('a,b'), '"a,b"')
  assert.equal(csvCell('say "hi"'), '"say ""hi"""')
  assert.equal(csvCell('two\nlines'), '"two\nlines"')
  assert.equal(csvCell({ key: 'value' }), '"{""key"":""value""}"')
  assert.equal(csvCell('-1'), "'-1")
  assert.equal(csvCell('@SUM(A1)'), "'@SUM(A1)")
})
