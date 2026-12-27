import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { loadWidgetProjection, type DashboardContext } from '@nessie/dashboard'
import { ensureProjectDocumentsSpace } from '@nessie/knowledge'
import { canModifyProject, isProjectAccessibleToUser } from '@nessie/team-admin'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'
import { registerProjectArchiveRoutes } from '../src/routes/project-archive.js'
import type { RouteDeps } from '../src/routes/types.js'
import { projectUpdateRecorder } from './support/project-update-recorder.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('project archive routes preserve content and shared datasets, enforce entitlement, and restore writes', async () => {
  const applicationName = `project-archive-${randomUUID()}`
  const databaseUrl = new URL(process.env.DATABASE_URL!)
  databaseUrl.searchParams.set('application_name', applicationName)
  databaseUrl.searchParams.set('connection_limit', '4')
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl.toString() } } })
  const organization = await prisma.organization.create({ data: { name: 'Archive route verification' } })
  const owner = await prisma.user.create({ data: {} })
  const outsider = await prisma.user.create({ data: {} })
  const anchor = await prisma.project.create({ data: { organizationId: organization.id, name: 'Anchor' } })
  const team = await prisma.team.create({ data: { projectId: anchor.id, name: 'Archive verification' } })
  await prisma.organizationMember.createMany({ data: [owner, outsider].map((user) => ({
    organizationId: organization.id, userId: user.id, role: 'member',
  })) })
  await prisma.teamMember.createMany({ data: [owner, outsider].map((user) => ({
    teamId: team.id, userId: user.id, role: 'member',
  })) })
  const project = await prisma.project.create({ data: { organizationId: organization.id, teamId: team.id,
    name: 'Website launch', members: { create: { userId: owner.id, role: 'member' } } } })
  let userId = outsider.id
  const actor = (): AuthorizedActionContext => ({ actor: { actorType: 'user', actorId: userId, roles: ['member'] },
    tenant: { organizationId: parseOrganizationId(organization.id), teamId: parseTeamId(team.id) },
    actionContext: { requestId: randomUUID() } })
  const viewer = { organizationId: organization.id, teamId: team.id, userId: owner.id, isOrganizationAdmin: false }
  const app = Fastify()
  const updates = projectUpdateRecorder(organization.id, team.id)
  registerProjectArchiveRoutes(app, { prisma, realtimeHub: updates.realtimeHub, requireActorContext: actor } as unknown as RouteDeps)
  const call = (action: string) => app.inject({ method: 'POST', url: `/api/v1/tasks/projects/${project.id}/${action}` })
  try {
    const source = await prisma.dashboardDataSource.create({ data: { organizationId: organization.id, teamId: team.id,
      name: 'Shared metrics', kind: 'http', origin: 'https://metrics.example.test', path: '/data', transform: 'items',
      refreshMode: 'interval', intervalMinutes: 5, lastValidatedAt: new Date(),
      outputColumns: [{ key: 'value', label: 'Value', type: 'number', nullable: false }],
      authorityUserId: owner.id, createdBy: owner.id, createdByType: 'user' } })
    const attachment = await prisma.attachment.create({ data: { organizationId: organization.id,
      kind: 'file', mime: 'application/json', filename: 'metrics.json', storageKey: randomUUID(), sizeBytes: BigInt(1) } })
    const dataset = await prisma.dashboardDataset.create({ data: { organizationId: organization.id, sourceId: source.id,
      attachmentId: attachment.id, schemaVersion: 1, rowCount: 1, byteSize: 1, fetchedAt: new Date() } })
    await prisma.dashboardDataSource.update({ where: { id: source.id }, data: { latestDatasetId: dataset.id } })
    const dashboard = await prisma.dashboard.create({ data: { organizationId: organization.id, projectId: project.id,
      title: 'Launch metrics', createdBy: owner.id, createdByType: 'user' } })
    const widget = await prisma.dashboardWidget.create({ data: { organizationId: organization.id,
      dashboardId: dashboard.id, sourceId: source.id, kind: 'stat', schemaVersion: 1,
      spec: { binding: { value: 'value' }, kind: 'stat', presentation: { title: 'Launch metrics' },
        schemaVersion: 1, sourceId: source.id } } })
    const context: DashboardContext = { prisma, actor: { userId: owner.id,
      organizationId: organization.id, role: 'member' }, membership: {
      selectedTeamId: team.id,
      isProjectInSelectedTeam: async (id) => (await prisma.project.count({ where: { id, teamId: team.id } })) > 0,
      isProjectMember: async (id, projectId) => (await prisma.projectMember.count({
        where: { userId: id, projectId },
      })) > 0,
      isTeamMember: async (id, teamId) => (await prisma.teamMember.count({ where: { userId: id, teamId } })) > 0,
      isChannelMember: async () => false, canReadMessage: async () => false,
      canReadKnowledgePageVersion: async () => false,
      subjectsForActor: async () => [{ type: 'team', id: team.id }],
    } }
    const projection = (now?: Date) => loadWidgetProjection(context, { widgetId: widget.id,
      loadDataset: async (id) => ({ schemaVersion: 1,
        columns: [{ key: 'value', label: 'Value', type: 'number', nullable: false }],
        rows: [{ value: id === attachment.id ? 10 : 20 }], fetchedAt: new Date().toISOString() }),
    }, { now })
    assert.equal((await call('archive')).statusCode, 404, 'an outsider cannot archive the project')
    updates.assertProjects()
    userId = owner.id
    let releaseWrite!: () => void
    let announceWrite!: () => void
    const release = new Promise<void>((resolve) => { releaseWrite = resolve })
    const entered = new Promise<void>((resolve) => { announceWrite = resolve })
    const writer = prisma.$transaction(async (tx) => {
      await tx.dashboard.update({ where: { id: dashboard.id }, data: { title: 'Last active edit' } })
      announceWrite()
      await release
    }, { timeout: 10_000 })
    await entered
    const archiving = call('archive').then((response) => response)
    try {
      let blocked = false
      const deadline = Date.now() + 4_000
      while (!blocked && Date.now() < deadline) {
        const [state] = await prisma.$queryRaw<{ blocked: boolean }[]>`
          SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = ${applicationName}
            AND wait_event_type = 'Lock' AND query LIKE '%FOR UPDATE%') AS blocked`
        blocked = state?.blocked === true
        if (!blocked) await delay(10)
      }
      assert.equal(blocked, true, 'archive waits for the edit already holding the project lock')
    } finally { releaseWrite() }
    await writer
    const archived = await archiving
    assert.equal(archived.statusCode, 200, archived.body)
    updates.assertProjects(project.id)
    assert.ok(archived.json().data.archivedAt)
    assert.equal(archived.json().data.viewerCanManageArchive, true)
    assert.equal(archived.json().data.viewerCanWrite, false)
    const documents = await ensureProjectDocumentsSpace(prisma, { organizationId: organization.id,
      projectId: project.id, actorId: owner.id })
    assert.equal(documents.created, false, 'a first visit to archived Docs reads its existing folder')
    assert.equal(await canModifyProject(prisma, viewer, project.id), false)
    assert.equal(await isProjectAccessibleToUser(prisma, viewer, project.id), true)
    await assert.rejects(prisma.dashboard.update({ where: { id: dashboard.id }, data: { title: 'Changed' } }),
      /PROJECT_ARCHIVED/)
    const retained = await prisma.dashboardWidget.findUniqueOrThrow({ where: { id: widget.id } })
    assert.equal(retained.archivedProjectDatasetId, dataset.id)
    assert.deepEqual((await projection()).dataset?.rows, [{ value: 10 }])
    await assert.rejects(prisma.attachment.delete({ where: { id: attachment.id } }), /PROJECT_ARCHIVED/)
    const next = await prisma.dashboardDataset.create({ data: { organizationId: organization.id, sourceId: source.id,
      attachmentId: randomUUID(), schemaVersion: 1, rowCount: 2, byteSize: 2, fetchedAt: new Date() } })
    await prisma.dashboardDataSource.update({ where: { id: source.id },
      data: { latestDatasetId: next.id, lastErrorCode: 'SOURCE_UNREACHABLE' } })
    assert.equal((await prisma.dashboardWidget.findUniqueOrThrow({ where: { id: widget.id } }))
      .archivedProjectDatasetId, dataset.id, 'a shared source refresh cannot move the archived dashboard')
    const frozenProjection = await projection(new Date('2036-01-01T00:00:00Z'))
    assert.deepEqual(frozenProjection.dataset?.rows, [{ value: 10 }])
    assert.equal(frozenProjection.state, 'fresh', 'later shared-source health cannot change the archived chart')
    assert.equal((await call('archive')).json().data.archivedAt, archived.json().data.archivedAt, 'archive is idempotent')
    userId = outsider.id
    assert.equal((await call('restore')).statusCode, 404)
    updates.assertProjects(project.id, project.id)
    userId = owner.id
    const restored = await call('restore')
    assert.equal(restored.statusCode, 200, restored.body)
    updates.assertProjects(project.id, project.id, project.id)
    assert.equal(restored.json().data.viewerCanManageArchive, true)
    assert.equal(restored.json().data.viewerCanWrite, true)
    assert.equal(await canModifyProject(prisma, viewer, project.id), true)
    assert.equal((await prisma.dashboardWidget.findUniqueOrThrow({ where: { id: widget.id } }))
      .archivedProjectDatasetId, null)
    assert.deepEqual((await projection()).dataset?.rows, [{ value: 20 }])
    await prisma.dashboard.update({ where: { id: dashboard.id }, data: { title: 'Restored metrics' } })
  } finally {
    await app.close()
    await prisma.project.updateMany({ where: { organizationId: organization.id }, data: { archivedAt: null } })
    await prisma.dashboardWidget.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, outsider.id] } } })
    await prisma.$disconnect()
  }
})
