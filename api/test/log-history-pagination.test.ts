import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createDashboardMembership, listDashboardVersions, type DashboardContext } from '@nessie/dashboard'
import { encodeKeysetCursor } from '@nessie/schemas'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('dashboard owning version history traverses more than fifty entries and refuses another selected team', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  try {
    await prisma.organization.create({ data: { id: organizationId, name: organizationId } })
    await prisma.user.create({ data: { id: userId, email: `${userId}@history.test`, displayName: 'History reader' } })
    await prisma.organizationMember.create({ data: { organizationId, userId, role: 'owner' } })
    const project = await prisma.project.create({ data: { organizationId, name: 'History' } })
    const team = await prisma.team.create({ data: { name: 'History', projectId: project.id } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    const dashboard = await prisma.dashboard.create({ data: {
      organizationId, projectId: project.id, title: 'Changes', createdByType: 'user', createdBy: userId,
    } })
    const ids = Array.from({ length: 63 }, () => randomUUID()).sort()
    const createdAt = new Date('2026-10-13T09:00:00Z')
    await prisma.dashboardVersion.createMany({ data: ids.map((id, index) => ({
      id, organizationId, dashboardId: dashboard.id, versionNumber: ids.length - index, createdAt,
      widgets: [], layout: { lg: [], md: [], sm: [] }, authorType: 'user', authorId: userId, summary: 'Moved a widget',
    })) })
    const context = (teamId: string): DashboardContext => ({
      prisma, actor: { organizationId, userId, role: 'owner' },
      membership: createDashboardMembership(prisma, { authority: { teamId } }),
    })
    const first = await listDashboardVersions(context(team.id), dashboard.id, { limit: 25 })
    assert.equal(first.meta.total, 63)
    assert.deepEqual(first.data.map(row => row.id), ids.slice(0, 25))
    assert.deepEqual(first.data.map(row => row.versionNumber), Array.from({ length: 25 }, (_, index) => 63 - index))
    const second = await listDashboardVersions(context(team.id), dashboard.id, {
      limit: 25, cursor: first.meta.nextCursor!,
    })
    const last = await listDashboardVersions(context(team.id), dashboard.id, {
      limit: 25, cursor: second.meta.nextCursor!,
    })
    assert.deepEqual(last.data.map(row => row.id), ids.slice(50))
    assert.equal(last.meta.hasMore, false)
    const previous = await listDashboardVersions(context(team.id), dashboard.id, {
      limit: 25, cursor: second.meta.prevCursor!, direction: 'backward',
    })
    assert.deepEqual(previous.data, first.data)
    await assert.rejects(() => listDashboardVersions(context(randomUUID()), dashboard.id, {
      cursor: first.meta.nextCursor!, limit: 25,
    }))
    const otherDashboard = await prisma.dashboard.create({ data: {
      organizationId, projectId: project.id, title: 'Other changes', createdByType: 'user', createdBy: userId,
    } })
    const foreignSnapshot = await prisma.dashboardVersion.create({ data: {
      organizationId, dashboardId: otherDashboard.id, versionNumber: 1, createdAt, widgets: [],
      layout: { lg: [], md: [], sm: [] }, authorType: 'user', authorId: userId, summary: 'Other changes',
    } })
    await assert.rejects(() => listDashboardVersions(context(team.id), dashboard.id, {
      limit: 25, cursor: encodeKeysetCursor(foreignSnapshot),
    }), { code: 'DASHBOARD_VERSION_NOT_FOUND' })
    await prisma.dashboardVersion.delete({ where: { id: first.data[24]!.id } })
    await assert.rejects(() => listDashboardVersions(context(team.id), dashboard.id, {
      limit: 25, cursor: first.meta.nextCursor!,
    }), { code: 'DASHBOARD_VERSION_NOT_FOUND' })
    await prisma.projectMember.deleteMany({ where: { projectId: project.id, userId } })
    await assert.rejects(() => listDashboardVersions({ ...context(team.id), actor: { organizationId, userId: randomUUID(), role: 'member' } },
      dashboard.id, { limit: 25 }))
  } finally {
    await prisma.project.updateMany({ where: { organizationId }, data: { teamId: null } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  }
})
