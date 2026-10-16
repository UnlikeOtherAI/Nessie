import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createRunDerivedRecordReader } from '@nessie/runtime'
import { listBoardTasksForUser, listTasks, searchTasksForUser } from '../src/services/tasks.js'
import { seedDirectoryBoardPerformance } from './directory-board-performance-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

for (const count of [50, 500]) databaseTest(`${count} cards/epic children match the independent grant and team oracle`, async (t) => {
  const prisma = new PrismaClient()
  const s = await seedDirectoryBoardPerformance(prisma, count)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const expectedIds = s.expected.map((row) => row.id).sort()
  for (const userId of [s.outsiderId, s.adminId]) {
    const read = await listBoardTasksForUser(prisma, s.board, { limit: 600 }, s.viewer(userId))
    assert.deepEqual(read.tasks.filter((task) => task.id !== s.epicId).map((task) => task.id).sort(), expectedIds)
    assert.deepEqual(read.epics[0]?.progress, { total: s.expected.length,
      done: s.expected.filter((row) => row.index % 2 === 0).length })
    assert.ok(read.tasks.filter((task) => task.id !== s.epicId).every((task) => task.parentTaskId === s.epicId))
    for (const columnId of new Set(read.tasks.map((task) => task.columnId))) {
      const ordered = read.tasks.filter((task) => task.id !== s.epicId && task.columnId === columnId).map((task) => task.id)
      assert.deepEqual(ordered, ordered.slice().sort().reverse(), 'equal activity times retain the descending id order')
    }
    const list = await listTasks(prisma, s.organizationId, { ids: s.rows.slice(0, 50).map((row) => row.id) }, {
      teamId: s.teamId, actorUserId: userId, accessibleProjectIds: [s.projectId],
    }, userId, undefined)
    assert.deepEqual(list.map((task) => task.id).sort(), s.expected.filter((row) => row.index < 50).map((row) => row.id).sort())
    assert.deepEqual(list.map((task) => task.id), list.map((task) => task.id).sort().reverse())
  }
  const foreign = s.rows.filter((row) => row.kind === 8)
  assert.deepEqual(await createRunDerivedRecordReader(prisma, s.viewer())
    .readMany(foreign.map((row) => row.runId)), foreign.map(() => false), 'foreign runs stay hidden on local cards')
  // A public, basis-free run-derived parent remains reachable from a search
  // result. The search must carry the actual selected team into its parent read.
  await prisma.task.update({ where: { id: s.epicId }, data: { runId: s.rows.find((row) => row.kind === 0)!.runId } })
  const search = await searchTasksForUser(prisma, s.organizationId, { text: 'Performance card', limit: 50 },
    [s.projectId], 'performance-search-secret', s.outsiderId, undefined, s.teamId)
  assert.ok(search.data.length > 0)
  assert.ok(search.data.every((task) => task.parentTaskId === s.epicId))
  await prisma.scopeDisclosureGrant.update({ where: { id: s.grantId }, data: { revokedAt: new Date() } })
  const afterRevoke = await listBoardTasksForUser(prisma, s.board, { limit: 600 }, s.viewer())
  assert.deepEqual(afterRevoke.tasks.filter((task) => task.id !== s.epicId).map((task) => task.id).sort(),
    s.expected.filter((row) => row.kind !== 2).map((row) => row.id).sort())
  assert.equal(afterRevoke.epics[0]?.progress.total, s.expected.filter((row) => row.kind !== 2).length)
  // Grantor source loss also invalidates an otherwise-live standing grant.
  await prisma.scopeDisclosureGrant.update({ where: { id: s.grantId }, data: { revokedAt: null } })
  await prisma.projectMember.delete({ where: { projectId_userId: { projectId: s.secretProjectId, userId: s.insiderId } } })
  const afterSourceLoss = await listBoardTasksForUser(prisma, s.board, { limit: 600 }, s.viewer())
  assert.equal(afterSourceLoss.tasks.some((task) => s.rows.some((row) => row.kind === 2 && row.id === task.id)), false)
  await prisma.projectMember.create({ data: { projectId: s.secretProjectId, userId: s.insiderId } })
  await prisma.organizationMember.update({ where: {
    organizationId_userId: { organizationId: s.organizationId, userId: s.insiderId },
  }, data: { deactivatedAt: new Date() } })
  const afterGranterLoss = await listBoardTasksForUser(prisma, s.board, { limit: 600 }, s.viewer())
  assert.deepEqual(afterGranterLoss.tasks.filter((task) => task.id !== s.epicId).map((task) => task.id).sort(),
    s.rows.filter((row) => [0, 9].includes(row.kind)).map((row) => row.id).sort(),
    'live grant rows cannot outlive the granter\'s membership, including trigger-message shares')
  const hiddenEpic = await prisma.task.create({ data: {
    organizationId: s.organizationId, projectId: s.projectId, title: 'Hidden epic canary',
    typeId: s.epicTypeId, runId: s.rows.find((row) => row.kind === 1)!.runId,
  } })
  const child = s.rows.find((row) => row.kind === 9)!
  await prisma.task.update({ where: { id: child.id }, data: { parentTaskId: hiddenEpic.id } })
  const hiddenParent = await listBoardTasksForUser(prisma, s.board, { limit: 600 }, s.viewer())
  assert.equal(hiddenParent.tasks.find((task) => task.id === child.id)?.parentTaskId, null)
  assert.equal(hiddenParent.epics.some((epic) => epic.id === hiddenEpic.id), false)
})
