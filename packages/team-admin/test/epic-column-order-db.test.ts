import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { moveProjectTaskToColumn, reorderEpicInColumn, seedBoardTaskTypes } from '../src/index.js'
import { seedTaskActivity } from './task-activity-db-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const setup = async (t: { after: (fn: () => Promise<void>) => void }) => {
  // Five callbacks wait inside transactions before taking locks. Reserve a sixth
  // connection for root preflight reads so the barrier can complete on small CI hosts.
  const url = new URL(process.env['DATABASE_URL']!)
  url.searchParams.set('connection_limit', '6')
  const prisma = new PrismaClient({ datasourceUrl: url.toString() })
  const seed = await seedTaskActivity(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  await prisma.$transaction((tx) => seedBoardTaskTypes(tx, seed.board))
  const epicType = await prisma.taskType.findFirstOrThrow({ where: { boardId: seed.board.id, role: 'epic' } })
  const doing = await prisma.boardColumn.create({ data: {
    boardId: seed.board.id, organizationId: seed.organizationId, name: 'Doing', category: 'in_progress', position: 1,
  } })
  const create = (title: string, data: Prisma.TaskUncheckedCreateInput = {
    organizationId: seed.organizationId, title,
  }) => prisma.task.create({ data: {
    projectId: seed.projectId, status: 'inbox', ...data, title,
  } })
  const epic = await create('Epic', { organizationId: seed.organizationId, typeId: epicType.id })
  const other = await create('Other epic', { organizationId: seed.organizationId, typeId: epicType.id })
  const child = (title: string, parentTaskId: string, parentPosition: number, status = 'inbox' as const) =>
    create(title, { organizationId: seed.organizationId, parentTaskId, parentPosition, status })
  const [a, hidden, b, peer, stage, loose] = await Promise.all([
    child('A', epic.id, 0), child('Hidden', epic.id, 1), child('B', epic.id, 2), child('Peer', other.id, 0),
    create('Stage child', { organizationId: seed.organizationId, parentTaskId: epic.id, parentPosition: 3,
      status: 'in_progress' }), create('Loose'),
  ])
  const pin = (taskId: string, columnId: string, position: number) => prisma.taskBoardPlacement.upsert({
    where: { taskId_boardId: { taskId, boardId: seed.board.id } },
    create: { taskId, boardId: seed.board.id, columnId, position }, update: { columnId, position },
  })
  const ids = [a.id, hidden.id, b.id, peer.id, loose.id]
  const pins = () => prisma.taskBoardPlacement.findMany({
    where: { boardId: seed.board.id }, select: { taskId: true, columnId: true, position: true },
    orderBy: [{ columnId: 'asc' }, { position: 'asc' }],
  })
  const order = async () => (await pins()).filter((p) => p.columnId === seed.boardColumnId && ids.includes(p.taskId))
    .map((p) => p.taskId)
  await Promise.all([b, loose, peer, a, hidden].map((task, i) => pin(task.id, seed.boardColumnId, i)))
  await pin(stage.id, doing.id, 7)
  const reorder = (beforeTaskId: string | null, columnId = seed.boardColumnId) =>
    reorderEpicInColumn(prisma, seed.member, { taskId: epic.id, columnId, beforeTaskId }, {
      isReadable: async (id) => id !== hidden.id,
    })
  return { prisma, seed, doing, create, epic, other, a, hidden, b, peer, stage, loose, pin, pins, order, reorder }
}

const preserved = (prisma: PrismaClient, projectId: string) => prisma.task.findMany({
  where: { projectId }, select: { id: true, status: true, parentTaskId: true, parentPosition: true }, orderBy: { id: 'asc' },
})

dbTest('epic projections move as blocks, preserving hidden children, sibling order and other stages', async (t) => {
  const { prisma, seed, epic, a, hidden, b, peer, loose, stage, pins, order, reorder } = await setup(t)
  const before = await preserved(prisma, seed.projectId)
  const otherStage = (await pins()).find((p) => p.taskId === stage.id)
  assert.ok(!('error' in await reorder(loose.id)))
  assert.deepEqual(await order(), [a.id, hidden.id, b.id, loose.id, peer.id])
  assert.ok(!('error' in await reorder(null)))
  assert.deepEqual(await order(), [loose.id, peer.id, a.id, hidden.id, b.id])
  assert.ok(!('error' in await reorder(peer.id)))
  assert.deepEqual(await order(), [loose.id, a.id, hidden.id, b.id, peer.id])
  assert.deepEqual(await preserved(prisma, seed.projectId), before)
  assert.deepEqual((await pins()).find((p) => p.taskId === stage.id), otherStage)
  assert.equal(await prisma.taskEvent.count({ where: { task: { projectId: seed.projectId } } }), 0)
  const result = await reorder(null)
  assert.deepEqual(result, { taskId: epic.id, columnId: seed.boardColumnId, projectId: seed.projectId })
})

dbTest('epic order refuses unreadable and cross-column targets without writes; empty epics use their own placement', async (t) => {
  const { prisma, seed, doing, epic, other, stage, loose, hidden, pins, reorder, create } = await setup(t)
  const before = await pins()
  assert.deepEqual(await reorder(stage.id), { error: 'GROUP_TARGET_INVALID' })
  assert.deepEqual(await reorder(null, seed.devColumnId), { error: 'COLUMN_NOT_FOUND' })
  assert.deepEqual(await reorder(hidden.id), { error: 'NOT_FOUND' })
  assert.deepEqual(await reorderEpicInColumn(prisma, seed.outsider, {
    taskId: epic.id, columnId: seed.boardColumnId, beforeTaskId: null,
  }, { isReadable: async () => true }), { error: 'NOT_FOUND' })
  assert.deepEqual(await reorderEpicInColumn(prisma, seed.member, {
    taskId: other.id, columnId: doing.id, beforeTaskId: null,
  }, { isReadable: async () => true }), { error: 'COLUMN_NOT_FOUND' })
  assert.deepEqual(await pins(), before)
  const empty = await create('Empty', { organizationId: seed.organizationId,
    typeId: (await prisma.task.findUniqueOrThrow({ where: { id: epic.id } })).typeId })
  const result = await reorderEpicInColumn(prisma, seed.member, {
    taskId: empty.id, columnId: seed.boardColumnId, beforeTaskId: loose.id,
  }, { isReadable: async () => true })
  assert.ok(!('error' in result))
  const column = (await pins()).filter((pin) => pin.columnId === seed.boardColumnId)
  assert.equal(column.findIndex((pin) => pin.taskId === empty.id) + 1,
    column.findIndex((pin) => pin.taskId === loose.id))
})

/** Every call enters its transaction before any call can acquire a task lock. */
const racingClient = (prisma: PrismaClient, expected: number) => {
  let arrived = 0
  let release = () => {}
  const ready = new Promise<void>((resolve) => { release = resolve })
  const client = new Proxy(prisma, { get: (target, key) => key === '$transaction'
    ? (write: (tx: Prisma.TransactionClient) => Promise<unknown>) => target.$transaction(async (tx) => {
        if (arrived < expected) {
          arrived += 1
          if (arrived === expected) release()
          await ready
        }
        return write(tx)
      }) : Reflect.get(target, key) })
  return { client, arrived: () => arrived }
}

dbTest('concurrent ordinary moves and epic block orders serialize without placement deadlocks', async (t) => {
  const { prisma, seed, epic, a, hidden, b, loose, order } = await setup(t)
  const tasks = await Promise.all(Array.from({ length: 4 }, (_, i) => prisma.task.create({ data: {
    organizationId: seed.organizationId, projectId: seed.projectId, title: `Move ${i}`, status: 'inbox',
  } })))
  const before = await preserved(prisma, seed.projectId)
  for (let round = 0; round < 4; round += 1) {
    const race = racingClient(prisma, 5)
    const results = await Promise.all([
      ...tasks.map((task, i) => moveProjectTaskToColumn(race.client, {
        taskId: task.id, organizationId: seed.organizationId, actorId: seed.memberId,
        columnId: seed.boardColumnId, position: i,
      })),
      reorderEpicInColumn(race.client, seed.member, {
        taskId: epic.id, columnId: seed.boardColumnId, beforeTaskId: loose.id,
      }, { isReadable: async () => true }),
    ])
    assert.equal(race.arrived(), 5)
    assert.ok(results.every((result) => !('error' in result)))
    const ordered = await order()
    const at = ordered.indexOf(a.id)
    assert.deepEqual(ordered.slice(at, at + 3), [a.id, hidden.id, b.id])
    const placements = await prisma.taskBoardPlacement.findMany({
      where: { boardId: seed.board.id, columnId: seed.boardColumnId }, select: { position: true },
    })
    assert.equal(new Set(placements.map((p) => p.position)).size, placements.length)
  }
  assert.deepEqual(await preserved(prisma, seed.projectId), before)
  assert.equal(await prisma.taskEvent.count({ where: { task: { projectId: seed.projectId }, eventType: 'status_changed' } }), 0)
})

dbTest('late board arrivals retry local discovery while provider transition is applied once', async (t) => {
  const { prisma, seed, doing, loose } = await setup(t)
  let attempts = 0
  let externalWrites = 0
  const client = new Proxy(prisma, { get: (target, key) => key === '$transaction'
    ? (write: (tx: Prisma.TransactionClient) => Promise<unknown>) => target.$transaction(async (tx) => {
        attempts += 1
        if (attempts === 1) await prisma.task.create({ data: {
          organizationId: seed.organizationId, projectId: seed.projectId, title: 'Late arrival', status: 'inbox',
        } })
        return write(tx)
      }) : Reflect.get(target, key) })
  const result = await moveProjectTaskToColumn(client, {
    taskId: loose.id, organizationId: seed.organizationId, actorId: seed.memberId, columnId: doing.id,
  }, { apply: async () => { externalWrites += 1; return null } })
  assert.ok(!('error' in result))
  assert.equal(attempts, 2)
  assert.equal(externalWrites, 1)
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: loose.id } })).status, 'in_progress')
})

dbTest('opposite board moves lock both pools in the same order and remove old placements', async (t) => {
  const { prisma, seed, loose } = await setup(t)
  const incoming = await prisma.task.create({ data: {
    organizationId: seed.organizationId, projectId: seed.projectId, boardId: seed.devBoard.id,
    title: 'Incoming', status: 'inbox',
  } })
  const race = racingClient(prisma, 2)
  const results = await Promise.all([
    moveProjectTaskToColumn(race.client, {
      taskId: loose.id, organizationId: seed.organizationId, actorId: seed.memberId, columnId: seed.devColumnId,
    }),
    moveProjectTaskToColumn(race.client, {
      taskId: incoming.id, organizationId: seed.organizationId, actorId: seed.memberId, columnId: seed.boardColumnId,
    }),
  ])
  assert.equal(race.arrived(), 2)
  assert.ok(results.every((result) => !('error' in result)))
  const pins = await prisma.taskBoardPlacement.findMany({
    where: { taskId: { in: [loose.id, incoming.id] } }, select: { taskId: true, boardId: true }, orderBy: { taskId: 'asc' },
  })
  assert.deepEqual(pins, [
    { taskId: loose.id, boardId: seed.devBoard.id }, { taskId: incoming.id, boardId: seed.board.id },
  ].sort((a, b) => a.taskId.localeCompare(b.taskId)))
})

dbTest('accepted provider moves reconcile past five pool changes; native moves retain bounded refusal', async (t) => {
  const { prisma, seed, doing, a, epic, loose, pin } = await setup(t)
  let attempts = 0
  let externalWrites = 0
  const client = new Proxy(prisma, { get: (target, key) => key === '$transaction'
    ? (write: (tx: Prisma.TransactionClient) => Promise<unknown>) => target.$transaction(async (tx) => {
        attempts += 1
        if (attempts <= 7) await prisma.task.create({ data: {
          organizationId: seed.organizationId, projectId: seed.projectId,
          title: `Pool arrival ${attempts}`, status: 'inbox',
        } })
        return write(tx)
      }) : Reflect.get(target, key) })
  const result = await moveProjectTaskToColumn(client, {
    taskId: a.id, organizationId: seed.organizationId, actorId: seed.memberId, columnId: doing.id,
  }, { apply: async () => {
    externalWrites += 1
    assert.equal(attempts, 0, 'the provider runs before the transaction locks')
    // Production apply writes its echo/fingerprint with the outer Prisma client.
    await prisma.task.update({ where: { id: a.id }, data: { detail: 'Provider accepted' } })
    return { ok: true }
  } })
  assert.ok(!('error' in result))
  assert.equal(attempts, 8, 'seven changed pools are followed by a stable reconciliation')
  assert.equal(externalWrites, 1)
  const task = await prisma.task.findUniqueOrThrow({ where: { id: a.id } })
  assert.equal(task.status, 'in_progress')
  assert.equal(task.detail, 'Provider accepted')
  assert.equal(task.assigneeUserId, seed.memberId)
  assert.equal(task.parentTaskId, epic.id)
  assert.equal(task.parentPosition, 0)
  const placement = await prisma.taskBoardPlacement.findUniqueOrThrow({
    where: { taskId_boardId: { taskId: a.id, boardId: seed.board.id } },
  })
  assert.equal(placement.columnId, doing.id)
  assert.equal(await prisma.taskEvent.count({ where: { taskId: a.id, eventType: 'status_changed' } }), 1)

  attempts = 0
  let nativeCalls = 0
  await pin(loose.id, seed.boardColumnId, 0)
  const nativeBefore = await prisma.task.findUniqueOrThrow({ where: { id: loose.id } })
  const nativePin = await prisma.taskBoardPlacement.findUniqueOrThrow({
    where: { taskId_boardId: { taskId: loose.id, boardId: seed.board.id } },
  })
  const native = await moveProjectTaskToColumn(client, {
    taskId: loose.id, organizationId: seed.organizationId, actorId: seed.memberId, columnId: doing.id,
  }, { apply: async () => { nativeCalls += 1; return null } })
  assert.deepEqual(native, { error: 'GROUP_CHANGED' })
  assert.equal(attempts, 5)
  assert.equal(nativeCalls, 1)
  assert.deepEqual(await prisma.task.findUniqueOrThrow({ where: { id: loose.id } }), nativeBefore)
  assert.deepEqual(await prisma.taskBoardPlacement.findUniqueOrThrow({
    where: { taskId_boardId: { taskId: loose.id, boardId: seed.board.id } },
  }), nativePin)
  assert.equal(await prisma.taskEvent.count({ where: { taskId: loose.id } }), 0)
})
