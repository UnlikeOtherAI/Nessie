import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import {
  countEpicTickets,
  findBoard,
  listBoardTasks,
  listBoardTaskTypes,
  loadEpicBoard,
  projectReadableParents,
  searchProjectTasks,
  seedBoardTaskTypes,
  withBoardEpics,
  type BoardRef,
  type TicketReadable,
} from '../src/index.js'
import { seedTaskActivity, type TaskActivitySeed } from './task-activity-db-fixture.js'

/**
 * The reads that show an epic or a ticket's link to one
 * (docs/standards/ticket-types-and-epics.md → "Reads"): the board read's
 * `epics`, a page's links, an epic's count and the one ticket search's
 * filters — each as one reader may read them, so an id never confirms a
 * ticket exists.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Ctx = {
  prisma: PrismaClient
  s: TaskActivitySeed
  types: { bug: string; feature: string; epic: string }
  devTypes: { bug: string; feature: string; epic: string }
}

const typesOf = async (prisma: PrismaClient, board: BoardRef) => {
  const types = await listBoardTaskTypes(prisma, board.id)
  const keyed = (key: string) => types.find((type) => type.systemNameKey === key)!.id
  return { bug: keyed('bug'), feature: keyed('feature'), epic: keyed('epic') }
}

const setup = async (t: { after: (fn: () => Promise<void>) => void }): Promise<Ctx> => {
  const prisma = new PrismaClient()
  const s = await seedTaskActivity(prisma)
  t.after(async () => {
    await s.cleanup()
    await prisma.$disconnect()
  })
  await prisma.$transaction((tx) => seedBoardTaskTypes(tx, s.board))
  await prisma.$transaction((tx) => seedBoardTaskTypes(tx, s.devBoard))
  return { prisma, s, types: await typesOf(prisma, s.board), devTypes: await typesOf(prisma, s.devBoard) }
}

type TicketData = {
  typeId?: string | null
  boardId?: string | null
  parentTaskId?: string | null
  iterationId?: string | null
  status?: 'inbox' | 'todo' | 'in_progress' | 'done' | 'cancelled'
  archivedAt?: Date | null
  updatedAt?: Date
}

const ticket = async ({ prisma, s }: Ctx, title: string, data: TicketData = {}): Promise<string> =>
  (await prisma.task.create({
    data: { organizationId: s.organizationId, projectId: s.projectId, title, status: 'inbox', ...data },
    select: { id: true },
  })).id

const everyone: TicketReadable = async () => true
const allBut = (...hidden: string[]): TicketReadable => async (task) => !hidden.includes(task.id)

runDatabaseTest('a board read\'s epics: its own, and the ones a sprint or the cap left out, with progress', async (t) => {
  const ctx = await setup(t)
  const { prisma, s, types } = ctx
  const board = (await findBoard(prisma, s.projectId, s.board.id))!
  const epicBoard = (await loadEpicBoard(prisma, s.board.id))!
  const sprint = await prisma.iteration.create({
    data: { projectId: s.projectId, organizationId: s.organizationId, name: 'Sprint 1', position: 0, status: 'active' },
  })
  const epic = await ticket(ctx, 'Payments revamp', { typeId: types.epic, updatedAt: new Date('2026-01-01') })
  const open = await ticket(ctx, 'Card form', { typeId: types.feature, parentTaskId: epic, iterationId: sprint.id })
  await ticket(ctx, 'Saved cards', { typeId: types.feature, parentTaskId: epic, status: 'done' })
  await ticket(ctx, 'Old refunds', { typeId: types.feature, parentTaskId: epic, status: 'done', archivedAt: new Date() })
  await ticket(ctx, 'Dropped', { typeId: types.feature, parentTaskId: epic, status: 'cancelled' })
  const hidden = await ticket(ctx, 'Private', { typeId: types.feature, parentTaskId: epic })

  // The whole board: the epic is a card, and its progress counts what the
  // reader may read — cancelled left out, an archived done counted.
  const whole = await listBoardTasks(prisma, board, { limit: 50 })
  const read = await withBoardEpics(prisma, epicBoard, whole.tasks, { isReadable: allBut(hidden) })
  assert.equal(read.epics.length, 1)
  const [summary] = read.epics
  assert.deepEqual(
    [summary?.id, summary?.title, summary?.type.role, summary?.status, summary?.columnId, summary?.progress],
    [epic, 'Payments revamp', 'epic', 'inbox', s.boardColumnId, { total: 3, done: 2 }],
  )
  assert.deepEqual((await withBoardEpics(prisma, epicBoard, whole.tasks, { isReadable: everyone })).epics[0]?.progress,
    { total: 4, done: 2 }, 'the private ticket counts for a reader who may read it')

  // A sprint's read: the epic is in no sprint, so it comes as context.
  const inSprint = await listBoardTasks(prisma, board, { limit: 50, iterationId: sprint.id })
  assert.deepEqual(inSprint.tasks.map((task) => task.id), [open])
  const sprintRead = await withBoardEpics(prisma, epicBoard, inSprint.tasks, { isReadable: everyone })
  assert.deepEqual(sprintRead.epics.map((entry) => entry.id), [epic])
  assert.equal(sprintRead.tasks[0]?.parentTaskId, epic)

  // The cap: the oldest card — the epic — falls off the page, and still comes as context.
  const capped = await listBoardTasks(prisma, board, { limit: 2 })
  assert.equal(capped.truncated, true)
  assert.ok(!capped.tasks.some((task) => task.id === epic))
  const cappedRead = await withBoardEpics(prisma, epicBoard, capped.tasks, { isReadable: everyone })
  assert.deepEqual(cappedRead.epics.map((entry) => entry.id), [epic])

  // An epic the reader may not read is no epic to them: its tickets sit at the top.
  const unreadable = await withBoardEpics(prisma, epicBoard, whole.tasks, { isReadable: allBut(epic) })
  assert.deepEqual(unreadable.epics, [])
  assert.ok(unreadable.tasks.every((task) => task.parentTaskId === null))

  assert.equal(await countEpicTickets(prisma, { id: epic, projectId: s.projectId }, { isReadable: allBut(hidden) }), 4)
})

runDatabaseTest('a link names only a readable epic of the ticket\'s own board, on any page', async (t) => {
  const ctx = await setup(t)
  const { prisma, s, types, devTypes } = ctx
  const epic = await ticket(ctx, 'Payments revamp', { typeId: types.epic })
  const devEpic = await ticket(ctx, 'Dev epic', { typeId: devTypes.epic, boardId: s.devBoard.id })
  const bug = await ticket(ctx, 'Crash', { typeId: types.bug })
  // Links from before epics, which no writer allows now.
  const linked = await ticket(ctx, 'In the epic', { parentTaskId: epic })
  const acrossBoards = await ticket(ctx, 'Other board\'s epic', { parentTaskId: devEpic })
  const toABug = await ticket(ctx, 'Under a bug', { parentTaskId: bug })
  const onDev = await ticket(ctx, 'On Dev', { boardId: s.devBoard.id, parentTaskId: devEpic })

  const page = await prisma.task.findMany({
    where: { id: { in: [linked, acrossBoards, toABug, onDev] } },
    select: { id: true, projectId: true, boardId: true, parentTaskId: true },
  })
  const parents = async (isReadable: TicketReadable) => new Map(
    (await projectReadableParents(prisma, page, { isReadable })).map((row) => [row.id, row.parentTaskId]),
  )
  const read = await parents(everyone)
  assert.deepEqual(
    [read.get(linked), read.get(acrossBoards), read.get(toABug), read.get(onDev)],
    [epic, null, null, devEpic],
  )
  const restricted = await parents(allBut(epic))
  assert.deepEqual([restricted.get(linked), restricted.get(onDev)], [null, devEpic])
})

runDatabaseTest('the one ticket search narrows by type, epic and board, with or without text', async (t) => {
  const ctx = await setup(t)
  const { prisma, s, types } = ctx
  const epic = await ticket(ctx, 'Payments revamp', { typeId: types.epic })
  const secondEpic = await ticket(ctx, 'Search revamp', { typeId: types.epic })
  const child = await ticket(ctx, 'Card form', { typeId: types.feature, parentTaskId: epic })
  const archivedChild = await ticket(ctx, 'Old card form', {
    typeId: types.feature, parentTaskId: epic, status: 'done', archivedAt: new Date(),
  })
  const loose = await ticket(ctx, 'Crash on pay', { typeId: types.bug })
  const untyped = await ticket(ctx, 'Loose note')
  const search = (filters: Parameters<typeof searchProjectTasks>[2], isReadable: TicketReadable = everyone) =>
    searchProjectTasks(prisma, s.organizationId, filters, {
      projectIds: [s.projectId], isReadable: (task) => isReadable({ id: task.id, runId: task.runId ?? null }),
    }).then((page) => page.data.map((task) => task.id).sort())
  const ids = (...list: string[]) => [...list].sort()
  const nativeTickets = [s.nativeTaskId, s.mirroredTaskId]

  // Filters alone are a query.
  assert.deepEqual(await search({ isEpic: true }), ids(epic, secondEpic))
  assert.deepEqual(await search({ isEpic: false }), ids(child, loose, untyped, ...nativeTickets))
  assert.deepEqual(await search({ typeId: 'none' }), ids(untyped, ...nativeTickets))
  assert.deepEqual(await search({ typeId: types.bug }), ids(loose))
  assert.deepEqual(await search({ parentTaskId: epic }), ids(child))
  assert.deepEqual(await search({ parentTaskId: epic, includeArchived: true }), ids(child, archivedChild))
  assert.deepEqual(
    await search({ parentTaskId: 'none', isEpic: false, boardId: s.board.id }),
    ids(loose, untyped, ...nativeTickets),
    '"Add existing…": the board\'s tickets in no epic',
  )
  assert.deepEqual(await search({ boardId: s.devBoard.id }), [])
  // Text and filters together.
  assert.deepEqual(await search({ text: 'revamp', isEpic: true }), ids(epic, secondEpic))
  assert.deepEqual(await search({ text: 'card', parentTaskId: epic }), ids(child))
  assert.deepEqual(await search({ text: 'pay', isEpic: false }), ids(loose))
  // An epic the reader may not read, or no epic at all, lists nothing.
  assert.deepEqual(await search({ parentTaskId: epic }, allBut(epic)), [])
  assert.deepEqual(await search({ parentTaskId: loose }), [])
  assert.deepEqual(await search({ parentTaskId: 'not-a-uuid' }), [])
})
