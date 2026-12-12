import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import {
  CreateTaskTypeBodySchema,
  TypeChangedTaskEventPayloadSchema,
  TypeRehomedTaskEventPayloadSchema,
  UpdateTaskTypeBodySchema,
} from '@nessie/schemas'

import {
  createBoard,
  createBoardTaskType,
  createProjectForUser,
  createProjectTask,
  deleteBoardTaskType,
  listBoards,
  listBoardTaskTypes,
  moveProjectTaskToColumn,
  removeBoard,
  seedBoardTaskTypes,
  seedDefaultBoard,
  updateBoardTaskType,
  updateProjectTask,
  type BoardRef,
} from '../src/index.js'
import { eventsOf, seedTaskActivity, type TaskActivitySeed } from './task-activity-db-fixture.js'

/**
 * Ticket types are the shared functions behind the type routes, the MCP type
 * tools and the worker's ticket tools (docs/standards/ticket-types-and-epics.md).
 * Against a real database, because uniqueness by normalised name per board,
 * the archived-board trigger, the delete's re-point and the name-and-role
 * re-homing across boards are all queries.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const seedTypes = (prisma: PrismaClient, board: BoardRef) =>
  prisma.$transaction((tx) => seedBoardTaskTypes(tx, board))

const typesOf = async (prisma: PrismaClient, boardId: string) =>
  (await listBoardTaskTypes(prisma, boardId)).map((type) => type.name)

const typeNamed = async (prisma: PrismaClient, boardId: string, name: string) => {
  const found = (await listBoardTaskTypes(prisma, boardId)).find((type) => type.name === name)
  assert.ok(found, `board ${boardId} has a type called ${name}`)
  return found
}

const typeOf = async (prisma: PrismaClient, taskId: string) =>
  (await prisma.task.findUniqueOrThrow({ where: { id: taskId }, select: { typeId: true } })).typeId

const makeColumn = (prisma: PrismaClient, board: BoardRef, name: string, category: 'todo' | 'in_progress', position: number) =>
  prisma.boardColumn.create({
    data: { boardId: board.id, organizationId: board.organizationId, name, category, position },
    select: { id: true },
  })

const withSeed = async (
  t: { after: (fn: () => Promise<void>) => void },
): Promise<{ prisma: PrismaClient; s: TaskActivitySeed }> => {
  const prisma = new PrismaClient()
  const s = await seedTaskActivity(prisma)
  t.after(async () => {
    await s.cleanup()
    await prisma.$disconnect()
  })
  return { prisma, s }
}

runDatabaseTest('a type name is unique on its board; a rename clears the built-in name; the role never changes', async (t) => {
  const { prisma, s } = await withSeed(t)
  await seedTypes(prisma, s.board)
  await seedTypes(prisma, s.devBoard)

  const seeded = await listBoardTaskTypes(prisma, s.board.id)
  assert.deepEqual(
    seeded.map((type) => [type.name, type.systemNameKey, type.role, type.color, type.icon, type.position, type.taskCount]),
    [
      ['Bug', 'bug', 'standard', '#ef4444', 'bug', 0, 0],
      ['Feature', 'feature', 'standard', '#22c55e', 'feature', 1, 0],
      ['Epic', 'epic', 'epic', '#8b5cf6', 'epic', 2, 0],
    ],
  )

  const chore = await createBoardTaskType(prisma, s.board, {
    name: '  Chore ', color: '#F97316', icon: 'chore', createdByUserId: s.memberId,
  })
  assert.ok(!('error' in chore))
  assert.deepEqual([chore.name, chore.role, chore.color, chore.systemNameKey, chore.position, chore.boardId],
    ['Chore', 'standard', '#f97316', null, 3, s.board.id])

  const taken = await createBoardTaskType(prisma, s.board, { name: ' bug', icon: 'task', createdByUserId: null })
  assert.ok('error' in taken && taken.error === 'TYPE_NAME_TAKEN')
  assert.equal(taken.existing.name, 'Bug', 'the refusal hands back the board\'s own type')
  // The same name on the project's other board is a second type.
  const devChore = await createBoardTaskType(prisma, s.devBoard, { name: 'Chore', icon: 'chore', createdByUserId: null })
  assert.ok(!('error' in devChore))
  assert.notEqual(devChore.id, chore.id)

  const bug = seeded[0]!
  const feature = seeded[1]!
  const epic = seeded[2]!
  const renamed = await updateBoardTaskType(prisma, s.board, bug.id, { name: 'Defect' })
  assert.ok(!('error' in renamed))
  assert.deepEqual([renamed.name, renamed.systemNameKey], ['Defect', null], 'a person\'s word replaces the built-in one')
  const clash = await updateBoardTaskType(prisma, s.board, feature.id, { name: 'DEFECT' })
  assert.ok('error' in clash && clash.error === 'TYPE_NAME_TAKEN')
  const recoloured = await updateBoardTaskType(prisma, s.board, feature.id, { name: 'Feature', color: '#3B82F6', icon: 'story' })
  assert.ok(!('error' in recoloured))
  assert.deepEqual([recoloured.systemNameKey, recoloured.color, recoloured.icon], ['feature', '#3b82f6', 'story'],
    'an unchanged name keeps the built-in key')
  assert.deepEqual(await updateBoardTaskType(prisma, s.devBoard, bug.id, { name: 'X' }), { error: 'TYPE_NOT_FOUND' })
  assert.deepEqual(await updateBoardTaskType(prisma, s.board, 'not-a-uuid', { name: 'X' }), { error: 'TYPE_NOT_FOUND' })

  // Reordering is one move among the board's own, the rest renumbered.
  const moved = await updateBoardTaskType(prisma, s.board, epic.id, { position: 0 })
  assert.ok(!('error' in moved))
  assert.deepEqual(await typesOf(prisma, s.board.id), ['Epic', 'Defect', 'Feature', 'Chore'])
  await updateBoardTaskType(prisma, s.board, epic.id, { position: 99 })
  assert.deepEqual(await typesOf(prisma, s.board.id), ['Defect', 'Feature', 'Chore', 'Epic'])
  assert.deepEqual((await listBoardTaskTypes(prisma, s.board.id)).map((type) => type.position), [0, 1, 2, 3])
  assert.deepEqual(await typesOf(prisma, s.devBoard.id), ['Bug', 'Feature', 'Epic', 'Chore'], 'the other board is untouched')

  // The role is chosen once, when the type is made: no update can carry it.
  assert.equal(UpdateTaskTypeBodySchema.safeParse({ role: 'epic' }).success, false)
  assert.equal(CreateTaskTypeBodySchema.safeParse({ name: 'Initiative', icon: 'epic', role: 'epic' }).success, true)
  assert.equal(CreateTaskTypeBodySchema.safeParse({ name: 'Saga', icon: 'epic', role: 'saga' }).success, false)
  assert.equal((await listBoardTaskTypes(prisma, s.board.id)).find((type) => type.id === epic.id)?.role, 'epic')

  // A ticket of a type counts on the settings read.
  const typed = await updateProjectTask(prisma, {
    taskId: s.nativeTaskId, organizationId: s.organizationId, fields: { typeId: feature.id }, actorId: s.memberId,
  })
  assert.ok(!('error' in typed))
  assert.equal((await typeNamed(prisma, s.board.id, 'Feature')).taskCount, 1)
})

runDatabaseTest('every board creator seeds the three types, and a board made from another copies its vocabulary', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const owner = await prisma.user.create({ data: { displayName: 'Owner', email: `types-owner-${suffix}@example.test` } })
  const organization = await prisma.organization.create({ data: { name: `types-${suffix}` } })
  t.after(async () => {
    await prisma.board.updateMany({ where: { organizationId: organization.id, archivedAt: { not: null } },
      data: { archivedAt: null } })
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: owner.id } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, role: 'owner', userId: owner.id } })
  const anchor = await prisma.project.create({ data: { name: `types-anchor-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `types-team-${suffix}`, projectId: anchor.id } })

  // A new project: its first board commits with its types.
  const project = await createProjectForUser(prisma, {
    name: 'Typed', organizationId: organization.id, selectedTeamId: team.id, teamId: team.id, userId: owner.id,
  })
  const [main] = await listBoards(prisma, { id: project.id, organizationId: organization.id })
  assert.ok(main)
  assert.deepEqual(await typesOf(prisma, main.id), ['Bug', 'Feature', 'Epic'])

  // The bootstrap seed and the UOA provisioner's door.
  const bare = await prisma.project.create({ data: { name: `types-bare-${suffix}`, organizationId: organization.id } })
  await prisma.$transaction((tx) => seedDefaultBoard(tx, { id: bare.id, organizationId: organization.id }))
  const [bareBoard] = await listBoards(prisma, { id: bare.id, organizationId: organization.id })
  assert.deepEqual(await typesOf(prisma, bareBoard!.id), ['Bug', 'Feature', 'Epic'])
  // The UI read's lazy seed, for a project that somehow has no board.
  const lazy = await prisma.project.create({ data: { name: `types-lazy-${suffix}`, organizationId: organization.id } })
  const [lazyBoard] = await listBoards(prisma, { id: lazy.id, organizationId: organization.id })
  assert.deepEqual(await typesOf(prisma, lazyBoard!.id), ['Bug', 'Feature', 'Epic'])

  // A new board, and one made from another after that board's words changed.
  const fresh = await createBoard(prisma, { id: project.id, organizationId: organization.id }, { name: 'Fresh' })
  assert.ok(!('error' in fresh))
  assert.deepEqual(await typesOf(prisma, fresh.id), ['Bug', 'Feature', 'Epic'])
  const mainRef = { id: main.id, projectId: project.id, organizationId: organization.id }
  const types = await listBoardTaskTypes(prisma, main.id)
  await updateBoardTaskType(prisma, mainRef, types[0]!.id, { name: 'Defect' })
  await deleteBoardTaskType(prisma, mainRef, types[1]!.id, { replacementTypeId: null }, { userId: owner.id })
  await createBoardTaskType(prisma, mainRef, { name: 'Spike', icon: 'research', color: '#14b8a6', createdByUserId: owner.id })
  const copy = await createBoard(prisma, { id: project.id, organizationId: organization.id }, {
    name: 'Copy', copyColumnsFromBoardId: main.id,
  })
  assert.ok(!('error' in copy))
  assert.deepEqual(
    (await listBoardTaskTypes(prisma, copy.id)).map((type) => [type.name, type.systemNameKey, type.role, type.icon, type.position]),
    [['Defect', null, 'standard', 'bug', 0], ['Epic', 'epic', 'epic', 'epic', 1], ['Spike', null, 'standard', 'research', 2]],
  )

  // An archived board's vocabulary is frozen: by the functions, and by the
  // storage trigger behind every other door.
  await prisma.board.update({ where: { id: fresh.id }, data: { archivedAt: new Date() } })
  const freshRef = { id: fresh.id, projectId: project.id, organizationId: organization.id }
  const freshBug = (await listBoardTaskTypes(prisma, fresh.id))[0]!
  assert.deepEqual(
    await createBoardTaskType(prisma, freshRef, { name: 'Late', icon: 'task', createdByUserId: owner.id }),
    { error: 'BOARD_ARCHIVED' },
  )
  assert.deepEqual(await updateBoardTaskType(prisma, freshRef, freshBug.id, { name: 'Renamed' }), { error: 'BOARD_ARCHIVED' })
  assert.deepEqual(
    await deleteBoardTaskType(prisma, freshRef, freshBug.id, { replacementTypeId: null }, { userId: owner.id }),
    { error: 'BOARD_ARCHIVED' },
  )
  await assert.rejects(
    prisma.taskType.update({ where: { id: freshBug.id }, data: { name: 'Renamed' } }),
    /BOARD_ARCHIVED/,
  )
})

runDatabaseTest('deleting a type re-points its tickets to the chosen replacement, audits once and writes no history', async (t) => {
  const { prisma, s } = await withSeed(t)
  await seedTypes(prisma, s.board)
  await seedTypes(prisma, s.devBoard)
  const [bug, feature] = await listBoardTaskTypes(prisma, s.board.id)
  const devBug = (await listBoardTaskTypes(prisma, s.devBoard.id))[0]!
  for (const [taskId, typeId] of [[s.nativeTaskId, bug!.id], [s.mirroredTaskId, bug!.id]] as const) {
    const typed = await updateProjectTask(prisma, {
      taskId, organizationId: s.organizationId, fields: { typeId }, actorId: s.memberId,
    })
    assert.ok(!('error' in typed))
  }
  const historyBefore = (await eventsOf(prisma, s.nativeTaskId, 'type_changed')).length

  assert.deepEqual(
    await deleteBoardTaskType(prisma, s.board, bug!.id, { replacementTypeId: devBug.id }, { userId: s.memberId }),
    { error: 'TYPE_REPLACEMENT_INVALID' },
    'a replacement from another board is refused',
  )
  assert.deepEqual(
    await deleteBoardTaskType(prisma, s.board, bug!.id, { replacementTypeId: bug!.id }, { userId: s.memberId }),
    { error: 'TYPE_REPLACEMENT_INVALID' },
    'the type itself is no replacement',
  )
  assert.equal(await typeOf(prisma, s.nativeTaskId), bug!.id, 'a refusal changes nothing')

  assert.deepEqual(
    await deleteBoardTaskType(prisma, s.board, bug!.id, { replacementTypeId: feature!.id }, { userId: s.memberId }),
    { ok: true, ticketCount: 2 },
  )
  assert.equal(await typeOf(prisma, s.nativeTaskId), feature!.id)
  assert.equal(await typeOf(prisma, s.mirroredTaskId), feature!.id)
  assert.deepEqual(await typesOf(prisma, s.board.id), ['Feature', 'Epic'])
  assert.equal((await eventsOf(prisma, s.nativeTaskId, 'type_changed')).length, historyBefore, 'no per-ticket history')
  const audit = await prisma.auditLog.findMany({
    where: { organizationId: s.organizationId, action: 'task_type.delete' },
    select: { actorId: true, resourceId: true, metadata: true },
  })
  assert.equal(audit.length, 1)
  assert.equal(audit[0]!.resourceId, bug!.id)
  assert.equal(audit[0]!.actorId, s.memberId)
  assert.deepEqual(audit[0]!.metadata, { typeId: bug!.id, name: 'Bug', replacementTypeId: feature!.id, ticketCount: 2 })

  // "No type" is a choice too.
  assert.deepEqual(
    await deleteBoardTaskType(prisma, s.board, feature!.id, { replacementTypeId: null }, { userId: s.memberId }),
    { ok: true, ticketCount: 2 },
  )
  assert.equal(await typeOf(prisma, s.nativeTaskId), null)
  assert.deepEqual(
    await deleteBoardTaskType(prisma, s.board, feature!.id, { replacementTypeId: null }, { userId: s.memberId }),
    { error: 'TYPE_NOT_FOUND' },
  )
})

runDatabaseTest('a ticket\'s type is its home board\'s, and a change says who made it', async (t) => {
  const { prisma, s } = await withSeed(t)
  await seedTypes(prisma, s.board)
  await seedTypes(prisma, s.devBoard)
  const bug = await typeNamed(prisma, s.board.id, 'Bug')
  const feature = await typeNamed(prisma, s.board.id, 'Feature')
  const devBug = await typeNamed(prisma, s.devBoard.id, 'Bug')
  const create = (extra: Record<string, unknown>) => createProjectTask(prisma, {
    actorContext: { actor: { actorId: s.memberId, actorType: 'user' } } as never,
    organizationId: s.organizationId,
    createdByUserId: s.memberId,
    title: 'Typed ticket',
    ...extra,
  })

  // Landing on the default board, a Dev type is not the ticket's.
  assert.deepEqual(await create({ projectId: s.projectId, typeId: devBug.id }), { error: 'TYPE_NOT_ON_BOARD', typeId: devBug.id })
  assert.deepEqual(await create({ typeId: bug.id }), { error: 'TYPE_NOT_ON_BOARD', typeId: bug.id }, 'a projectless ticket has no board')
  const onDev = await create({ projectId: s.projectId, boardId: s.devBoard.id, typeId: devBug.id })
  assert.ok(!('error' in onDev))
  assert.deepEqual(onDev.type && [onDev.type.id, onDev.type.name, onDev.type.role], [devBug.id, 'Bug', 'standard'])
  const [created] = await eventsOf(prisma, onDev.id, 'created')
  assert.equal(created?.typeId, devBug.id, 'the created event names the type it landed with')

  const update = (typeId: string | null) => updateProjectTask(prisma, {
    taskId: s.nativeTaskId,
    organizationId: s.organizationId,
    fields: { typeId },
    actorId: s.memberId,
    origin: { kind: 'session' },
  })
  assert.deepEqual(await update(devBug.id), { error: 'TYPE_NOT_ON_BOARD', typeId: devBug.id })
  assert.deepEqual(await update('not-a-uuid'), { error: 'TYPE_NOT_ON_BOARD', typeId: 'not-a-uuid' })
  assert.equal(await typeOf(prisma, s.nativeTaskId), null)

  const typed = await update(bug.id)
  assert.ok(!('error' in typed))
  assert.equal(typed.type?.id, bug.id)
  await update(bug.id)
  await update(feature.id)
  await update(null)
  const history = await eventsOf(prisma, s.nativeTaskId, 'type_changed')
  assert.deepEqual(history.map((event) => [event.from, event.to]), [[null, bug.id], [bug.id, feature.id], [feature.id, null]],
    'setting the same type again writes nothing')
  for (const event of history) {
    assert.ok(TypeChangedTaskEventPayloadSchema.safeParse(event).success, JSON.stringify(event))
    assert.equal(event.by, s.memberId)
    assert.deepEqual(event.origin, { kind: 'session' })
  }
  // History only: nothing a ticket trigger reads, so nothing is enqueued for it.
  const projectless = await prisma.task.create({
    data: { organizationId: s.organizationId, title: 'Run task', status: 'inbox' },
  })
  assert.deepEqual(
    await updateProjectTask(prisma, {
      taskId: projectless.id, organizationId: s.organizationId, fields: { typeId: bug.id }, actorId: s.memberId,
    }),
    { error: 'TYPE_NOT_ON_BOARD', typeId: bug.id },
  )
})

runDatabaseTest('a moved ticket keeps its type by name and role, and a default-board move is no board change', async (t) => {
  const { prisma, s } = await withSeed(t)
  await seedTypes(prisma, s.board)
  // Dev calls one of its standard types "Epic", and has no Chore.
  const devBug = await createBoardTaskType(prisma, s.devBoard, { name: 'Bug', icon: 'bug', createdByUserId: null })
  const devEpicStandard = await createBoardTaskType(prisma, s.devBoard, { name: 'Epic', icon: 'task', createdByUserId: null })
  assert.ok(!('error' in devBug) && !('error' in devEpicStandard))
  const bug = await typeNamed(prisma, s.board.id, 'Bug')
  const epic = await typeNamed(prisma, s.board.id, 'Epic')
  const chore = await createBoardTaskType(prisma, s.board, { name: 'Chore', icon: 'chore', color: '#a16207', createdByUserId: null })
  assert.ok(!('error' in chore))
  const doing = await makeColumn(prisma, s.board, 'Doing', 'in_progress', 1)

  const ticket = async (title: string, typeId: string) =>
    (await prisma.task.create({
      data: { organizationId: s.organizationId, projectId: s.projectId, title, status: 'inbox', typeId },
      select: { id: true },
    })).id
  const move = (taskId: string, columnId: string) => moveProjectTaskToColumn(prisma, {
    taskId, organizationId: s.organizationId, columnId, actorId: s.memberId, origin: { kind: 'session' },
  })

  // A default-board ticket (boardId null) moving between its own board's
  // columns: the id is written, and nothing that belongs to the board moves.
  const local = await ticket('Local move', bug.id)
  const within = await move(local, doing.id)
  assert.ok(!('error' in within))
  assert.equal(within.boardId, s.board.id)
  assert.equal(await typeOf(prisma, local), bug.id)
  assert.deepEqual(await eventsOf(prisma, local, 'type_rehomed'), [])

  // The equivalent by name and role.
  const moved = await move(local, s.devColumnId)
  assert.ok(!('error' in moved))
  assert.equal(moved.type?.id, devBug.id)
  const [rehomed] = await eventsOf(prisma, local, 'type_rehomed')
  assert.ok(TypeRehomedTaskEventPayloadSchema.safeParse(rehomed).success, JSON.stringify(rehomed))
  assert.deepEqual(
    [rehomed?.fromBoardId, rehomed?.toBoardId, rehomed?.from, rehomed?.to, rehomed?.by],
    [s.board.id, s.devBoard.id, bug.id, devBug.id, s.memberId],
  )

  // Created when missing, with the same name, colour, icon and role.
  const chored = await ticket('Chore ticket', chore.id)
  const choreMoved = await move(chored, s.devColumnId)
  assert.ok(!('error' in choreMoved))
  const devChore = await typeNamed(prisma, s.devBoard.id, 'Chore')
  assert.deepEqual([devChore.color, devChore.icon, devChore.role, choreMoved.type?.id], ['#a16207', 'chore', 'standard', devChore.id])

  // An epic stays an epic: Dev's "Epic" is a standard type, so the moved one
  // takes the suffixed name — and the next epic finds that one.
  const epicTicket = await ticket('Payments revamp', epic.id)
  const epicMoved = await move(epicTicket, s.devColumnId)
  assert.ok(!('error' in epicMoved))
  assert.deepEqual([epicMoved.type?.name, epicMoved.type?.role, epicMoved.type?.systemNameKey], ['Epic (Board)', 'epic', null])
  const secondEpic = await ticket('Search revamp', epic.id)
  const secondMoved = await move(secondEpic, s.devColumnId)
  assert.ok(!('error' in secondMoved))
  assert.equal(secondMoved.type?.id, epicMoved.type?.id)
  assert.deepEqual(await typesOf(prisma, s.devBoard.id), ['Bug', 'Epic', 'Chore', 'Epic (Board)'])
  assert.equal(await typeOf(prisma, s.nativeTaskId), null, 'an untyped ticket is untouched')
})

runDatabaseTest('removal\'s move carries the pool\'s types by the same name-and-role rule', async (t) => {
  const { prisma, s } = await withSeed(t)
  const doomed = await prisma.board.create({
    data: { projectId: s.projectId, organizationId: s.organizationId, name: 'Doomed', isDefault: false, position: 2 },
    select: { id: true, projectId: true, organizationId: true },
  })
  await makeColumn(prisma, doomed, 'To do', 'todo', 0)
  await seedTypes(prisma, doomed)
  const spike = await createBoardTaskType(prisma, doomed, { name: 'Spike', icon: 'research', createdByUserId: null })
  assert.ok(!('error' in spike))
  const devBug = await createBoardTaskType(prisma, s.devBoard, { name: 'bug', icon: 'bug', createdByUserId: null })
  const devEpicStandard = await createBoardTaskType(prisma, s.devBoard, { name: 'Epic', icon: 'task', createdByUserId: null })
  assert.ok(!('error' in devBug) && !('error' in devEpicStandard))
  const doomedTypes = new Map((await listBoardTaskTypes(prisma, doomed.id)).map((type) => [type.name, type]))
  const ticket = async (typeName: string) =>
    (await prisma.task.create({
      data: {
        organizationId: s.organizationId, projectId: s.projectId, boardId: doomed.id, title: typeName,
        status: 'inbox', typeId: doomedTypes.get(typeName)!.id,
      },
      select: { id: true },
    })).id
  const bugTicket = await ticket('Bug')
  const spikeTicket = await ticket('Spike')
  const epicTicket = await ticket('Epic')

  assert.deepEqual(
    await removeBoard(prisma, s.projectId, doomed.id, { action: 'move', targetBoardId: s.devBoard.id }, s.memberId),
    { ok: true },
  )
  assert.equal(await typeOf(prisma, bugTicket), devBug.id, 'the same name and role is the equivalent')
  assert.equal(await typeOf(prisma, spikeTicket), spike.id, 'a type the target lacks moves across as the same row')
  const carriedEpic = await prisma.taskType.findUniqueOrThrow({ where: { id: (await typeOf(prisma, epicTicket))! } })
  assert.deepEqual([carriedEpic.boardId, carriedEpic.name, carriedEpic.role, carriedEpic.systemNameKey],
    [s.devBoard.id, 'Epic (Doomed)', 'epic', null])
  assert.deepEqual(await typesOf(prisma, s.devBoard.id), ['bug', 'Epic', 'Feature', 'Epic (Doomed)', 'Spike'])
  assert.equal(await prisma.taskType.count({ where: { boardId: doomed.id } }), 0)
})
