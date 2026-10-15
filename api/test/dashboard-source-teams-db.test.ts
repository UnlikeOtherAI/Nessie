import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  assertDashboardSourceReadable, assertDashboardSourcesFitAudience, createDashboardMembership,
  createDashboardSource, listDashboardSources, probeSource, setSourceCredential, updateSourceEndpoint,
  applyDashboardDelta, getDashboardWithWidgets, listDashboardsForActor, listDashboardVersions, loadWidgetProjection,
  canReadDashboardConversation, ensureDashboardConversation, canAccessAttachment,
  type DashboardContext,
} from '@nessie/dashboard'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const columns = [{ key: 'value', label: 'Value', type: 'number', nullable: false }]
const policy = { deniedOrigins: [] }

dbTest('source ownership contains registry, credentials, bindings and material provenance in the selected team', async () => {
  // Transactional source checks must work without a spare root connection.
  const databaseUrl = new URL(process.env.DATABASE_URL!)
  databaseUrl.searchParams.set('connection_limit', '1')
  const prisma = new PrismaClient({ datasourceUrl: databaseUrl.toString() })
  const organizationId = randomUUID()
  const userId = randomUUID()
  const colleagueId = randomUUID()
  try {
    await prisma.organization.create({ data: { id: organizationId, name: organizationId } })
    await prisma.user.createMany({ data: [userId, colleagueId].map((id) => ({
      id, email: `${id}@source-teams.test`, displayName: id,
    })) })
    await prisma.organizationMember.createMany({ data: [userId, colleagueId].map((id) => ({
      organizationId, userId: id, role: 'admin',
    })) })
    const projects = await Promise.all(['A', 'B'].map(async (name) => {
      const project = await prisma.project.create({ data: { organizationId, name } })
      const team = await prisma.team.create({ data: { projectId: project.id, name } })
      await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
      return { project, team }
    }))
    const a = projects[0]!
    const b = projects[1]!
    const contextFor = (teamId: string | null, actorId = userId): DashboardContext => ({
      prisma, actor: { organizationId, userId: actorId, role: 'admin' },
      membership: createDashboardMembership(prisma, { authority: { teamId } }),
    })
    const context = contextFor(a.team.id)
    const other = contextFor(b.team.id)
    const input = { name: 'Weekly deliveries', origin: 'https://example.com', transform: 'rows', outputColumns: columns }
    const source = await createDashboardSource(context, input, policy)
    assert.equal(source.teamId, a.team.id)
    const otherSource = await createDashboardSource(other, input, policy)
    assert.equal(otherSource.teamId, b.team.id, 'names are independent within teams')
    assert.deepEqual((await listDashboardSources(context)).map((entry) => entry.id), [source.id])
    let credentialCalls = 0
    const credentials = {
      put: async () => { credentialCalls += 1; return 'secret_dashboard_fixture' },
      resolve: async () => { credentialCalls += 1; return 'fixture' },
      delete: async () => { credentialCalls += 1 },
    }
    await assert.rejects(() => probeSource(other, { sourceId: source.id }, policy, credentials))
    await assert.rejects(() => setSourceCredential(other, {
      sourceId: source.id, mode: 'bearer', plaintext: 'fixture',
    }, credentials))
    await assert.rejects(() => updateSourceEndpoint(other, {
      sourceId: source.id, origin: 'https://other.example.com',
    }, policy, credentials))
    assert.equal(credentialCalls, 0, 'cross-team ids never reach credential storage or the network')
    await assert.rejects(() => listDashboardSources(contextFor(null)))
    await assert.rejects(() => createDashboardSource(contextFor(null), input, policy))
    const dashboard = { id: randomUUID(), organizationId, projectId: a.project.id }
    await assert.rejects(() => assertDashboardSourcesFitAudience(context, dashboard, [otherSource.id]))

    const quarantinedSource = await prisma.dashboardDataSource.create({ data: {
      organizationId, name: 'Quarantined', authorityUserId: userId, outputColumns: columns,
      createdByType: 'user', createdBy: userId, lastErrorCode: 'SOURCE_TEAM_UNRESOLVED',
    } })
    await assert.rejects(() => assertDashboardSourceReadable(context, quarantinedSource.id))
    const materialSource = await prisma.dashboardDataSource.create({ data: {
      organizationId, teamId: a.team.id, name: 'Private evidence', kind: 'static', authorityUserId: userId,
      outputColumns: columns, createdByType: 'user', createdBy: userId,
      material: { create: {
        organizationId, kind: 'json', contentDigest: 'fixture', parser: 'json', provenance: {},
        accessBasis: [{ scopeType: 'organization', scopeId: organizationId }, { scopeType: 'user', scopeId: userId }],
      } },
    } })
    assert.ok((await listDashboardSources(context)).some((entry) => entry.id === materialSource.id))
    assert.equal((await listDashboardSources(contextFor(a.team.id, colleagueId)))
      .some((entry) => entry.id === materialSource.id), false, 'a broad basis never overrides a private restriction')
    await assert.rejects(() => assertDashboardSourcesFitAudience(context, dashboard, [materialSource.id]))
    await prisma.dashboardSourceMaterial.update({ where: { sourceId: materialSource.id }, data: {
      accessBasis: [{ scopeType: 'team', scopeId: a.team.id }],
    } })
    await assertDashboardSourcesFitAudience(context, dashboard, [materialSource.id])
    await assertDashboardSourceReadable(contextFor(a.team.id, colleagueId), materialSource.id)
    for (const accessBasis of [
      [{ scopeType: 'team', scopeId: b.team.id }],
      [{ scopeType: 'team', scopeId: a.team.id }, { scopeType: 'agent', scopeId: randomUUID() }],
    ]) {
      await prisma.dashboardSourceMaterial.update({ where: { sourceId: materialSource.id }, data: { accessBasis } })
      await assert.rejects(() => assertDashboardSourcesFitAudience(context, dashboard, [materialSource.id]))
    }
    await prisma.dashboardSourceMaterial.update({ where: { sourceId: materialSource.id }, data: {
      accessBasis: [{ scopeType: 'project', scopeId: a.project.id }],
    } })
    await assertDashboardSourcesFitAudience(context, dashboard, [materialSource.id])
    const sourceProject = await prisma.project.create({ data: {
      organizationId, teamId: a.team.id, name: 'Shared delivery data', visibility: 'public',
    } })
    await prisma.projectMember.createMany({ data: [a.project.id, sourceProject.id].map((projectId) => ({
      projectId, userId, role: 'member',
    })) })
    const report = await prisma.dashboard.create({ data: {
      organizationId, projectId: a.project.id, title: 'Delivery count 12', createdByType: 'user', createdBy: userId,
      presentation: { insights: [{ id: randomUUID(), text: 'Delivered 12 items' }], filters: [],
        attributions: [], style: 'standard' },
    } })
    await prisma.dashboardSourceMaterial.update({ where: { sourceId: materialSource.id }, data: {
      accessBasis: [{ scopeType: 'project', scopeId: sourceProject.id }],
    } })
    const widgetId = randomUUID()
    await applyDashboardDelta(context, {
      dashboardId: report.id, schemaVersion: 1, mutationId: randomUUID(), baseRevision: 1,
      operations: [{ type: 'add_widget', widgetId, definition: {
        kind: 'stat', sourceId: materialSource.id, schemaVersion: 1,
        presentation: { title: 'Delivered' }, binding: { value: 'value' },
      } }],
    })
    const attachmentId = randomUUID()
    const dataset = await prisma.dashboardDataset.create({ data: {
      organizationId, sourceId: materialSource.id, attachmentId, schemaVersion: 1,
      rowCount: 1, byteSize: 100, fetchedAt: new Date(),
    } })
    await prisma.dashboardDataSource.update({ where: { id: materialSource.id }, data: { latestDatasetId: dataset.id } })
    let datasetReads = 0
    const loadDataset = async () => {
      datasetReads += 1
      return { schemaVersion: 1, fetchedAt: new Date().toISOString(), columns, rows: [{ value: 12 }] }
    }
    const projection = await loadWidgetProjection(context, { widgetId, loadDataset })
    assert.equal(projection.state, 'fresh')
    assert.deepEqual(projection.dataset?.rows, [{ value: 12 }], 'a chart can use another public project in the same team')
    assert.equal((await getDashboardWithWidgets(context, report.id)).title, 'Delivery count 12')
    await ensureDashboardConversation(context, report.id)
    const attachment = { id: attachmentId, organizationId, uploaderId: userId, messageId: null,
      knowledgePageId: null, emailMessageId: null, commsMessageId: null, taskId: null, executorCommandId: null }
    assert.equal(await canAccessAttachment(prisma, attachment, {
      organizationId, teamId: a.team.id, userId,
    }), true)
    assert.equal(await canAccessAttachment(prisma, attachment, {
      organizationId, teamId: b.team.id, userId, isOrganizationAdmin: true,
    }), false, 'retained dataset bytes never become the uploader\'s cross-team pending upload')
    await prisma.dashboardSourceMaterial.update({ where: { sourceId: materialSource.id }, data: {
      originalAttachmentId: attachmentId,
    } })
    assert.equal(await canAccessAttachment(prisma, attachment, {
      organizationId, teamId: b.team.id, userId,
    }), false, 'retained original material inherits the same source owner')
    await prisma.project.update({ where: { id: sourceProject.id }, data: { visibility: 'protected' } })
    await assert.rejects(() => getDashboardWithWidgets(context, report.id))
    assert.equal((await listDashboardsForActor(context)).some((entry) => entry.id === report.id), false,
      'a narrower source audience withholds derived dashboard titles and insights too')
    await assert.rejects(() => loadWidgetProjection(context, { widgetId, loadDataset }))
    assert.equal(datasetReads, 1, 'denied projections never open retained data bytes')
    await prisma.project.update({ where: { id: sourceProject.id }, data: { visibility: 'public' } })
    await prisma.dashboardSourceMaterial.update({ where: { sourceId: materialSource.id }, data: {
      accessBasis: [{ scopeType: 'project', scopeId: a.project.id }],
    } })
    await prisma.project.update({ where: { id: a.project.id }, data: { visibility: 'protected' } })
    await prisma.dashboardGrant.create({ data: {
      organizationId, resourceType: 'dashboard', resourceId: report.id,
      subjectType: 'user', subjectId: colleagueId, level: 'view', createdBy: userId,
    } })
    const granted = contextFor(a.team.id, colleagueId)
    granted.actor.role = 'member'
    await assert.rejects(() => getDashboardWithWidgets(granted, report.id))
    assert.deepEqual(await listDashboardsForActor(granted), [], 'a dashboard grant cannot declassify a protected source')
    assert.equal(await canAccessAttachment(prisma, attachment, {
      organizationId, teamId: a.team.id, userId: colleagueId,
    }), false)
    await applyDashboardDelta(context, {
      dashboardId: report.id, schemaVersion: 1, mutationId: randomUUID(), baseRevision: 2,
      operations: [{ type: 'remove_widget', widgetId }],
    })
    assert.equal(await prisma.dashboardWidget.count({ where: { dashboardId: report.id } }), 0)
    await assert.rejects(() => getDashboardWithWidgets(granted, report.id))
    await assert.rejects(() => listDashboardVersions(granted, report.id))
    assert.equal(await canReadDashboardConversation(prisma, {
      organizationId, teamId: a.team.id, userId: colleagueId, dashboardId: report.id,
      isOrganizationAdmin: false,
    }), false, 'retained versions protect derived report text and the permanent chat after the widget is removed')
    assert.deepEqual(await listDashboardsForActor(granted), [])
    const legacy = await prisma.dashboard.create({ data: {
      organizationId, projectId: a.project.id, title: 'Retained delivery summary',
      createdByType: 'user', createdBy: userId,
    } })
    const legacyWidget = await prisma.dashboardWidget.create({ data: {
      organizationId, dashboardId: legacy.id, sourceId: materialSource.id, kind: 'stat',
      spec: { kind: 'stat', sourceId: materialSource.id, schemaVersion: 1,
        presentation: { title: 'Delivered' }, binding: { value: 'value' } },
    } })
    await ensureDashboardConversation(context, legacy.id)
    await prisma.dashboardGrant.create({ data: {
      organizationId, resourceType: 'dashboard', resourceId: legacy.id,
      subjectType: 'user', subjectId: colleagueId, level: 'view', createdBy: userId,
    } })
    await applyDashboardDelta(context, {
      dashboardId: legacy.id, schemaVersion: 1, mutationId: randomUUID(), baseRevision: 1,
      operations: [{ type: 'remove_widget', widgetId: legacyWidget.id }],
    })
    const baseline = await prisma.dashboardVersion.findUniqueOrThrow({ where: {
      dashboardId_versionNumber: { dashboardId: legacy.id, versionNumber: 1 },
    } })
    assert.equal(JSON.stringify(baseline.widgets).includes(materialSource.id), true,
      'a legacy first removal preserves its original source restriction')
    await assert.rejects(() => getDashboardWithWidgets(granted, legacy.id))
    assert.equal(await canReadDashboardConversation(prisma, {
      organizationId, teamId: a.team.id, userId: colleagueId, dashboardId: legacy.id,
      isOrganizationAdmin: false,
    }), false)
    // A retained restriction beyond the first bounded scan still protects every page.
    await prisma.dashboardVersion.createMany({ data: Array.from({ length: 101 }, (_, index) => ({
      organizationId, dashboardId: legacy.id, versionNumber: index + 3,
      widgets: [], layout: { lg: [], md: [], sm: [] }, authorType: 'user', authorId: userId, summary: 'Later change',
    })) })
    const scanSizes: number[] = []
    const observedPrisma = prisma.$extends({ query: { dashboardVersion: {
      findMany: ({ args, query }) => {
        if (args.select?.widgets && args.select?.versionNumber) scanSizes.push(args.take ?? 0)
        return query(args)
      },
    } } }) as unknown as PrismaClient
    const history = await listDashboardVersions({ ...context, prisma: observedPrisma }, legacy.id, { limit: 10 })
    assert.equal(history.meta.total, 103)
    assert.equal(history.data[0]!.versionNumber, 103)
    assert.deepEqual(scanSizes, [100, 100], 'the full retained floor is read in bounded batches')
    scanSizes.length = 0
    await assert.rejects(() => listDashboardVersions({ ...granted, prisma: observedPrisma }, legacy.id, { limit: 10 }))
    assert.deepEqual(scanSizes, [100, 100], 'a private source in the second batch still denies the first page')
  } finally {
    await prisma.dashboardWidget.deleteMany({ where: { organizationId } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [userId, colleagueId] } } })
    await prisma.$disconnect()
  }
})
