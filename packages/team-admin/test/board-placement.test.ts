import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient, type Task } from '@prisma/client'

import {
  createBoard,
  removeBoard,
  listBoardTasks,
  listBoards,
  moveProjectTaskToColumn,
  resolveBoardPlacement,
  resolveProjectTaskDetailPlacement,
  readTaskBoardLocations,
  resolveTaskHomeBoard,
  transitionProjectTask,
  updateBoard,
  withTaskBoardColumns,
} from '../src/index.js'
import { seedTaskActivity } from './task-activity-db-fixture.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const columns = [
  { id: 'todo-1', category: 'todo', position: 0 },
  { id: 'todo-2', category: 'todo', position: 1 },
  { id: 'doing-1', category: 'in_progress', position: 2 },
  { id: 'done-1', category: 'done', position: 3 },
]

test('a pin whose column still matches the status is honoured', () => {
  const placement = resolveBoardPlacement(
    { status: 'inbox', archivedAt: null },
    columns,
    { columnId: 'todo-2', position: 3 },
  )
  assert.deepEqual(placement, { columnId: 'todo-2', position: 3 })
})

// The bug this rule was moved server-side to fix: the client's `placeTask`
// honoured a pin whenever the column still *existed*, without checking its
// category still matched. A card somebody dragged into "In progress" that an
// agent run then completed stayed rendered in "In progress".
test('a pin whose column no longer matches the status is ignored', () => {
  const placement = resolveBoardPlacement(
    { status: 'done', archivedAt: null },
    columns,
    { columnId: 'doing-1', position: 0 },
  )
  assert.deepEqual(placement, { columnId: 'done-1', position: null })
})

test('an unpinned task falls to the first column of its category', () => {
  const placement = resolveBoardPlacement({ status: 'inbox', archivedAt: null }, columns, undefined)
  assert.deepEqual(placement, { columnId: 'todo-1', position: null })
})

// A board owns its tickets, so "this board has no Review column" can no longer
// mean "this ticket is on no board" — the card would exist nowhere. It falls
// back to the nearest stage the board does model, earlier first, so a board
// never claims work is further along than it is.
test('a category the board has no column for falls back to the nearest earlier one', () => {
  const reviewless = columns.filter((column) => column.category !== 'review')
  const placement = resolveBoardPlacement(
    { status: 'review', archivedAt: null },
    reviewless,
    undefined,
  )
  assert.deepEqual(placement, { columnId: 'doing-1', position: null })
})

test('with no earlier stage on the board the fallback looks forward', () => {
  const doneOnly = columns.filter((column) => column.category === 'done')
  const placement = resolveBoardPlacement(
    { status: 'inbox', archivedAt: null },
    doneOnly,
    undefined,
  )
  assert.deepEqual(placement, { columnId: 'done-1', position: null })
})

test('a board with no columns at all places nothing', () => {
  assert.equal(resolveBoardPlacement({ status: 'inbox', archivedAt: null }, [], undefined), null)
})

test('archived work belongs to no column on any board', () => {
  assert.equal(
    resolveBoardPlacement({ status: 'cancelled', archivedAt: null }, columns, undefined),
    null,
  )
  assert.equal(
    resolveBoardPlacement({ status: 'inbox', archivedAt: new Date() }, columns, undefined),
    null,
  )
})

type Seed = {
  organizationId: string
  projectId: string
  taskId: string
  userId: string
}

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const user = await prisma.user.create({
    data: { displayName: 'Board tester', email: `board-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({ data: { name: `boards-${suffix}` } })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, userId: user.id },
  })
  const project = await prisma.project.create({
    data: { name: `project-${suffix}`, organizationId: organization.id },
  })
  const task = await prisma.task.create({
    data: {
      organizationId: organization.id,
      projectId: project.id,
      status: 'inbox',
      title: 'Shared task',
    },
  })
  return {
    organizationId: organization.id,
    projectId: project.id,
    taskId: task.id,
    userId: user.id,
  }
}

const cleanup = async (prisma: PrismaClient, seeded: Seed): Promise<void> => {
  await prisma.organization.deleteMany({ where: { id: seeded.organizationId } })
  await prisma.user.deleteMany({ where: { id: seeded.userId } })
}

runDatabaseTest('a board shows only its own tickets', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const project = { id: seeded.projectId, organizationId: seeded.organizationId }
    // `listBoards` lazily seeds the default board for a project created
    // without one, which is what a project made before boards existed has.
    const [defaultBoard] = await listBoards(prisma, project)
    assert.ok(defaultBoard)
    const second = await createBoard(prisma, project, { name: 'Second' })
    assert.ok('columns' in second)

    // The seeded task has no `boardId`, which is what every writer that knows
    // nothing about boards produces — so it belongs to the default board.
    const onDefault = await listBoardTasks(prisma, defaultBoard, { limit: 50 })
    assert.deepEqual(
      onDefault.tasks.map((task) => task.id),
      [seeded.taskId],
    )
    assert.deepEqual((await listBoardTasks(prisma, second, { limit: 50 })).tasks, [])

    // A ticket made on the second board is on the second board and nowhere
    // else. This is the whole point of the change: before it, both boards drew
    // both cards.
    const own = await prisma.task.create({
      data: {
        organizationId: seeded.organizationId,
        projectId: seeded.projectId,
        boardId: second.id,
        status: 'inbox',
        title: 'Second-board work',
      },
    })
    assert.deepEqual(
      (await listBoardTasks(prisma, second, { limit: 50 })).tasks.map((task) => task.id),
      [own.id],
    )
    const unpinned = await prisma.task.findUniqueOrThrow({ where: { id: seeded.taskId } })
    const missing = { ...own, id: randomUUID(), boardId: randomUUID() }
    const wrongProject = { ...own, id: randomUUID(), projectId: randomUUID() }
    const locations = await readTaskBoardLocations(prisma, [own, unpinned, missing, wrongProject])
    assert.equal(locations.size, 2)
    assert.deepEqual(locations.get(own.id)?.board, { id: second.id, name: second.name })
    assert.equal(locations.get(unpinned.id)?.board.id, defaultBoard.id)
    const archived = { ...own, id: randomUUID(), archivedAt: new Date() }
    const results = await withTaskBoardColumns(prisma, [missing, own, archived, wrongProject])
    assert.deepEqual(results.map(row => [row.id, row.columnName, row.columnSystemNameKey]), [
      [missing.id, null, null],
      [own.id, locations.get(own.id)?.column, locations.get(own.id)?.columnSystemNameKey],
      [archived.id, null, null],
      [wrongProject.id, null, null],
    ])
    assert.deepEqual(
      (await listBoardTasks(prisma, defaultBoard, { limit: 50 })).tasks.map((task) => task.id),
      [seeded.taskId],
    )
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('task detail resolves the same board placement the board renders', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const project = { id: seeded.projectId, organizationId: seeded.organizationId }
    const [board] = await listBoards(prisma, project)
    assert.ok(board)
    const inProgress = board.columns.find((column) => column.category === 'in_progress')
    assert.ok(inProgress)
    await moveProjectTaskToColumn(prisma, {
      taskId: seeded.taskId,
      organizationId: seeded.organizationId,
      columnId: inProgress.id,
      actorId: seeded.userId,
      position: 2,
    })
    const task = await prisma.task.findUniqueOrThrow({ where: { id: seeded.taskId } })
    const rendered = (await listBoardTasks(prisma, board, { limit: 50 })).tasks
      .find((candidate) => candidate.id === seeded.taskId)
    assert.ok(rendered)
    assert.equal((await readTaskBoardLocations(prisma, [task])).get(task.id)?.column, inProgress.name)
    assert.deepEqual(await resolveProjectTaskDetailPlacement(prisma, task), {
      boardId: board.id,
      columnId: rendered.columnId,
      position: rendered.position,
    })
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a task without an explicit board resolves to the project default board', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const project = { id: seeded.projectId, organizationId: seeded.organizationId }
    const [defaultBoard] = await listBoards(prisma, project)
    assert.ok(defaultBoard)
    const task = await prisma.task.findUniqueOrThrow({ where: { id: seeded.taskId } })
    assert.deepEqual(
      await resolveProjectTaskDetailPlacement(prisma, task),
      { boardId: defaultBoard.id, columnId: defaultBoard.columns[0]?.id ?? null, position: null },
    )
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('changing the default keeps existing null-owned tickets on the old default', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const project = { id: seeded.projectId, organizationId: seeded.organizationId }
    const [oldDefault] = await listBoards(prisma, project)
    assert.ok(oldDefault)
    const nextDefault = await createBoard(prisma, project, { name: 'Next default' })
    assert.ok('columns' in nextDefault)

    const promoted = await updateBoard(prisma, seeded.projectId, nextDefault.id, {
      isDefault: true,
    })
    assert.ok(!('error' in promoted), JSON.stringify(promoted))

    const existing = await prisma.task.findUniqueOrThrow({ where: { id: seeded.taskId } })
    assert.equal(existing.boardId, oldDefault.id)
    assert.deepEqual(
      (await listBoardTasks(prisma, oldDefault, { limit: 50 })).tasks.map((task) => task.id),
      [seeded.taskId],
    )
    assert.deepEqual((await listBoardTasks(prisma, promoted, { limit: 50 })).tasks, [])

    const future = await prisma.task.create({
      data: {
        organizationId: seeded.organizationId,
        projectId: seeded.projectId,
        status: 'inbox',
        title: 'Created after the default changed',
      },
    })
    assert.equal(future.boardId, null)
    assert.deepEqual(
      (await listBoardTasks(prisma, promoted, { limit: 50 })).tasks.map((task) => task.id),
      [future.id],
    )
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a concurrent implicit-board write cannot cross a default switch', async () => {
  const setupPrisma = new PrismaClient()
  const switchPrisma = new PrismaClient()
  const writerPrisma = new PrismaClient()
  const seeded = await seed(setupPrisma)
  try {
    const project = { id: seeded.projectId, organizationId: seeded.organizationId }
    const [oldDefault] = await listBoards(setupPrisma, project)
    assert.ok(oldDefault)
    const nextDefault = await createBoard(setupPrisma, project, { name: 'Concurrent default' })
    assert.ok('columns' in nextDefault)

    let switching!: ReturnType<typeof updateBoard>
    let writing!: Promise<Task>
    const pending: Promise<unknown>[] = []
    const observe = <T>(promise: Promise<T>) => {
      pending.push(promise)
      void promise.catch(() => undefined)
      return promise
    }
    try {
      await setupPrisma.$transaction(async tx => {
        const [holder] = await tx.$queryRaw<{ pid: number }[]>`
          SELECT pg_backend_pid() AS pid FROM projects
          WHERE id = ${seeded.projectId}::uuid FOR UPDATE`
        assert.ok(holder)
        const waitForWriters = async (expected: number) => {
          const deadline = Date.now() + 3_000
          do {
            await tx.$executeRaw`SELECT pg_stat_clear_snapshot()`
            const [row] = await tx.$queryRaw<{ waiting: number }[]>`
              WITH RECURSIVE blocked(pid) AS (
                SELECT pid FROM pg_stat_activity WHERE ${holder.pid}::int = ANY(pg_blocking_pids(pid))
                UNION
                SELECT a.pid FROM pg_stat_activity a JOIN blocked b ON b.pid = ANY(pg_blocking_pids(a.pid))
              ) SELECT count(*)::int AS waiting FROM blocked`
            if ((row?.waiting ?? 0) >= expected) return
            await new Promise(resolve => setTimeout(resolve, 10))
          } while (Date.now() < deadline)
          assert.fail(`Expected ${expected} writers queued behind the held project row`)
        }
        switching = observe(updateBoard(switchPrisma, seeded.projectId, nextDefault.id, { isDefault: true }))
        await waitForWriters(1)
        writing = observe(writerPrisma.task.create({ data: {
          organizationId: seeded.organizationId, projectId: seeded.projectId,
          status: 'inbox', title: 'Written across the switch',
        } }))
        await waitForWriters(2)
      }, { timeout: 15_000 })
    } finally {
      await Promise.allSettled(pending)
    }
    const [promoted, created] = await Promise.all([switching, writing])
    assert.ok(!('error' in promoted), JSON.stringify(promoted))
    assert.equal(created.boardId, null)
    assert.equal(
      (await setupPrisma.task.findUniqueOrThrow({ where: { id: seeded.taskId } })).boardId,
      oldDefault.id,
    )
    assert.deepEqual(
      (await listBoardTasks(setupPrisma, promoted, { limit: 50 })).tasks
        .map(({ id }) => id),
      [created.id],
    )
  } finally {
    await cleanup(setupPrisma, seeded)
    await Promise.all([
      setupPrisma.$disconnect(),
      switchPrisma.$disconnect(),
      writerPrisma.$disconnect(),
    ])
  }
})

runDatabaseTest('dropping a ticket on another board’s column moves it there', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const project = { id: seeded.projectId, organizationId: seeded.organizationId }
    const [defaultBoard] = await listBoards(prisma, project)
    assert.ok(defaultBoard)
    const second = await createBoard(prisma, project, { name: 'Second' })
    assert.ok('columns' in second)
    const secondDoing = second.columns.find((column) => column.category === 'in_progress')
    assert.ok(secondDoing)

    // A column names its board, so this is how a ticket changes boards — the
    // personal assistant's `ticket_move` takes any columnId.
    const moved = await moveProjectTaskToColumn(prisma, {
      taskId: seeded.taskId,
      organizationId: seeded.organizationId,
      columnId: secondDoing.id,
      actorId: seeded.userId,
      position: 0,
    })
    assert.ok(!('error' in moved), JSON.stringify(moved))

    const onSecond = await listBoardTasks(prisma, second, { limit: 50 })
    assert.equal(onSecond.tasks[0]?.columnId, secondDoing.id)
    // It left the default board rather than being drawn on both.
    assert.deepEqual((await listBoardTasks(prisma, defaultBoard, { limit: 50 })).tasks, [])
    assert.equal(
      await prisma.taskBoardPlacement.count({
        where: { taskId: seeded.taskId, boardId: defaultBoard.id },
      }),
      0,
    )
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('explicitly moving a deleted board sends its tickets to the chosen board', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const project = { id: seeded.projectId, organizationId: seeded.organizationId }
    const [defaultBoard] = await listBoards(prisma, project)
    assert.ok(defaultBoard)
    const second = await createBoard(prisma, project, { name: 'Second' })
    assert.ok('columns' in second)
    await prisma.task.update({
      where: { id: seeded.taskId },
      data: { boardId: second.id },
    })

    const deleted = await removeBoard(prisma, seeded.projectId, second.id, { action: 'move', targetBoardId: defaultBoard.id })
    assert.ok(!('error' in deleted), JSON.stringify(deleted))

    // ON DELETE SET NULL, never CASCADE: deleting a board has never deleted
    // work, and its tickets land back where the project opens.
    assert.deepEqual(
      (await listBoardTasks(prisma, defaultBoard, { limit: 50 })).tasks.map((task) => task.id),
      [seeded.taskId],
    )
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('completing a task moves it to Done on a board it was pinned on', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const project = { id: seeded.projectId, organizationId: seeded.organizationId }
    const [board] = await listBoards(prisma, project)
    assert.ok(board)
    const doing = board.columns.find((column) => column.category === 'in_progress')
    const done = board.columns.find((column) => column.category === 'done')
    assert.ok(doing && done)

    await moveProjectTaskToColumn(prisma, {
      taskId: seeded.taskId,
      organizationId: seeded.organizationId,
      columnId: doing.id,
      actorId: seeded.userId,
      position: 0,
    })
    const pinned = await listBoardTasks(prisma, board, { limit: 50 })
    assert.equal(pinned.tasks[0]?.columnId, doing.id)

    // What an agent run does at the end of its work: it writes `status` and
    // knows nothing about boards.
    const completed = await transitionProjectTask(prisma, {
      taskId: seeded.taskId,
      organizationId: seeded.organizationId,
      status: 'done',
      actorId: seeded.userId,
    })
    assert.ok(!('error' in completed), JSON.stringify(completed))

    const after = await listBoardTasks(prisma, board, { limit: 50 })
    assert.equal(after.tasks[0]?.columnId, done.id)
    // The stale pin is gone, not merely ignored.
    assert.equal(
      await prisma.taskBoardPlacement.count({
        where: { taskId: seeded.taskId, columnId: doing.id },
      }),
      0,
    )
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a ticket\'s home board is its own, else the project\'s default, else none', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTaskActivity(prisma)
  t.after(async () => {
    await s.cleanup()
    await prisma.$disconnect()
  })
  assert.deepEqual(await resolveTaskHomeBoard(prisma, { projectId: s.projectId, boardId: null }), s.board)
  assert.deepEqual(await resolveTaskHomeBoard(prisma, { projectId: s.projectId, boardId: s.devBoard.id }), s.devBoard)
  assert.equal(await resolveTaskHomeBoard(prisma, { projectId: null, boardId: null }), null, 'a projectless task has none')
  // Another project's board is never this task's home.
  assert.equal(await resolveTaskHomeBoard(prisma, { projectId: s.projectId, boardId: s.otherProjectBoard.id }), null)
})
