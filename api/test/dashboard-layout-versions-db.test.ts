import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  applyDashboardDelta, createDashboardMembership, DashboardRevisionConflictError, sealDashboardLayoutVersion,
  type DashboardContext,
} from '@nessie/dashboard'

/**
 * Edit mode saves the layout at the end of each drag or resize; a
 * `DashboardVersion` is minted when the person leaves edit mode or stops for
 * ten minutes (docs/dashboard-designer.md → "Live edits",
 * packages/dashboard/src/services/dashboard-layout-versions.ts).
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip
const emptyLayout = { lg: [], md: [], sm: [] }

dbTest('layout autosaves collapse into one version per sitting, sealed by leaving or ten quiet minutes', async (t) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  })
  await prisma.organization.create({ data: { id: organizationId, name: organizationId } })
  await prisma.user.create({ data: { id: userId, email: `${userId}@layout-versions.test`, displayName: 'Arranger' } })
  await prisma.organizationMember.create({ data: { organizationId, userId, role: 'admin' } })
  const project = await prisma.project.create({ data: { organizationId, name: 'Delivery' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Delivery' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const context: DashboardContext = {
    prisma, actor: { organizationId, userId, role: 'admin' },
    membership: createDashboardMembership(prisma, { authority: { teamId: team.id } }),
  }
  const dashboard = await prisma.dashboard.create({ data: {
    organizationId, projectId: project.id, title: 'Throughput', createdByType: 'user', createdBy: userId,
  } })
  const revision = async () => (await prisma.dashboard.findUniqueOrThrow({ where: { id: dashboard.id } })).revision
  const drag = async (options: Parameters<typeof applyDashboardDelta>[2] = { authorType: 'user', versionIntent: 'autosave' }) =>
    applyDashboardDelta(context, {
      dashboardId: dashboard.id, schemaVersion: 1, mutationId: randomUUID(), baseRevision: await revision(),
      operations: [{ type: 'set_layout', layout: emptyLayout }],
    }, options)
  const versions = async () => (await prisma.dashboardVersion.findMany({
    where: { dashboardId: dashboard.id }, orderBy: { versionNumber: 'asc' },
    select: { authorType: true, id: true, versionNumber: true },
  }))
  const openVersionId = async () =>
    (await prisma.dashboard.findUniqueOrThrow({ where: { id: dashboard.id } })).openVersionId

  await drag()
  const opened = await versions()
  assert.deepEqual(opened.map((version) => version.versionNumber), [1, 2], 'the first drag opens a version')
  await drag()
  await drag()
  const collapsed = await versions()
  assert.deepEqual(collapsed.map((version) => version.versionNumber), [1, 4],
    'later drags move the open version to the current revision instead of adding one each')
  assert.equal(collapsed[1]!.id, opened[1]!.id)
  assert.equal(await openVersionId(), opened[1]!.id)

  assert.deepEqual(await sealDashboardLayoutVersion(context, dashboard.id), { sealed: true })
  assert.equal(await openVersionId(), null, 'leaving edit mode seals the arrangement')
  await drag()
  assert.deepEqual((await versions()).map((version) => version.versionNumber), [1, 4, 5],
    'the next sitting starts its own version')

  await drag({ authorType: 'agent' })
  assert.equal(await openVersionId(), null, 'another writer records its own version and closes the sitting')
  await drag()
  assert.deepEqual((await versions()).map((version) => [version.versionNumber, version.authorType]),
    [[1, 'user'], [4, 'user'], [5, 'user'], [6, 'agent'], [7, 'user']])

  await prisma.dashboardVersion.update({
    where: { id: (await versions()).at(-1)!.id }, data: { createdAt: new Date(Date.now() - 11 * 60_000) },
  })
  await drag()
  assert.deepEqual((await versions()).map((version) => version.versionNumber), [1, 4, 5, 6, 7, 8],
    'ten quiet minutes close the open version, read from its stored timestamp')

  await applyDashboardDelta(context, {
    dashboardId: dashboard.id, schemaVersion: 1, mutationId: randomUUID(), baseRevision: await revision(),
    operations: [{ type: 'set_metadata', title: 'Throughput (weekly)' }],
  }, { authorType: 'user', versionIntent: 'autosave' })
  assert.equal((await versions()).length, 7, 'only a pure rearrangement collapses; a rename is its own version')

  await assert.rejects(
    applyDashboardDelta(context, {
      dashboardId: dashboard.id, schemaVersion: 1, mutationId: randomUUID(), baseRevision: 2,
      operations: [{ type: 'set_layout', layout: emptyLayout }],
    }, { authorType: 'user', versionIntent: 'autosave' }),
    (error: unknown) => error instanceof DashboardRevisionConflictError && error.currentRevision === 9,
    'a stale drag is refused with the live revision so the editor reloads',
  )
})
