import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { ParentChangedTaskEventPayloadSchema } from '@nessie/schemas'

import {
  createBoardTaskType,
  createProjectTask,
  deleteBoardTaskType,
  listBoardTaskTypes,
  moveProjectTaskToColumn,
  removeBoard,
  seedBoardTaskTypes,
  setProjectTaskIteration,
  updateBoard,
  updateProjectTask,
  type BoardRef,
  type ParentReadable,
} from '../src/index.js'
import { eventsOf, seedTaskActivity, type TaskActivitySeed } from './task-activity-db-fixture.js'

/**
 * Epics are tickets whose type holds tickets, one level deep, on one board
 * (docs/standards/ticket-types-and-epics.md → "The hierarchy"). Every rule
 * is the one writer's, so each is asked here of the writers every door calls
 * — create, update, move, the sprint select, a type's delete, a board's
 * default change and its removal — against a real database.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Types = { bug: string; feature: string; epic: string }

type Ctx = {
  prisma: PrismaClient
  s: TaskActivitySeed
  main: Types
  dev: Types
}

const typesOf = async (prisma: PrismaClient, board: BoardRef): Promise<Types> => {
  const types = await listBoardTaskTypes(prisma, board.id)
  const keyed = (key: string) => {
    const found = types.find((type) => type.systemNameKey === key)
    assert.ok(found, `board ${board.id} has its built-in ${key}`)
    return found.id
  }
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
  return { prisma, s, main: await typesOf(prisma, s.board), dev: await typesOf(prisma, s.devBoard) }
}

type TicketData = {
  typeId?: string | null
  boardId?: string | null
  parentTaskId?: string | null
  iterationId?: string | null
  status?: 'inbox' | 'todo' | 'done' | 'cancelled'
  archivedAt?: Date | null
}

/** A ticket as any door could have left it, written directly. */
const ticket = async ({ prisma, s }: Ctx, title: string, data: TicketData = {}): Promise<string> =>
  (await prisma.task.create({
    data: { organizationId: s.organizationId, projectId: s.projectId, title, status: 'inbox', ...data },
    select: { id: true },
  })).id

const update = (
  { prisma, s }: Ctx,
  taskId: string,
  fields: Parameters<typeof updateProjectTask>[1]['fields'],
  parentReadable?: ParentReadable,
) => updateProjectTask(prisma, {
  taskId,
  organizationId: s.organizationId,
  fields,
  actorId: s.memberId,
  origin: { kind: 'session' },
  ...(parentReadable ? { parentReadable } : {}),
})

const create = ({ prisma, s }: Ctx, extra: Partial<Parameters<typeof createProjectTask>[1]>) =>
  createProjectTask(prisma, {
    actorContext: { actor: { actorId: s.memberId, actorType: 'user' } } as never,
    organizationId: s.organizationId,
    createdByUserId: s.memberId,
    projectId: s.projectId,
    title: 'New ticket',
    origin: { kind: 'session' },
    ...extra,
  })

const move = ({ prisma, s }: Ctx, taskId: string, columnId: string) => moveProjectTaskToColumn(prisma, {
  taskId, organizationId: s.organizationId, columnId, actorId: s.memberId, origin: { kind: 'session' },
})

const row = ({ prisma }: Ctx, id: string) => prisma.task.findUniqueOrThrow({
  where: { id },
  select: { boardId: true, parentTaskId: true, typeId: true, iterationId: true },
})

const makeColumn = (prisma: PrismaClient, board: BoardRef, name: string, category: 'todo' | 'in_progress', position: number) =>
  prisma.boardColumn.create({
    data: { boardId: board.id, organizationId: board.organizationId, name, category, position },
    select: { id: true },
  })

const makeSprint = ({ prisma, s }: Ctx) => prisma.iteration.create({
  data: { projectId: s.projectId, organizationId: s.organizationId, name: 'Sprint 1', position: 0, status: 'active' },
  select: { id: true },
})

runDatabaseTest('H1–H7: each rule is refused with its code and field, and a refusal writes nothing', async (t) => {
  const ctx = await setup(t)
  const { prisma, s, main, dev } = ctx
  const epic = await ticket(ctx, 'Payments revamp', { typeId: main.epic })
  const otherEpic = await ticket(ctx, 'Search revamp', { typeId: main.epic })
  const bug = await ticket(ctx, 'Checkout crash', { typeId: main.bug })
  const child = await ticket(ctx, 'Card form', { typeId: main.feature })
  const devEpic = await ticket(ctx, 'Dev epic', { typeId: dev.epic, boardId: s.devBoard.id })
  const cancelled = await ticket(ctx, 'Dropped epic', { typeId: main.epic, status: 'cancelled' })
  const shipped = await ticket(ctx, 'Shipped epic', { typeId: main.epic, status: 'done', archivedAt: new Date() })
  const projectless = (await prisma.task.create({
    data: { organizationId: s.organizationId, title: 'Run task', status: 'inbox' },
    select: { id: true },
  })).id
  const refused = (error: string, field: string) => ({ error, field })

  // H1 is the storage's own: no door can make a ticket its own parent.
  await assert.rejects(
    prisma.task.update({ where: { id: child }, data: { parentTaskId: child } }),
    /tasks_parent_not_self/,
  )
  // The writer answers it in the words that fit what the ticket is.
  assert.deepEqual(await update(ctx, child, { parentTaskId: child }), refused('PARENT_NOT_EPIC', 'parentTaskId'))
  assert.deepEqual(await update(ctx, epic, { parentTaskId: epic }), refused('EPIC_CANNOT_HAVE_PARENT', 'parentTaskId'))
  // H2 — a parent is an epic.
  assert.deepEqual(await update(ctx, child, { parentTaskId: bug }), refused('PARENT_NOT_EPIC', 'parentTaskId'))
  // H3 — an epic is in no epic.
  assert.deepEqual(
    await update(ctx, otherEpic, { parentTaskId: epic }),
    refused('EPIC_CANNOT_HAVE_PARENT', 'parentTaskId'),
  )
  // H4 — an epic and its tickets share a home board.
  assert.deepEqual(await update(ctx, child, { parentTaskId: devEpic }), refused('PARENT_OTHER_BOARD', 'parentTaskId'))
  // H5 — a new epic is open: cancelled, failed or archived ones take nothing new.
  assert.deepEqual(await update(ctx, child, { parentTaskId: cancelled }), refused('PARENT_CLOSED', 'parentTaskId'))
  assert.deepEqual(await update(ctx, child, { parentTaskId: shipped }), refused('PARENT_CLOSED', 'parentTaskId'))
  // H7 — an id that names no epic the caller may read is not found, whatever it names.
  for (const missing of [randomUUID(), 'not-a-uuid']) {
    assert.deepEqual(await update(ctx, child, { parentTaskId: missing }), refused('PARENT_NOT_FOUND', 'parentTaskId'))
  }
  assert.deepEqual(
    await update(ctx, child, { parentTaskId: epic }, async () => false),
    refused('PARENT_NOT_FOUND', 'parentTaskId'),
    'an epic the door would not show its caller does not exist for them',
  )
  assert.deepEqual(
    await update(ctx, projectless, { parentTaskId: epic }),
    refused('PARENT_NOT_FOUND', 'parentTaskId'),
    'a projectless task has no board, so no epic',
  )
  assert.equal((await row(ctx, child)).parentTaskId, null, 'no refusal wrote a link')
  assert.deepEqual(await eventsOf(prisma, child, 'parent_changed'), [])

  // The link, which the door's own gate may read.
  const linked = await update(ctx, child, { parentTaskId: epic }, async (id) => id === epic)
  assert.ok(!('error' in linked), JSON.stringify(linked))
  assert.equal(linked.parentTaskId, epic)
  // H6 — an epic holding tickets keeps an epic type, and says how many it holds.
  assert.deepEqual(await update(ctx, epic, { typeId: main.bug }), { error: 'EPIC_HAS_CHILDREN', field: 'typeId', count: 1 })
  assert.deepEqual(await update(ctx, epic, { typeId: null }), { error: 'EPIC_HAS_CHILDREN', field: 'typeId', count: 1 })
  // H3 by a type change: a ticket becoming an epic leaves its epic in the same write…
  assert.deepEqual(await update(ctx, child, { typeId: main.epic }), refused('EPIC_CANNOT_HAVE_PARENT', 'typeId'))
  assert.equal((await row(ctx, child)).typeId, main.feature)
  // …which one patch does.
  const promoted = await update(ctx, child, { typeId: main.epic, parentTaskId: null })
  assert.ok(!('error' in promoted), JSON.stringify(promoted))
  assert.deepEqual([promoted.parentTaskId, promoted.type?.id], [null, main.epic])
  // Empty again, the old epic may become anything.
  const demoted = await update(ctx, epic, { typeId: main.bug })
  assert.ok(!('error' in demoted), JSON.stringify(demoted))

  const history = await eventsOf(prisma, child, 'parent_changed')
  assert.deepEqual(
    history.map((event) => [event.from, event.to, event.reason]),
    [[null, epic, undefined], [epic, null, undefined]],
  )
  for (const event of history) {
    assert.ok(ParentChangedTaskEventPayloadSchema.safeParse(event).success, JSON.stringify(event))
    assert.equal(event.by, s.memberId)
    assert.deepEqual(event.origin, { kind: 'session' })
  }
  // Setting the same epic again writes nothing.
  const again = await update(ctx, promoted.id, { parentTaskId: null })
  assert.ok(!('error' in again))
  assert.equal((await eventsOf(prisma, child, 'parent_changed')).length, 2)
})

runDatabaseTest('H8: an epic is in no sprint — a create or a sprint change is refused, becoming one leaves it', async (t) => {
  const ctx = await setup(t)
  const { prisma, s, main } = ctx
  const sprint = await makeSprint(ctx)

  assert.deepEqual(
    await create(ctx, { typeId: main.epic, iterationId: sprint.id }),
    { error: 'EPIC_NOT_IN_ITERATION', field: 'iterationId' },
  )
  const epic = await create(ctx, { title: 'Payments revamp', typeId: main.epic })
  assert.ok(!('error' in epic), JSON.stringify(epic))
  const plan = (taskId: string, iterationId: string | null) =>
    setProjectTaskIteration(prisma, { taskId, organizationId: s.organizationId, iterationId })
  assert.deepEqual(await plan(epic.id, sprint.id), { error: 'EPIC_NOT_IN_ITERATION', field: 'iterationId' })
  assert.equal((await row(ctx, epic.id)).iterationId, null)
  assert.ok(!('error' in await plan(epic.id, null)), 'taking an epic out of no sprint is no refusal')

  // A ticket in the epic, and in the sprint: only an epic stays out.
  const child = await create(ctx, { title: 'Card form', typeId: main.feature, parentTaskId: epic.id, iterationId: sprint.id })
  assert.ok(!('error' in child), JSON.stringify(child))
  assert.deepEqual([child.parentTaskId, child.iterationId], [epic.id, sprint.id])
  const [created] = await eventsOf(prisma, child.id, 'created')
  assert.equal(created?.parentTaskId, epic.id, 'the created event names the epic it landed in')

  // A sprint's ticket made an epic leaves the sprint in the same write.
  const planned = await create(ctx, { title: 'Refunds', typeId: main.feature, iterationId: sprint.id })
  assert.ok(!('error' in planned))
  const promoted = await update(ctx, planned.id, { typeId: main.epic })
  assert.ok(!('error' in promoted), JSON.stringify(promoted))
  assert.deepEqual([promoted.type?.id, promoted.iterationId], [main.epic, null])
})

runDatabaseTest('a move to another board takes a ticket out of its epic; an epic holding tickets stays', async (t) => {
  const ctx = await setup(t)
  const { prisma, s, main, dev } = ctx
  const doing = await makeColumn(prisma, s.board, 'Doing', 'in_progress', 1)
  const epic = await ticket(ctx, 'Payments revamp', { typeId: main.epic })
  const child = await ticket(ctx, 'Card form', { typeId: main.feature, parentTaskId: epic })

  // Between its own board's columns, a default-board ticket (boardId null)
  // writes its board's id and nothing of the tree moves.
  const within = await move(ctx, child, doing.id)
  assert.ok(!('error' in within), JSON.stringify(within))
  assert.deepEqual([within.boardId, within.parentTaskId, within.leftEpicId], [s.board.id, epic, null])
  assert.deepEqual(await eventsOf(prisma, child, 'parent_changed'), [])

  // An epic that holds tickets stays on its board, before anything is written.
  assert.deepEqual(await move(ctx, epic, s.devColumnId), { error: 'EPIC_HAS_CHILDREN', field: 'columnId', count: 1 })
  assert.deepEqual(await row(ctx, epic), { boardId: null, parentTaskId: null, typeId: main.epic, iterationId: null })

  // A ticket moved to another board leaves its epic, and the history says why.
  const away = await move(ctx, child, s.devColumnId)
  assert.ok(!('error' in away), JSON.stringify(away))
  assert.deepEqual(
    [away.boardId, away.parentTaskId, away.leftEpicId, away.type?.id],
    [s.devBoard.id, null, epic, dev.feature],
  )
  const [left] = await eventsOf(prisma, child, 'parent_changed')
  assert.ok(ParentChangedTaskEventPayloadSchema.safeParse(left).success, JSON.stringify(left))
  assert.deepEqual([left?.from, left?.to, left?.reason, left?.by], [epic, null, 'moved_board', s.memberId])

  // Empty now, the epic moves too, and stays an epic on its new board.
  const epicAway = await move(ctx, epic, s.devColumnId)
  assert.ok(!('error' in epicAway), JSON.stringify(epicAway))
  assert.deepEqual([epicAway.boardId, epicAway.type?.id, epicAway.leftEpicId], [s.devBoard.id, dev.epic, null])
})

runDatabaseTest('promoting another default board leaves a tree on the old default whole', async (t) => {
  const ctx = await setup(t)
  const { prisma, s, main, dev } = ctx
  const doing = await makeColumn(prisma, s.board, 'Doing', 'in_progress', 1)
  const epic = await ticket(ctx, 'Payments revamp', { typeId: main.epic })
  const child = await ticket(ctx, 'Card form', { typeId: main.feature, parentTaskId: epic })

  const promoted = await updateBoard(prisma, s.projectId, s.devBoard.id, { isDefault: true })
  assert.ok(!('error' in promoted), JSON.stringify(promoted))
  // Both were the default board's by `null`; both are materialised to it, so H4 holds.
  assert.deepEqual(
    [await row(ctx, epic), await row(ctx, child)].map((ticketRow) => [ticketRow.boardId, ticketRow.parentTaskId]),
    [[s.board.id, null], [s.board.id, epic]],
  )
  // The old board's tickets may still join it; the new default's may not.
  const sibling = await ticket(ctx, 'Refunds', { typeId: main.feature, boardId: s.board.id })
  const joined = await update(ctx, sibling, { parentTaskId: epic })
  assert.ok(!('error' in joined), JSON.stringify(joined))
  const newcomer = await ticket(ctx, 'On the new default', { typeId: dev.feature })
  assert.deepEqual(await update(ctx, newcomer, { parentTaskId: epic }), { error: 'PARENT_OTHER_BOARD', field: 'parentTaskId' })

  // A move between two of the old board's columns keeps its type and epic.
  const moved = await move(ctx, child, doing.id)
  assert.ok(!('error' in moved), JSON.stringify(moved))
  assert.deepEqual(
    [moved.boardId, moved.parentTaskId, moved.type?.id, moved.leftEpicId],
    [s.board.id, epic, main.feature, null],
  )
  assert.deepEqual(await eventsOf(prisma, child, 'parent_changed'), [])
})

runDatabaseTest('removal\'s move keeps every tree and clears a link that points outside the pool', async (t) => {
  const ctx = await setup(t)
  const { prisma, s, main } = ctx
  const doomed = await prisma.board.create({
    data: { projectId: s.projectId, organizationId: s.organizationId, name: 'Doomed', isDefault: false, position: 2 },
    select: { id: true, projectId: true, organizationId: true },
  })
  await makeColumn(prisma, doomed, 'To do', 'todo', 0)
  await prisma.$transaction((tx) => seedBoardTaskTypes(tx, doomed))
  const doomedTypes = await typesOf(prisma, doomed)
  const epic = await ticket(ctx, 'Doomed epic', { boardId: doomed.id, typeId: doomedTypes.epic })
  const child = await ticket(ctx, 'Doomed ticket', { boardId: doomed.id, typeId: doomedTypes.feature, parentTaskId: epic })
  // A link from before epics: a doomed-board ticket naming the default board's
  // epic, which no writer would allow now.
  const outside = await ticket(ctx, 'Default-board epic', { typeId: main.epic })
  const stale = await ticket(ctx, 'Stale link', { boardId: doomed.id, typeId: doomedTypes.feature, parentTaskId: outside })

  assert.deepEqual(
    await removeBoard(prisma, s.projectId, doomed.id, { action: 'move', targetBoardId: s.devBoard.id }, s.memberId),
    { ok: true },
  )
  const [movedEpic, movedChild, movedStale] = await Promise.all([epic, child, stale].map((id) => row(ctx, id)))
  assert.deepEqual(
    [movedEpic.boardId, movedChild.boardId, movedChild.parentTaskId],
    [s.devBoard.id, s.devBoard.id, epic],
    'the tree moved whole',
  )
  assert.deepEqual([movedStale.boardId, movedStale.parentTaskId], [s.devBoard.id, null], 'the stale link is gone')
  const carried = await prisma.taskType.findUniqueOrThrow({
    where: { id: movedEpic.typeId! },
    select: { role: true, boardId: true },
  })
  assert.deepEqual([carried.role, carried.boardId], ['epic', s.devBoard.id], 'the epic is still an epic of its new board')
  assert.equal((await row(ctx, outside)).boardId, null, 'the other board\'s epic is untouched')
})

runDatabaseTest('deleting a type refuses a replacement that would break the tree, and names how much', async (t) => {
  const ctx = await setup(t)
  const { prisma, s, main } = ctx
  const epic = await ticket(ctx, 'Payments revamp', { typeId: main.epic })
  await ticket(ctx, 'Card form', { typeId: main.feature, parentTaskId: epic })
  const remove = (typeId: string, replacementTypeId: string | null) =>
    deleteBoardTaskType(prisma, s.board, typeId, { replacementTypeId }, { userId: s.memberId })

  // H6: the epic type's epics hold tickets, so only an epic type replaces it.
  for (const replacement of [main.bug, null]) {
    assert.deepEqual(await remove(main.epic, replacement), { error: 'TYPE_REPLACEMENT_INVALID', epicsWithChildren: 1 })
  }
  // H3: Feature's tickets are in an epic, so they cannot all become epics.
  assert.deepEqual(await remove(main.feature, main.epic), { error: 'TYPE_REPLACEMENT_INVALID', ticketsWithParent: 1 })
  assert.equal((await listBoardTaskTypes(prisma, s.board.id)).length, 3, 'a refusal deletes nothing')

  // A second epic type is one; its epics keep their tickets.
  const initiative = await createBoardTaskType(prisma, s.board, {
    name: 'Initiative', icon: 'epic', role: 'epic', createdByUserId: s.memberId,
  })
  assert.ok(!('error' in initiative), JSON.stringify(initiative))
  assert.equal(initiative.role, 'epic', 'the role is chosen once, on create')
  assert.deepEqual(await remove(main.epic, initiative.id), { ok: true, ticketCount: 1 })
  assert.equal((await row(ctx, epic)).typeId, initiative.id)
  const holding = (await listBoardTaskTypes(prisma, s.board.id)).find((type) => type.id === initiative.id)
  assert.equal(holding?.epicsHoldingTickets, 1, 'the settings read counts the epics holding tickets')

  // Tickets that become epics by the replacement leave their sprints (H8).
  const sprint = await makeSprint(ctx)
  const planned = await ticket(ctx, 'Sprint bug', { typeId: main.bug, iterationId: sprint.id })
  assert.deepEqual(await remove(main.bug, initiative.id), { ok: true, ticketCount: 1 })
  assert.deepEqual([(await row(ctx, planned)).typeId, (await row(ctx, planned)).iterationId], [initiative.id, null])
})
