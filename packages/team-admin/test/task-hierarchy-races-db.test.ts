import assert from 'node:assert/strict'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'

import {
  createTaskComment,
  deleteTaskComment,
  updateTaskComment,
  listBoardTaskTypes,
  moveProjectTaskToColumn,
  seedBoardTaskTypes,
  updateProjectTask,
} from '../src/index.js'
import { removeBoard } from '../src/board-lifecycle.js'
import { updateBoard } from '../src/board-structure.js'
import { seedTaskActivity, type TaskActivitySeed } from './task-activity-db-fixture.js'

/**
 * The tree's writers on real connections (docs/standards/ticket-types-and-
 * epics.md → "The lock"). Each writer decides twice: unlocked, then again
 * under the ticket's row lock and its project's. These cases hold the
 * project row from a third connection until every writer has passed its
 * unlocked check and is waiting, then let go — the interleaving the locked
 * re-check exists for, made certain instead of hoped for.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Outcome = Record<string, unknown>

/**
 * Backends waiting, directly or behind another waiter, on the holder. The
 * holder polls from inside its own transaction, where `pg_stat_activity` is a
 * snapshot taken at its first read: a writer whose connection opened after it
 * would never appear, waiting or not. So each poll discards the snapshot
 * first; `pg_blocking_pids` reads the lock table live.
 */
const blockedBehind = async (tx: Prisma.TransactionClient, holderPid: number): Promise<number> => {
  await tx.$executeRaw(Prisma.sql`SELECT pg_stat_clear_snapshot()`)
  const [row] = await tx.$queryRaw<{ waiting: number }[]>(Prisma.sql`
    WITH RECURSIVE blocked(pid) AS (
      SELECT a.pid FROM pg_stat_activity a WHERE ${holderPid}::int = ANY(pg_blocking_pids(a.pid))
      UNION
      SELECT a.pid FROM pg_stat_activity a JOIN blocked b ON b.pid = ANY(pg_blocking_pids(a.pid))
    )
    SELECT count(*)::int AS waiting FROM blocked
  `)
  return row?.waiting ?? 0
}

const waitUntilBlocked = async (tx: Prisma.TransactionClient, holderPid: number, count: number) => {
  const deadline = Date.now() + 10_000
  while ((await blockedBehind(tx, holderPid)) < count) {
    if (Date.now() > deadline) throw new Error(`fewer than ${count} writers ever waited behind the held project row`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

/**
 * Start each writer in turn while the project row is held, each once the one
 * before it is waiting, then release the row and settle them all.
 */
const releasedTogether = async (
  holder: PrismaClient,
  projectId: string,
  writers: readonly (() => Promise<unknown>)[],
): Promise<PromiseSettledResult<unknown>[]> => {
  let settled: Promise<PromiseSettledResult<unknown>[]> | undefined
  await holder.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`)
    const [self] = await tx.$queryRaw<{ pid: number }[]>(Prisma.sql`SELECT pg_backend_pid() AS pid`)
    const started: Promise<unknown>[] = []
    for (const writer of writers) {
      const running = writer()
      // Settled below; never an unhandled rejection while the next one starts.
      running.catch(() => undefined)
      started.push(running)
      await waitUntilBlocked(tx, self!.pid, started.length)
    }
    settled = Promise.allSettled(started)
  }, { maxWait: 10_000, timeout: 30_000 })
  return settled!
}

const fulfilled = (result: PromiseSettledResult<unknown> | undefined): Outcome => {
  assert.ok(result, 'the writer ran')
  if (result.status === 'rejected') {
    const reason = result.reason as { code?: string; meta?: unknown; message?: string }
    assert.fail(`a writer threw rather than answering: ${reason.code ?? ''} ${reason.message ?? ''}`)
  }
  return result.value as Outcome
}

type Ctx = {
  prisma: PrismaClient
  first: PrismaClient
  second: PrismaClient
  s: TaskActivitySeed
  types: { bug: string; feature: string; epic: string }
}

const setup = async (t: { after: (fn: () => Promise<void>) => void }): Promise<Ctx> => {
  const [prisma, first, second] = [new PrismaClient(), new PrismaClient(), new PrismaClient()]
  const s = await seedTaskActivity(prisma)
  t.after(async () => {
    await s.cleanup()
    await Promise.all([prisma, first, second].map((client) => client.$disconnect()))
  })
  await prisma.$transaction((tx) => seedBoardTaskTypes(tx, s.board))
  const types = await listBoardTaskTypes(prisma, s.board.id)
  const keyed = (key: string) => types.find((type) => type.systemNameKey === key)!.id
  return { prisma, first, second, s, types: { bug: keyed('bug'), feature: keyed('feature'), epic: keyed('epic') } }
}

const ticket = async ({ prisma, s }: Ctx, title: string, typeId: string): Promise<string> =>
  (await prisma.task.create({
    data: { organizationId: s.organizationId, projectId: s.projectId, title, status: 'inbox', typeId },
    select: { id: true },
  })).id

const write = (client: PrismaClient, { s }: Ctx, taskId: string, fields: Parameters<typeof updateProjectTask>[1]['fields']) =>
  () => updateProjectTask(client, {
    taskId, organizationId: s.organizationId, fields, actorId: s.memberId, origin: { kind: 'session' },
  })

const state = ({ prisma }: Ctx, id: string) => prisma.task.findUniqueOrThrow({
  where: { id },
  select: { boardId: true, parentTaskId: true, typeId: true, title: true, priority: true },
})

runDatabaseTest('attaching a ticket to an epic racing that epic becoming a Bug: one wins, the other is refused', async (t) => {
  const ctx = await setup(t)
  const { s, types } = ctx
  for (const attachFirst of [true, false]) {
    const epic = await ticket(ctx, 'Payments revamp', types.epic)
    const child = await ticket(ctx, 'Card form', types.feature)
    const attach = write(ctx.first, ctx, child, { parentTaskId: epic })
    const retype = write(ctx.second, ctx, epic, { typeId: types.bug })
    const settled = await releasedTogether(ctx.prisma, s.projectId, attachFirst ? [attach, retype] : [retype, attach])
    const [attached, retyped] = (attachFirst ? settled : [...settled].reverse()).map(fulfilled)
    const attachWon = !('error' in attached!)
    assert.notEqual(attachWon, !('error' in retyped!), 'exactly one of the two writes')
    const [epicRow, childRow] = [await state(ctx, epic), await state(ctx, child)]
    if (attachWon) {
      assert.deepEqual(retyped, { error: 'EPIC_HAS_CHILDREN', field: 'typeId', count: 1 })
      assert.deepEqual([epicRow.typeId, childRow.parentTaskId], [types.epic, epic])
    } else {
      assert.deepEqual(attached, { error: 'PARENT_NOT_EPIC', field: 'parentTaskId' })
      assert.deepEqual([epicRow.typeId, childRow.parentTaskId], [types.bug, null])
    }
  }
})

runDatabaseTest('attaching a ticket to an epic racing that epic moving board: one wins, the other is refused', async (t) => {
  const ctx = await setup(t)
  const { s, types } = ctx
  for (const attachFirst of [true, false]) {
    const epic = await ticket(ctx, 'Payments revamp', types.epic)
    const child = await ticket(ctx, 'Card form', types.feature)
    const attach = write(ctx.first, ctx, child, { parentTaskId: epic })
    const moveAway = () => moveProjectTaskToColumn(ctx.second, {
      taskId: epic, organizationId: s.organizationId, columnId: s.devColumnId, actorId: s.memberId,
      origin: { kind: 'session' },
    })
    const writers = attachFirst ? [attach, moveAway] : [moveAway, attach]
    const settled = await releasedTogether(ctx.prisma, s.projectId, writers)
    const [attached, moved] = (attachFirst ? settled : [...settled].reverse()).map(fulfilled)
    const attachWon = !('error' in attached!)
    assert.notEqual(attachWon, !('error' in moved!), 'exactly one of the two writes')
    const [epicRow, childRow] = [await state(ctx, epic), await state(ctx, child)]
    if (attachWon) {
      assert.deepEqual(moved, { error: 'EPIC_HAS_CHILDREN', field: 'columnId', count: 1 })
      assert.deepEqual([epicRow.boardId, childRow.parentTaskId], [null, epic], 'the epic stayed with its ticket')
    } else {
      assert.deepEqual(attached, { error: 'PARENT_OTHER_BOARD', field: 'parentTaskId' })
      assert.deepEqual([epicRow.boardId, childRow.parentTaskId], [s.devBoard.id, null])
    }
  }
})

runDatabaseTest('a hierarchy save and an ordinary save of the same ticket both commit, one after the other', async (t) => {
  const ctx = await setup(t)
  const { s, types } = ctx
  const epic = await ticket(ctx, 'Payments revamp', types.epic)
  const child = await ticket(ctx, 'Card form', types.feature)
  // The hierarchy save takes the ticket's row and waits on the project; the
  // ordinary save's UPDATE then waits on the row. Taking the project first
  // would hold it while the ordinary save held the row: 40P01.
  const settled = await releasedTogether(ctx.prisma, s.projectId, [
    write(ctx.first, ctx, child, { parentTaskId: epic }),
    write(ctx.second, ctx, child, { title: 'Card form, saved cards too', priority: 'high' }),
  ])
  for (const outcome of settled.map(fulfilled)) assert.ok(!('error' in outcome), JSON.stringify(outcome))
  assert.deepEqual(await state(ctx, child), {
    boardId: null, parentTaskId: epic, typeId: types.feature, title: 'Card form, saved cards too', priority: 'high',
  })
})

runDatabaseTest('an agent comment and a board move both commit in either arrival order', async (t) => {
  const ctx = await setup(t)
  const { prisma, first, second, s } = ctx
  for (const commentFirst of [true, false]) {
    const taskId = await ticket(ctx, 'Verification', ctx.types.feature)
    const comment = () => createTaskComment(first, { ...s.member, agentId: s.agentId, unattended: true },
      { taskId, body: 'Rechecking the fixes' })
    const move = () => moveProjectTaskToColumn(second, {
      taskId, organizationId: s.organizationId, columnId: s.devColumnId, actorId: s.memberId,
      origin: { kind: 'session' },
    })
    // With the project held, a comment used to queue at the archive trigger without a ticket lock.
    // The move could then take the ticket, blocking the comment's foreign key check on release.
    const writers = commentFirst ? [comment, move] : [move, comment]
    const results = await releasedTogether(prisma, s.projectId, writers)
    for (const result of results) assert.ok(!('error' in fulfilled(result)))
    assert.equal((await state(ctx, taskId)).boardId, s.devBoard.id)
    assert.equal(await prisma.taskComment.count({ where: { taskId, authorAgentId: s.agentId } }), 1)
  }
})

runDatabaseTest('editing and deleting a comment can race a board move', async t => {
  const { prisma, first, second, s } = await setup(t)
  const taskId = s.nativeTaskId
  const created = await createTaskComment(first, s.member, { taskId, body: 'Draft' })
  assert.ok(!('error' in created))
  const input = { taskId, commentId: created.comment.id }
  const move = (columnId: string) => () => moveProjectTaskToColumn(second, {
    taskId, organizationId: s.organizationId, columnId, actorId: s.memberId, origin: { kind: 'session' },
  })
  const edit = () => updateTaskComment(first, s.member, { ...input, body: 'Revised' })
  const remove = () => deleteTaskComment(first, s.member, input)
  for (const writers of [[edit, move(s.devColumnId)], [remove, move(s.boardColumnId)]]) {
    const results = await releasedTogether(prisma, s.projectId, writers)
    for (const result of results) assert.ok(!('error' in fulfilled(result)))
  }
  const row = await prisma.taskComment.findUniqueOrThrow({ where: { id: input.commentId } })
  assert.ok(row.editedAt && row.deletedAt)
  assert.equal(row.body, '')
})

runDatabaseTest('a default-board switch can finish ahead of a comment on an implicit ticket', async t => {
  const ctx = await setup(t)
  const { prisma, first, second, s } = ctx
  const taskId = s.nativeTaskId
  const results = await releasedTogether(prisma, s.projectId, [
    () => updateBoard(first, s.projectId, s.devBoard.id, { isDefault: true }),
    () => createTaskComment(second, s.member, { taskId, body: 'Still here' }),
  ])
  for (const result of results) assert.ok(!('error' in fulfilled(result)))
  assert.equal((await state(ctx, taskId)).boardId, s.board.id)
  assert.equal(await prisma.taskComment.count({ where: { taskId } }), 1)
})

runDatabaseTest('an archive ahead of a comment keeps the ticket read-only without a deadlock', async t => {
  const { prisma, first, second, s } = await setup(t)
  const taskId = s.nativeTaskId
  const [archive, comment] = await releasedTogether(prisma, s.projectId, [
    () => removeBoard(first, s.projectId, s.board.id, { action: 'archive', newDefaultBoardId: s.devBoard.id }),
    () => createTaskComment(second, s.member, { taskId, body: 'Too late' }),
  ])
  assert.deepEqual(fulfilled(archive), { ok: true })
  assert.ok(comment?.status === 'rejected')
  assert.match(String(comment.reason), /BOARD_ARCHIVED/)
  assert.equal(await prisma.taskComment.count({ where: { taskId } }), 0)
})
