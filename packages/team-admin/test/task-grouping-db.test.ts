import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient, type Prisma } from '@prisma/client'
import {
  groupProjectTask, seedBoardTaskTypes, searchProjectTasks, moveProjectTaskToColumn,
} from '../src/index.js'
import { seedTaskActivity } from './task-activity-db-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const setup = async (t: { after: (fn: () => Promise<void>) => void }) => {
  const prisma = new PrismaClient()
  const seed = await seedTaskActivity(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  await prisma.$transaction((tx) => seedBoardTaskTypes(tx, seed.board))
  const epicType = await prisma.taskType.findFirstOrThrow({ where: { boardId: seed.board.id, role: 'epic' } })
  const create = (title: string, data = {}) => prisma.task.create({ data: {
    organizationId: seed.organizationId, projectId: seed.projectId, title, status: 'inbox', ...data,
  } })
  const group = (taskId: string, parentTaskId: string | null, beforeTaskId?: string | null) =>
    groupProjectTask(prisma, seed.member, { taskId, parentTaskId, beforeTaskId }, { isReadable: async () => true })
  const row = (id: string) => prisma.task.findUniqueOrThrow({ where: { id } })
  const order = async (parentTaskId: string) => (await prisma.task.findMany({
    where: { parentTaskId }, orderBy: [{ parentPosition: 'asc' }, { id: 'asc' }],
  })).map((task) => task.id)
  return { prisma, seed, epicType, create, group, row, order }
}

dbTest('grouping atomically promotes, preserves statuses, reorders siblings and keeps the epic in a column move', async (t) => {
  const { prisma, seed, epicType, create, group, row, order } = await setup(t)
  const sprint = await prisma.iteration.create({ data: {
    projectId: seed.projectId, organizationId: seed.organizationId, name: 'Sprint', position: 0,
  } })
  const parent = await create('Container', { iterationId: sprint.id })
  const first = await create('First', { status: 'in_progress' })
  const hidden = await create('Unshown sibling')
  const last = await create('Last')
  const result = await group(first.id, parent.id)
  assert.ok(!('error' in result))
  assert.equal(result.promotedTaskId, parent.id)
  assert.equal((await row(parent.id)).typeId, epicType.id)
  assert.equal((await row(parent.id)).iterationId, null)
  assert.equal((await row(first.id)).status, 'in_progress')
  await group(hidden.id, parent.id)
  await group(last.id, parent.id)
  await group(last.id, parent.id, first.id)
  assert.deepEqual(await order(parent.id), [last.id, first.id, hidden.id])
  const moved = await moveProjectTaskToColumn(prisma, {
    taskId: first.id, organizationId: seed.organizationId, actorId: seed.memberId,
    columnId: seed.boardColumnId, position: 0,
  })
  assert.ok(!('error' in moved))
  assert.equal(moved.leftEpicId, null)
  assert.equal((await row(first.id)).parentTaskId, parent.id)
  assert.equal((await row(first.id)).parentPosition, 1)
  assert.equal((await row(first.id)).status, 'inbox')
})

dbTest('invalid or undisclosed grouping writes nothing, and concurrent inserts keep unique sibling order', async (t) => {
  const { prisma, seed, epicType, create, group, row, order } = await setup(t)
  const parent = await create('Parent')
  const child = await create('Child')
  const epic = await create('Already epic', { typeId: epicType.id })
  const refuse = await group(epic.id, parent.id)
  assert.ok('error' in refuse)
  assert.equal((await row(parent.id)).typeId, null, 'promotion rolls back when child cannot join')
  assert.deepEqual(await groupProjectTask(prisma, seed.outsider, {
    taskId: child.id, parentTaskId: parent.id,
  }, { isReadable: async () => true }), { error: 'NOT_FOUND' })
  assert.deepEqual(await groupProjectTask(prisma, seed.member, {
    taskId: child.id, parentTaskId: parent.id,
  }, { isReadable: async (id) => id !== parent.id }), { error: 'NOT_FOUND' })
  assert.deepEqual(await groupProjectTask(prisma, { ...seed.member, teamId: randomUUID() }, {
    taskId: child.id, parentTaskId: parent.id,
  }, { isReadable: async () => true }), { error: 'NOT_FOUND' })
  const elsewhere = await create('Other board', { boardId: seed.devBoard.id })
  assert.ok('error' in await group(child.id, elsewhere.id))
  assert.equal((await row(elsewhere.id)).typeId, null)
  await group(child.id, parent.id)
  const nested = await create('Cannot nest')
  assert.ok('error' in await group(nested.id, child.id))
  assert.equal((await row(child.id)).typeId, null)
  const [a, b] = await Promise.all([create('Concurrent A'), create('Concurrent B')])
  let arrived = 0
  let release = () => {}
  const bothEntered = new Promise<void>((resolve) => { release = resolve })
  const racing = new Proxy(prisma, {
    get: (target, key) => key === '$transaction'
      ? (write: (tx: Prisma.TransactionClient) => Promise<unknown>) => target.$transaction(async (tx) => {
          if (arrived < 2) {
            arrived += 1
            if (arrived === 2) release()
            await bothEntered
          }
          return write(tx)
        })
      : Reflect.get(target, key),
  })
  const race = (id: string) => groupProjectTask(racing, seed.member,
    { taskId: id, parentTaskId: parent.id }, { isReadable: async () => true })
  const results = await Promise.all([race(a.id), race(b.id)])
  assert.equal(arrived, 2, 'both transactions entered before either started its write')
  assert.ok(results.every((result) => !('error' in result)))
  assert.equal((await order(parent.id)).length, 3)
  const positions = await prisma.task.findMany({ where: { parentTaskId: parent.id }, select: { parentPosition: true } })
  assert.deepEqual(positions.map((r) => r.parentPosition).sort(), [0, 1, 2])
})

dbTest('epic search follows sibling order across forward/backward and undisclosed-page boundaries', async (t) => {
  const { prisma, seed, create, group } = await setup(t)
  const parent = await create('Parent')
  const children = await Promise.all(Array.from({ length: 7 }, (_, i) => create(`Child ${i}`)))
  for (const child of children) await group(child.id, parent.id)
  // Activity changes must not change the group's order.
  await prisma.task.update({ where: { id: children[0]!.id }, data: { detail: 'new activity' } })
  const options = {
    projectIds: [seed.projectId], continuation: { secret: 'epic-order-test', userId: seed.memberId },
    isReadable: async (task: { id: string }) => task.id !== children[1]!.id,
  }
  const page = (cursor?: string, direction?: 'forward' | 'backward') => searchProjectTasks(prisma,
    seed.organizationId, { parentTaskId: parent.id, limit: 2, cursor, direction }, options)
  const first = await page()
  assert.deepEqual(first.data.map((r) => r.id), [children[0]!.id, children[2]!.id])
  const second = await page(first.meta.nextCursor ?? undefined)
  assert.deepEqual(second.data.map((r) => r.id), [children[3]!.id, children[4]!.id])
  const back = await page(second.meta.prevCursor ?? undefined, 'backward')
  assert.deepEqual(back.data.map((r) => r.id), first.data.map((r) => r.id))
  const third = await page(second.meta.nextCursor ?? undefined)
  assert.deepEqual(third.data.map((r) => r.id), [children[5]!.id, children[6]!.id])
  assert.equal(third.meta.hasMore, false)
})
