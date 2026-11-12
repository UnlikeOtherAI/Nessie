import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createFileService, getStorage } from '@nessie/runtime'
import { DashboardPresentationSchema, WidgetDefinitionSchema } from '@nessie/schemas'
import { importStaticDashboardSource } from '../src/services/dashboard-static-source-storage.js'
import { createDashboardMembership, resolveDashboardActor } from '../src/services/dashboard-membership.js'
import { addWidget, loadWidgetProjection, loadSnapshotProjection } from '../src/services/dashboard-widgets.js'
import { freezeWidgetSnapshot, grantDashboardAccess, resolveEmbedForViewer } from '../src/services/dashboard-embeds.js'
import { listDashboardSources } from '../src/services/dashboard-sources.js'
import { listDashboardSourceNotes } from '../src/services/dashboard-static-sources.js'
import { assertDashboardSourceReadable } from '../src/services/dashboard-source-access.js'
import { canAccessAttachment } from '../src/services/attachment-access.js'
import { applyDashboardDelta } from '../src/services/dashboard-deltas.js'
import { prepareStaticSourceAuthority, consumeStaticSourceAuthority } from '../src/services/dashboard-static-authority.js'
import { dashboardTransactionContext } from '../src/services/dashboards.js'
import { DashboardAccessError } from '../src/access.js'
import { fixture as uoaFixture } from './dashboard-authority-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const createStorage = async (prisma: PrismaClient) => {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-dashboard-results-'))
  const files = createFileService({ prisma, maxUploadBytes: 256 * 1024,
    storage: getStorage({ provider: 'filesystem', localPath: directory }) })
  return { files, cleanup: () => rm(directory, { recursive: true, force: true }) }
}
const content = JSON.stringify([
  { category: 'A', value: 10, hidden: 'PRIVATE_SENTINEL', include: 'yes' },
  { category: 'A', value: 20, hidden: 'PRIVATE_SENTINEL', include: 'yes' },
  { category: 'B', value: 99, hidden: 'PRIVATE_SENTINEL', include: 'no' },
])

dbTest('private import publishes results, never raw data; filters freeze and layout grants do not grant source use', async t => {
  const prisma = new PrismaClient()
  const storage = await createStorage(prisma)
  const organization = await prisma.organization.create({ data: { name: 'Dashboard fixture' } })
  const owner = await prisma.user.create({ data: { email: `${randomUUID()}@example.test` } })
  const viewer = await prisma.user.create({ data: { email: `${randomUUID()}@example.test` } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Private project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Selected team' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.organizationMember.createMany({ data: [owner, viewer].map(user => ({
    organizationId: organization.id, userId: user.id, role: 'member',
  })) })
  await prisma.teamMember.createMany({ data: [owner, viewer].map(user => ({ teamId: team.id, userId: user.id })) })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: owner.id } })
  t.after(async () => {
    try {
      // Restore this fixture's archive before cascading its synthetic rows.
      await prisma.project.update({ where: { id: project.id }, data: { archivedAt: null } })
      await prisma.dashboardWidget.updateMany({ where: { organizationId: organization.id },
        data: { archivedProjectDatasetId: null } })
      await prisma.dashboardEmbedPlacement.deleteMany({ where: { organizationId: organization.id } })
      await prisma.dashboardWidgetSnapshot.deleteMany({ where: { organizationId: organization.id } })
      await prisma.dashboardGrant.deleteMany({ where: { organizationId: organization.id } })
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [owner.id, viewer.id] } } })
    } finally {
      await prisma.$disconnect(); await storage.cleanup()
    }
  })
  const contextFor = async (userId: string, teamId = team.id) => {
    const actor = await resolveDashboardActor(prisma, { userId, organizationId: organization.id, teamId })
    assert.ok(actor)
    return { prisma, actor, membership: createDashboardMembership(prisma, { authority: { teamId } }) }
  }
  const author = await contextFor(owner.id), reader = await contextFor(viewer.id)
  const source = await importStaticDashboardSource(author, { name: 'PRIVATE_SOURCE_NAME', format: 'json', content,
    sourceReference: 'PRIVATE_REFERENCE', canonicalUrl: 'https://private.example.test' }, storage.files)
  const dashboard = await prisma.dashboard.create({ data: { organizationId: organization.id,
    projectId: project.id, title: 'Shared result', createdBy: owner.id, createdByType: 'user',
    presentation: DashboardPresentationSchema.parse({ filters: [{ id: randomUUID(), sourceId: source.id,
      column: 'include', label: 'Selected records', values: ['yes'] }] }),
  } })
  const definition = WidgetDefinitionSchema.parse({ kind: 'bar', sourceId: source.id, schemaVersion: 1,
    presentation: { title: 'Total' }, binding: { category: 'category', series: [{ key: 'value', label: 'Value' }], limit: 1 },
  })
  const widget = await addWidget(author, { dashboardId: dashboard.id, definition })
  await grantDashboardAccess(author, { dashboardId: dashboard.id, subjectType: 'user', subjectId: viewer.id, level: 'edit' })
  const loadDataset = async (attachmentId: string) => {
    const opened = await storage.files.openStream(attachmentId, organization.id)
    assert.ok(opened)
    const chunks = []
    for await (const chunk of opened.stream) chunks.push(Buffer.from(chunk))
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  }
  const projection = await loadWidgetProjection(reader, { widgetId: widget.id, loadDataset })
  assert.deepEqual(projection.dataset?.rows, [{ category: 'A', value: 30 }])
  assert.ok(!JSON.stringify(projection).includes('PRIVATE_'))
  assert.deepEqual(await listDashboardSources(reader), [])
  assert.deepEqual(await listDashboardSourceNotes(reader, dashboard.id), [])
  await assert.rejects(assertDashboardSourceReadable(reader, source.id))
  const material = await prisma.dashboardSourceMaterial.findUniqueOrThrow({ where: { sourceId: source.id } })
  const dataset = await prisma.dashboardDataset.findFirstOrThrow({ where: { sourceId: source.id } })
  for (const id of [material.originalAttachmentId!, dataset.attachmentId]) {
    const attachment = await prisma.attachment.findUniqueOrThrow({ where: { id } })
    assert.equal(await canAccessAttachment(prisma, attachment,
      { organizationId: organization.id, teamId: team.id, userId: viewer.id }), false)
  }
  await assert.rejects(addWidget(reader, { dashboardId: dashboard.id, definition }))
  await applyDashboardDelta(reader, { dashboardId: dashboard.id, schemaVersion: 1,
    mutationId: randomUUID(), baseRevision: dashboard.revision,
    operations: [{ type: 'set_layout', layout: { lg: [], md: [], sm: [] } }] })
  const latest = await prisma.dashboard.findUniqueOrThrow({ where: { id: dashboard.id } })
  await assert.rejects(applyDashboardDelta(reader, { dashboardId: dashboard.id, schemaVersion: 1, mutationId: randomUUID(),
    baseRevision: latest.revision, operations: [{ type: 'set_presentation', presentation: { filters: [] } }] }))
  const snapshot = await freezeWidgetSnapshot(reader, { widgetId: widget.id })
  await prisma.dashboard.update({ where: { id: dashboard.id }, data: { presentation: DashboardPresentationSchema.parse({}) } })
  assert.deepEqual((await loadSnapshotProjection(reader, snapshot.id, loadDataset)).dataset?.rows, [{ category: 'A', value: 30 }])
  assert.deepEqual((await loadWidgetProjection(reader, { widgetId: widget.id, loadDataset })).dataset?.rows,
    [{ category: 'B', value: 99 }])
  for (const storageFails of [false, true]) {
    await assert.rejects(loadSnapshotProjection(reader, snapshot.id, async id => {
      const data = await loadDataset(id)
      await prisma.dashboardGrant.updateMany({ where: { organizationId: organization.id,
        resourceType: 'dashboard', resourceId: dashboard.id, subjectType: 'user', subjectId: viewer.id,
      }, data: { revokedAt: new Date() } })
      if (storageFails) throw new Error('fixture storage failure after recipient revocation')
      return data
    }), DashboardAccessError)
    await grantDashboardAccess(author, { dashboardId: dashboard.id,
      subjectType: 'user', subjectId: viewer.id, level: 'edit' })
    assert.deepEqual((await loadSnapshotProjection(reader, snapshot.id, loadDataset)).dataset?.rows,
      [{ category: 'A', value: 30 }])
  }
  assert.equal((await loadSnapshotProjection(reader, snapshot.id, async () => {
    throw new Error('fixture storage failure while still authorised')
  })).errorCode, 'DATASET_UNREADABLE')
  const placement = await prisma.dashboardEmbedPlacement.create({ data: { organizationId: organization.id,
    mode: 'static', widgetSnapshotId: snapshot.id, targetType: 'message', targetId: randomUUID(), createdBy: owner.id } })
  assert.deepEqual(await resolveEmbedForViewer(reader, { embedId: placement.id }), { visible: false })
  await assert.rejects(loadWidgetProjection(await contextFor(viewer.id, randomUUID()), { widgetId: widget.id, loadDataset }))
  await prisma.dashboardWidget.update({ where: { id: widget.id }, data: { archivedProjectDatasetId: dataset.id } })
  await prisma.project.update({ where: { id: project.id }, data: { archivedAt: new Date() } })
  assert.equal((await loadWidgetProjection(reader, { widgetId: widget.id, loadDataset })).dataset?.rows.length, 1)
  await assert.rejects(loadWidgetProjection(reader, { widgetId: widget.id, loadDataset: async id => {
    const data = await loadDataset(id)
    await prisma.dashboardDataSource.update({ where: { id: source.id }, data: { archivedAt: new Date() } })
    return data
  } }))
  await assert.rejects(loadSnapshotProjection(reader, snapshot.id, loadDataset))
})

dbTest('static original UOA authority has no copied memberships, rejects serialized proof and later login substitution', async t => {
  const f = await uoaFixture(); t.after(f.cleanup)
  const storage = await createStorage(f.prisma); t.after(storage.cleanup)
  const source = await importStaticDashboardSource(f.context, { name: 'Private import', format: 'json', content }, storage.files)
  const material = await f.prisma.dashboardSourceMaterial.findUniqueOrThrow({ where: { sourceId: source.id } })
  const prepared = await prepareStaticSourceAuthority(f.context, source, material)
  const requests = f.requests()
  await f.tx(tx => consumeStaticSourceAuthority(dashboardTransactionContext(f.context, tx), source.id, prepared))
  assert.equal(f.requests(), requests)
  await assert.rejects(f.tx(tx => consumeStaticSourceAuthority(dashboardTransactionContext(f.context, tx),
    source.id, JSON.parse(JSON.stringify(prepared)))))
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.organization.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
  await assert.rejects(f.prisma.dashboardSourceMaterial.update({ where: { id: material.id }, data: { accessBasis: [] } }))
  await f.prisma.uoaAssuranceCredential.update({ where: { id: f.proofId }, data: { revokedAt: new Date() } })
  assert.ok((await f.replacement()).actorContext)
  await assert.rejects(f.tx(tx => consumeStaticSourceAuthority(dashboardTransactionContext(f.context, tx), source.id, prepared)))
})
