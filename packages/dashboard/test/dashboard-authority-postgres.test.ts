import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { fixture } from './dashboard-authority-fixture.js'
import { createDashboardSource, probeSource, setSourceCredential, updateSourceEndpoint } from '../src/services/dashboard-sources.js'
import { resolveDashboardActor } from '../src/services/dashboard-actor.js'
import { assertDashboardSourceReadable, canReadDashboardSourceBasis } from '../src/services/dashboard-source-access.js'
import { assertDashboardAudienceForChannel } from '../src/services/dashboard-channel-audience.js'
import { createDashboard } from '../src/services/dashboards.js'
import { prepareDashboardSourceAuthority, consumeDashboardSourceAuthority } from '../src/services/dashboard-source-authority.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const policy = { deniedOrigins: [] }
const input = { name: 'Metrics', origin: 'https://metrics.test', transform: 'items',
  outputColumns: [{ key: 'value', label: 'Value', type: 'number', nullable: false }] }
const credentials = { put: async () => `secret_dashboard_${randomUUID()}`,
  delete: async () => undefined, resolve: async () => 'confidential-provider-token' }

databaseTest('a project guest may use project data while team sources stay private', async t => {
  const f = await fixture({ guest: true }); t.after(f.cleanup)
  const source = await f.prisma.dashboardDataSource.create({ data: {
    organizationId: f.organization.id, teamId: f.team.id, name: 'Team source', origin: input.origin,
    transform: input.transform, outputColumns: input.outputColumns, authorityUserId: f.user.id,
    createdByType: 'user', createdBy: f.user.id,
  } })
  await assert.rejects(assertDashboardSourceReadable(f.context, source.id), { code: 'DASHBOARD_SOURCE_NOT_FOUND' })
  assert.equal(await canReadDashboardSourceBasis(f.context, [{ scopeType: 'team', scopeId: f.team.id }]), false)
  assert.equal(await canReadDashboardSourceBasis(f.context,
    [{ scopeType: 'project', scopeId: f.project.id }]), true)
})

databaseTest('a dashboard with a team source cannot be discussed in a room shared with guests', async t => {
  const f = await fixture()
  let dashboardId: string | undefined
  let guestId: string | undefined
  t.after(async () => {
    try {
      if (dashboardId) await f.prisma.dashboard.delete({ where: { id: dashboardId } })
      if (guestId) await f.prisma.user.delete({ where: { id: guestId } })
    } finally {
      await f.cleanup()
    }
  })
  const source = await createDashboardSource(f.context, input, policy)
  const dashboard = await createDashboard(f.context, { projectId: f.project.id, title: 'Metrics' })
  dashboardId = dashboard.id
  const channel = await f.prisma.channel.findUniqueOrThrow({ where: { dashboardId: dashboard.id } })
  await f.prisma.dashboardWidget.create({ data: {
    organizationId: f.organization.id, dashboardId: dashboard.id, sourceId: source.id, kind: 'metric', spec: {},
  } })
  const present = () => assertDashboardAudienceForChannel(f.context, { dashboardId: dashboard.id, channelId: channel.id })
  await present()
  const guest = await f.prisma.user.create({ data: { uoaSub: randomUUID() } })
  guestId = guest.id
  await f.prisma.guestSetup.create({ data: { teamId: f.team.id, userId: guest.id, standingId: randomUUID() } })
  await f.prisma.projectMember.create({ data: { projectId: f.project.id, userId: guest.id } })
  await assert.rejects(present(), { code: 'DASHBOARD_SOURCE_AUDIENCE_MISMATCH' })
})

databaseTest('zero-mirror original source consumes under locks, revokes despite healthy replacement and retains data', async t => {
  const f = await fixture(); t.after(f.cleanup)
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.organization.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
  assert.equal(await resolveDashboardActor(f.prisma, { userId: f.user.id,
    organizationId: f.organization.id }), null)
  const created = await createDashboardSource(f.context, input, policy)
  const source = await f.prisma.dashboardDataSource.findUniqueOrThrow({ where: { id: created.id } })
  const prepared = await prepareDashboardSourceAuthority(f.prisma, source, { admission: f.admission })
  const requests = f.requests()
  await f.tx(tx => consumeDashboardSourceAuthority(tx, prepared))
  assert.equal(f.requests(), requests)
  await f.prisma.uoaAssuranceCredential.update({ where: { id: f.proofId }, data: { revokedAt: new Date() } })
  const replacement = (await f.replacement()).actorContext
  assert.ok(replacement, 'a healthy new login exists independently')
  const substituted = { ...prepared, actor: replacement }
  await assert.rejects(f.tx(tx => consumeDashboardSourceAuthority(tx, substituted)))
  await assert.rejects(f.tx(tx => consumeDashboardSourceAuthority(tx, { ...prepared, sourceId: randomUUID() })))
  await assert.rejects(f.tx(tx => consumeDashboardSourceAuthority(tx, prepared)))
  await assert.rejects(prepareDashboardSourceAuthority(f.prisma, source, { admission: f.admission }))
  assert.ok(await f.prisma.dashboardDataSource.findUnique({ where: { id: source.id } }))
})

databaseTest('epoch, claim, endpoint and archive fences reject late attempts and immutable source rebinding', async t => {
  const f = await fixture(); t.after(f.cleanup)
  const created = await createDashboardSource(f.context, input, policy)
  let source = await f.prisma.dashboardDataSource.findUniqueOrThrow({ where: { id: created.id } })
  const prepared = await prepareDashboardSourceAuthority(f.prisma, source, { admission: f.admission })
  const attemptId = randomUUID()
  await f.prisma.dashboardDataSource.update({ where: { id: source.id },
    data: { refreshAttemptId: attemptId, claimedAt: new Date() } })
  await assert.rejects(f.tx(tx => consumeDashboardSourceAuthority(tx, prepared, randomUUID())))
  await f.tx(tx => consumeDashboardSourceAuthority(tx, prepared, attemptId))
  await setSourceCredential(f.context, { sourceId: source.id, mode: 'bearer', plaintext: 'new-secret' }, credentials)
  await assert.rejects(f.tx(tx => consumeDashboardSourceAuthority(tx, prepared, attemptId)))
  source = await f.prisma.dashboardDataSource.findUniqueOrThrow({ where: { id: source.id } })
  const credentialEpoch = await prepareDashboardSourceAuthority(f.prisma, source, { admission: f.admission })
  await updateSourceEndpoint(f.context, { sourceId: source.id, path: '/different' }, policy, credentials)
  await assert.rejects(f.tx(tx => consumeDashboardSourceAuthority(tx, credentialEpoch)))
  assert.equal((await f.prisma.dashboardDataSource.findUniqueOrThrow({ where: { id: source.id } })).credentialRef, null)
  await assert.rejects(f.prisma.dashboardSourceAuthorityEpoch.update({
    where: { id: credentialEpoch.epochId }, data: { configurationDigest: 'changed' } }))
  await f.prisma.dashboardDataSource.update({ where: { id: source.id }, data: { archivedAt: new Date() } })
  await assert.rejects(f.tx(tx => consumeDashboardSourceAuthority(tx, credentialEpoch)))
})

databaseTest('absolute expiry and outage never reuse a saved or serialized receipt', async t => {
  const f = await fixture(); t.after(f.cleanup)
  const created = await createDashboardSource(f.context, input, policy)
  const source = await f.prisma.dashboardDataSource.findUniqueOrThrow({ where: { id: created.id } })
  const prepared = await prepareDashboardSourceAuthority(f.prisma, source, { admission: f.admission })
  await assert.rejects(f.tx(tx => consumeDashboardSourceAuthority(tx, JSON.parse(JSON.stringify(prepared)))))
  f.advance(60_001)
  await assert.rejects(f.tx(tx => consumeDashboardSourceAuthority(tx, prepared)))
  f.outage()
  await assert.rejects(prepareDashboardSourceAuthority(f.prisma, source, { admission: f.admission }))
})

databaseTest('legacy sources are held until an explicit credential-free save or fresh credential entry', async t => {
  const f = await fixture(); t.after(f.cleanup)
  const source = await f.prisma.dashboardDataSource.create({ data: {
    organizationId: f.organization.id, teamId: f.team.id, name: 'Legacy', origin: input.origin,
    transform: input.transform, outputColumns: input.outputColumns, authorityUserId: f.user.id,
    createdByType: 'user', createdBy: f.user.id } })
  await assert.rejects(prepareDashboardSourceAuthority(f.prisma, source, { admission: f.admission }))
  await createDashboardSource(f.context, { ...input, sourceId: source.id }, policy)
  const repaired = await f.prisma.dashboardDataSource.findUniqueOrThrow({ where: { id: source.id } })
  assert.ok(repaired.currentAuthorityEpochId)
  await setSourceCredential(f.context, { sourceId: source.id, mode: 'bearer', plaintext: 'fresh-value' }, credentials)
  await createDashboardSource(f.context, { ...input, sourceId: source.id }, policy)
  const held = await f.prisma.dashboardDataSource.findUniqueOrThrow({ where: { id: source.id } })
  assert.equal(held.currentAuthorityEpochId, null)
  assert.equal(held.credentialRef, null)
  const siblingProject = await f.prisma.project.create({ data: { organizationId: f.organization.id, name: 'Sibling' } })
  const sibling = await f.prisma.team.create({ data: { projectId: siblingProject.id,
    externalOrgId: f.organization.externalOrgId, externalTeamId: randomUUID(), name: null } })
  await assert.rejects(f.prisma.dashboardDataSource.update({ where: { id: source.id }, data: { teamId: sibling.id } }))
  await setSourceCredential(f.context, { sourceId: source.id, mode: 'bearer', plaintext: 'entered-again' }, credentials)
  assert.ok((await f.prisma.dashboardDataSource.findUniqueOrThrow({ where: { id: source.id } }))
    .currentAuthorityEpochId)
})

databaseTest('local mode retains its own active principal without creating a UOA epoch for static data', async t => {
  const { PrismaClient } = await import('@prisma/client')
  const { createDashboardMembership } = await import('../src/services/dashboard-membership.js')
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: 'Local dashboard' } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Local owner' } })
  t.after(async () => {
    await prisma.dashboardDataSource.updateMany({ where: { organizationId: organization.id },
      data: { currentAuthorityEpochId: null } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } }); await prisma.$disconnect()
  })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'owner' } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Local project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Local team' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'member' } })
  const actor = await resolveDashboardActor(prisma, { organizationId: organization.id, userId: user.id })
  assert.ok(actor)
  const context = { prisma, actor, membership: createDashboardMembership(prisma, { authority: { teamId: team.id } }) }
  const created = await createDashboardSource(context, input, policy)
  const source = await prisma.dashboardDataSource.findUniqueOrThrow({ where: { id: created.id } })
  const prepared = await prepareDashboardSourceAuthority(prisma, source, {})
  await prisma.$transaction(tx => consumeDashboardSourceAuthority(tx, prepared))
  await prisma.organizationMember.update({ where: { organizationId_userId: { organizationId: organization.id,
    userId: user.id } }, data: { deactivatedAt: new Date() } })
  await assert.rejects(prisma.$transaction(tx => consumeDashboardSourceAuthority(tx, prepared)))
})

databaseTest('a private work screenshot uses only its own original grant reader within the exact product scope', async t => {
  const f = await fixture(); t.after(f.cleanup)
  const { preparePrivateTicketOwnerGrant, withPrivateTicketOwnerAttachmentReader } = await import('@nessie/runtime')
  const origin = { organizationId: f.organization.id, teamId: f.team.id, userId: f.user.id,
    uoaIdentity: f.original.actionContext.uoaIdentity }
  const agent = await f.prisma.agent.create({ data: { organizationId: f.organization.id, teamId: f.team.id,
    ownerUserId: f.user.id, visibility: 'private', name: 'Product agent' } })
  const channel = await f.prisma.channel.create({ data: { organizationId: f.organization.id, teamId: f.team.id,
    projectId: f.project.id, label: 'Product room', slug: randomUUID(), type: 'standard', visibility: 'private' } })
  const thread = await f.prisma.thread.create({ data: { channelId: channel.id } })
  const task = await f.prisma.task.create({ data: { organizationId: f.organization.id, projectId: f.project.id,
    title: 'Product work', purpose: 'Test', assigneeAgentId: agent.id } })
  const work = await f.prisma.agentTicketWork.create({ data: { organizationId: f.organization.id,
    projectId: f.project.id, taskId: task.id, agentId: agent.id, threadId: thread.id, status: 'active',
    ownerOrigin: origin } })
  const attachment = await f.prisma.attachment.create({ data: { organizationId: f.organization.id,
    uploaderId: f.user.id, kind: 'image', mime: 'image/png', filename: 'screenshot.png', sizeBytes: 1n,
    storageKey: `dashboard-owner-reader/${randomUUID()}` } })
  const prepared = await preparePrivateTicketOwnerGrant(f.admission, { origin, ownerUserId: f.user.id })
  assert.ok(prepared.grant)
  const input = { workId: work.id, taskId: task.id, projectId: f.project.id, attachmentId: attachment.id,
    ownerUserId: f.user.id, organizationId: f.organization.id, teamId: f.team.id }
  let reads = 0
  const read = async (reader: typeof f.carried, id: string) => {
    reads++; assert.equal(id, attachment.id)
    assert.equal(reader.actor.actorId, f.user.id)
    return Boolean(await resolveDashboardActor(f.prisma, { userId: f.user.id,
      organizationId: f.organization.id, sourceActor: reader, teamId: f.team.id }))
  }
  assert.equal(await withPrivateTicketOwnerAttachmentReader(f.prisma, prepared.grant, input, read), true)
  for (const key of ['workId', 'taskId', 'projectId', 'attachmentId', 'ownerUserId', 'teamId'] as const) {
    assert.equal(await withPrivateTicketOwnerAttachmentReader(f.prisma, prepared.grant,
      { ...input, [key]: randomUUID() }, read), false)
  }
  assert.equal(await withPrivateTicketOwnerAttachmentReader(f.prisma,
    JSON.parse(JSON.stringify(prepared.grant)), input, read), false)
  await f.prisma.uoaAssuranceCredential.update({ where: { id: f.proofId }, data: { revokedAt: new Date() } })
  assert.equal(await withPrivateTicketOwnerAttachmentReader(f.prisma, prepared.grant, input, read), false)
  assert.equal(reads, 1)
})

databaseTest('saved probes cannot expand original projection or silently omit a missing credential', async t => {
  const f = await fixture(); t.after(f.cleanup)
  const source = await createDashboardSource(f.context, input, policy)
  await setSourceCredential(f.context, { sourceId: source.id, mode: 'bearer', plaintext: 'fresh' }, credentials)
  let decrypted = 0
  const store = { ...credentials, resolve: async () => { decrypted++; return null } }
  for (const change of [{ transform: '.' }, { path: '/other' }, { queryParams: { expanded: true } }]) {
    await assert.rejects(probeSource(f.context, { sourceId: source.id, ...change }, policy, store),
      { code: 'SOURCE_SAVE_REQUIRED' })
  }
  assert.equal(decrypted, 0)
  await assert.rejects(probeSource(f.context, { sourceId: source.id }, policy, store),
    { code: 'SOURCE_CREDENTIAL_REENTRY_REQUIRED' })
  assert.equal(decrypted, 1)
})
