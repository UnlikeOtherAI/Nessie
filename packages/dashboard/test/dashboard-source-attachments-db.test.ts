import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { resolveDashboardAccess } from '../src/access.js'
import { canAccessAttachment } from '../src/services/attachment-access.js'
import { canAccessDashboardSourceAttachment } from '../src/services/dashboard-attachment-access.js'
import { createDashboardMembership, resolveDashboardActor } from '../src/services/dashboard-membership.js'
import { fixture as uoaFixture } from './dashboard-authority-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const columns = [{ key: 'amount', label: 'Amount', type: 'number', nullable: false }]

const localFixture = async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: 'Source attachment test' } })
  const owner = await prisma.user.create({ data: { email: `${randomUUID()}@example.test` } })
  const viewer = await prisma.user.create({ data: { email: `${randomUUID()}@example.test` } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Private project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Selected team' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.organizationMember.createMany({ data: [owner, viewer].map(user => ({
    organizationId: organization.id, userId: user.id, role: 'member' as const,
  })) })
  await prisma.teamMember.createMany({ data: [owner, viewer].map(user => ({ teamId: team.id, userId: user.id })) })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: owner.id } })
  const dashboard = await prisma.dashboard.create({ data: { organizationId: organization.id,
    projectId: project.id, title: 'Shared results', createdBy: owner.id, createdByType: 'user' } })
  await prisma.dashboardGrant.create({ data: { organizationId: organization.id, resourceType: 'dashboard',
    resourceId: dashboard.id, subjectType: 'user', subjectId: viewer.id, level: 'view', createdBy: owner.id } })
  const source = await prisma.dashboardDataSource.create({ data: { organizationId: organization.id,
    teamId: team.id, name: 'Private source', outputColumns: columns, authorityUserId: owner.id,
    createdBy: owner.id, createdByType: 'user' } })
  const attachment = await prisma.attachment.create({ data: { organizationId: organization.id,
    uploaderId: viewer.id, kind: 'file', mime: 'application/json', filename: 'dataset.json', sizeBytes: 2n,
    storageKey: `dashboard-attachment-test/${randomUUID()}` } })
  await prisma.dashboardDataset.create({ data: { organizationId: organization.id, sourceId: source.id,
    attachmentId: attachment.id, schemaVersion: 1, rowCount: 0, byteSize: 2, fetchedAt: new Date() } })
  const reader = { organizationId: organization.id, teamId: team.id, userId: viewer.id }
  return { prisma, organization, owner, viewer, project, team, dashboard, source, attachment, reader,
    cleanup: async () => {
      await prisma.dashboardGrant.deleteMany({ where: { organizationId: organization.id } })
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [owner.id, viewer.id] } } })
      await prisma.$disconnect()
    } }
}

dbTest('dashboard view releases no source attachment; independent source grants revoke without uploader fallback', async t => {
  const f = await localFixture(); t.after(f.cleanup)
  const actor = await resolveDashboardActor(f.prisma, f.reader)
  assert.ok(actor)
  const membership = createDashboardMembership(f.prisma, { authority: { teamId: f.team.id } })
  assert.equal((await resolveDashboardAccess({ prisma: f.prisma, actor, membership,
    resource: { type: 'dashboard', id: f.dashboard.id }, capability: 'view' })).allowed, true)
  assert.equal(await canAccessAttachment(f.prisma, f.attachment, f.reader), false)
  assert.equal(await canAccessAttachment(f.prisma, f.attachment, { ...f.reader, userId: f.owner.id }), true)
  const grant = await f.prisma.dashboardGrant.create({ data: {
    organizationId: f.organization.id, resourceType: 'dashboard_source', resourceId: f.source.id,
    subjectType: 'user', subjectId: f.viewer.id, level: 'view', createdBy: f.owner.id,
  } })
  assert.equal(await canAccessAttachment(f.prisma, f.attachment, f.reader), true)
  await f.prisma.dashboardGrant.update({ where: { id: grant.id }, data: { expiresAt: new Date(0) } })
  assert.equal(await canAccessAttachment(f.prisma, f.attachment, f.reader), false)
  await f.prisma.dashboardGrant.update({ where: { id: grant.id }, data: { expiresAt: null, revokedAt: new Date() } })
  assert.equal(await canAccessAttachment(f.prisma, f.attachment, f.reader), false)
  assert.equal(await canAccessDashboardSourceAttachment(f.prisma, randomUUID(), f.reader), null)
})

dbTest('retained bytes require current selected-team membership, including for the source owner', async t => {
  const f = await localFixture(); t.after(f.cleanup)
  const owner = { ...f.reader, userId: f.owner.id }
  assert.equal(await canAccessAttachment(f.prisma, f.attachment, owner), true)
  assert.equal(await canAccessAttachment(f.prisma, f.attachment, { ...owner, teamId: randomUUID() }), false)
  await f.prisma.teamMember.delete({ where: { teamId_userId: { teamId: f.team.id, userId: f.owner.id } } })
  assert.equal(await canAccessAttachment(f.prisma, f.attachment, owner), false)
  await f.prisma.teamMember.create({ data: { teamId: f.team.id, userId: f.owner.id } })
  assert.equal(await canAccessAttachment(f.prisma, f.attachment, owner), true)
  await f.prisma.dashboardDataSource.update({ where: { id: f.source.id }, data: { archivedAt: new Date() } })
  assert.equal(await canAccessAttachment(f.prisma, f.attachment, owner), false)
  assert.equal(await canAccessAttachment(f.prisma, f.attachment, f.reader), false)
})

dbTest('static original bytes and normalized datasets retain the source basis, independent of dashboard sharing', async t => {
  const f = await localFixture(); t.after(f.cleanup)
  await f.prisma.dashboardDataSource.update({ where: { id: f.source.id }, data: { kind: 'static' } })
  const original = await f.prisma.attachment.create({ data: { organizationId: f.organization.id,
    uploaderId: f.viewer.id, kind: 'file', mime: 'text/csv', filename: 'source.csv', sizeBytes: 6n,
    storageKey: `dashboard-original-test/${randomUUID()}` } })
  await f.prisma.dashboardSourceMaterial.create({ data: {
    organizationId: f.organization.id, sourceId: f.source.id, kind: 'csv', parser: 'csv',
    contentDigest: 'fixture', provenance: {}, originalAttachmentId: original.id,
    accessBasis: [{ scopeType: 'user', scopeId: f.owner.id }],
  } })
  for (const attachment of [original, f.attachment]) {
    assert.equal(await canAccessAttachment(f.prisma, attachment, f.reader), false)
    assert.equal(await canAccessAttachment(f.prisma, attachment, { ...f.reader, userId: f.owner.id }), true)
  }
})

dbTest('source attachment reads consume the original UOA proof without membership copies', async t => {
  const f = await uoaFixture(); t.after(f.cleanup)
  const source = await f.prisma.dashboardDataSource.create({ data: { organizationId: f.organization.id,
    teamId: f.team.id, name: 'Bound source', outputColumns: columns, authorityUserId: f.user.id,
    createdBy: f.user.id, createdByType: 'user' } })
  const attachment = await f.prisma.attachment.create({ data: { organizationId: f.organization.id,
    uploaderId: f.user.id, kind: 'file', mime: 'application/json', filename: 'data.json', sizeBytes: 2n,
    storageKey: `dashboard-original-proof/${randomUUID()}` } })
  await f.prisma.dashboardDataset.create({ data: { organizationId: f.organization.id, sourceId: source.id,
    attachmentId: attachment.id, schemaVersion: 1, rowCount: 0, byteSize: 2, fetchedAt: new Date() } })
  const reader = { organizationId: f.organization.id, teamId: f.team.id, userId: f.user.id }
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.organization.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
  assert.equal(await canAccessAttachment(f.prisma, attachment, reader), false)
  assert.equal(await canAccessAttachment(f.prisma, attachment, { ...reader,
    sourceActor: JSON.parse(JSON.stringify(f.carried)) }), false)
  assert.equal(await canAccessAttachment(f.prisma, attachment, { ...reader, sourceActor: f.carried }), true)
  await f.prisma.uoaAssuranceCredential.update({ where: { id: f.proofId }, data: { revokedAt: new Date() } })
  assert.equal(await canAccessAttachment(f.prisma, attachment, { ...reader, sourceActor: f.carried }), false)
})
