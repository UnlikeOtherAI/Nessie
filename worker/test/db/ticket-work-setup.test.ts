import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { activateTicketGoal, initialGoalBudget, updateGoal } from '@nessie/team-admin'
import { assignProjectTask, createProjectTask, recordTaskEvent, ticketStartSnapshot, updateAgentTrigger } from '@nessie/team-admin'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { checkFirstTicketStart, prepareFirstTicketStart } from '../../src/run/execute/ticket-start-claim.js'
import { claimRunJobExecution } from '../../src/run/execute/ticket-question-claim.js'
import type { ExecutionDependencies, RunContext } from '../../src/run/execute/types.js'
import { runDatabaseTest } from './support.js'
import { drainTicketJobs, finishRuns, move, newTask, seedTicketWork, SESSION } from './ticket-work-fixture.js'

const setup = async (t: TestContext, manual = false, extraColumns = false) => {
  const db = new PrismaClient()
  const s = await seedTicketWork(db)
  t.after(async () => { await s.cleanup(); await db.$disconnect() })
  const { organizationId, projectId, teamId, editorId: userId, triggerId, agentId, actorContext } = s
  const rule = await db.agentTrigger.findUniqueOrThrow({ where: { id: triggerId } })
  await db.agentTrigger.update({ where: { id: triggerId }, data: { config: {
    ...(rule.config as Prisma.InputJsonObject), endOn: [{ category: 'done' }],
    admission: manual ? 'manual' : 'assignment_and_column', onAssignment: false, pickup: null,
    ...(manual ? {} : { combinedColumnIds: [s.columns.inProgress,
      ...(extraColumns ? [s.columns.review, s.columns.backlog] : [])] }),
  } } })
  const assign = async (taskId: string, assigneeAgentId: string | null = agentId, origin = SESSION) => {
    const result = await assignProjectTask(db, { organizationId, taskId, actorContext, assigneeAgentId, origin })
    assert.ok(!('error' in result), JSON.stringify(result))
  }
  const enter = async (taskId: string, agent = false) => {
    const result = await move(db, s, taskId, s.columns.inProgress,
      agent ? { kind: 'agent', agentId, runId: randomUUID() } : SESSION)
    assert.ok(!('error' in result), JSON.stringify(result))
  }
  const request = async (taskId: string, by = userId) => db.$transaction(async tx => {
    const snapshot = await ticketStartSnapshot(tx, { organizationId, projectId, teamId, userId: by,
      triggerId, agentId, taskId })
    assert.ok(snapshot)
    const { digest, assignmentRevision, launchRevision } = snapshot
    await recordTaskEvent(tx, { taskId, eventType: 'work_start_confirmed', payload: {
      digest, assignmentRevision, launchRevision, startGeneration: snapshot.startGeneration,
      triggerId, assigneeAgentId: agentId,
      origin: SESSION, by, confirmationHash: 'a'.repeat(64),
    } })
  })
  return { db, s, assign, enter, request, task: async () => (await newTask(db, s)).id,
    replay: () => drainTicketJobs(db, s, new Set()),
    count: (taskId?: string) => db.agentTicketWork.count({ where: { triggerId, taskId } }) }
}

runDatabaseTest('Configure without starting, then admit one ticket — manual work and replay', async t => {
  const { db, assign, enter, task, request, replay, count } = await setup(t, true)
  const approved = await task()
  await assign(approved)
  await enter(approved, true)
  await replay()
  assert.equal(await count(), 0)
  await request(approved)
  const stale = await task()
  await assign(stale)
  await request(stale)
  await db.task.update({ where: { id: stale }, data: { purpose: 'Changed after confirmation' } })
  await replay()
  await replay()
  assert.equal(await count(approved), 1)
  assert.equal(await count(stale), 0)
})

runDatabaseTest('Configure without starting, then admit one ticket — both orders, one writer per ticket', async t => {
  const { db, s, task, assign, enter, replay, count } = await setup(t)
  const a = await task()
  const b = await task()
  await assign(a)
  await enter(b)
  await replay()
  assert.equal(await count(), 0)
  await enter(a)
  await assign(b)
  await replay()
  await replay()
  assert.equal(await count(a), 1)
  assert.equal(await count(b), 1)
  assert.deepEqual(await db.agentTriggerDelivery.findMany({ where: { triggerId: s.triggerId, status: 'skipped' },
    select: { payload: true } }), [])
  await assign(a, null)
  const live = await db.agentTicketWork.findFirstOrThrow({ where: { taskId: b } })
  await finishRuns(db, live.threadId!)
  await move(db, s, b, s.columns.done)
  await replay()
  const states = await db.agentTicketWork.findMany({ where: { triggerId: s.triggerId }, select: { status: true } })
  assert.deepEqual(states.map(row => row.status).sort(), ['cancelled', 'done'])
  const runs = await db.run.findMany({ where: { ticketWorkId: live.id },
    select: { triggerMessage: { select: { content: true } } } })
  assert.equal(runs.length, 2)
  assert.ok(runs.some(run => run.triggerMessage?.content.includes('which ends its work')))
})

runDatabaseTest('Reject stale or borrowed authority — move out and back, epic, agent move, changed rule', async t => {
  const { db, s, task, assign, enter, replay, count } = await setup(t)
  const a = await task()
  await assign(a)
  await enter(a)
  await move(db, s, a, s.columns.review)
  await enter(a, true)
  const b = await task()
  await enter(b, true)
  await assign(b)
  const c = await task()
  await enter(c)
  await assign(c)
  await assign(c, null)
  await assign(c)
  const d = await task()
  const type = await db.taskType.create({ data: { organizationId: s.organizationId, projectId: s.projectId,
    boardId: s.boardId, name: 'Epic', normalizedName: 'epic', role: 'epic', icon: 'epic', position: 0 } })
  await db.task.update({ where: { id: d }, data: { typeId: type.id } })
  await enter(d)
  await assign(d)
  const promoted = await task()
  await assign(promoted)
  await enter(promoted)
  await db.task.update({ where: { id: promoted }, data: { typeId: type.id } })
  await replay()
  assert.equal(await count(), 0)
  const changed = await task()
  await assign(changed)
  await enter(changed)
  await db.agentTrigger.update({ where: { id: s.triggerId }, data: { enabled: false } })
  await db.agentTrigger.update({ where: { id: s.triggerId }, data: { enabled: true } })
  await replay()
  assert.equal(await count(), 0)
})

runDatabaseTest('Reject stale or borrowed authority — changing to a legacy rule cannot adopt an old move', async t => {
  const { db, s, task, enter, replay, count } = await setup(t)
  const id = await task()
  await enter(id)
  const rule = await db.agentTrigger.findUniqueOrThrow({ where: { id: s.triggerId } })
  await db.agentTrigger.update({ where: { id: s.triggerId }, data: {
    config: { ...(rule.config as Prisma.InputJsonObject), admission: 'legacy', onAssignment: false,
      pickup: { columnIds: [s.columns.inProgress], assignOnPickup: false } },
  } })
  await replay()
  assert.equal(await count(), 0)
  const fresh = await task()
  await enter(fresh)
  await replay()
  assert.equal(await count(fresh), 1)
})

runDatabaseTest('human creation proves assignment, directly in the set or before a move, with no false banner', async t => {
  for (const direct of [false, true]) {
    const { db, s, replay, count, enter, task, assign } = await setup(t, false, direct)
    const created = await createProjectTask(db, { organizationId: s.organizationId, projectId: s.projectId,
      actorContext: s.actorContext, createdByUserId: s.editorId, title: 'Preassigned', assigneeAgentId: s.agentId,
      origin: SESSION })
    assert.ok(!('error' in created))
    await replay()
    assert.equal(await count(created.id), direct ? 1 : 0)
    if (!direct) {
      const waiting = await task()
      await assign(waiting)
      await replay()
      assert.equal(await db.agentTriggerDelivery.count({ where: { triggerId: s.triggerId } }), 0)
      await enter(created.id)
    }
    await replay()
    await replay()
    assert.equal(await count(created.id), 1)
  }
})

runDatabaseTest('delayed dispatch between two selected columns admits the latest pair once', async t => {
  const { db, s, assign, enter, replay, count, task } = await setup(t, false, true)
  const id = await task()
  await assign(id)
  await enter(id)
  await move(db, s, id, s.columns.review)
  await replay()
  await replay()
  assert.equal(await count(id), 1)
  const work = await db.agentTicketWork.findFirstOrThrow({ where: { taskId: id } })
  const current = await db.task.findUniqueOrThrow({ where: { id } })
  assert.equal(work.startedByEventId, current.columnEventId)
  assert.deepEqual(await db.agentTriggerDelivery.findMany({ where: { triggerId: s.triggerId, status: 'skipped' },
    select: { payload: true } }), [])
})

runDatabaseTest('manual settlement refuses legacy requests, Eval edits and reassignment to the same CTO', async t => {
  const { db, s, assign, request, replay, count, task } = await setup(t, true)
  const legacy = await task()
  await assign(legacy)
  const obsolete = await recordTaskEvent(db, { taskId: legacy, eventType: 'work_start_requested', payload: {
    by: s.editorId, origin: SESSION, assigneeAgentId: s.agentId, triggerId: s.triggerId, assignmentRevision: 1,
  } })
  assert.equal(await db.queueJob.count({ where: { payload: { path: ['taskEventId'], equals: obsolete.id } } }), 0)
  const edited = await task()
  await assign(edited)
  await request(edited)
  await db.taskEval.create({ data: { organizationId: s.organizationId, taskId: edited, sequence: 1, title: 'New' } })
  const assigned = await task()
  await assign(assigned)
  await request(assigned)
  const stopped = await task()
  await assign(stopped)
  await request(stopped)
  await db.task.update({ where: { id: stopped }, data: { startGeneration: { increment: 1 } } })
  await assign(assigned, null)
  await assign(assigned)
  await replay()
  for (const id of [legacy, edited, assigned, stopped]) assert.equal(await count(id), 0, id)
})

runDatabaseTest('first execution claim cancels a changed approval even after successful settlement', async t => {
  const { db, s, task, assign, request, replay } = await setup(t, true)
  for (const edit of ['brief', 'eval', 'editor', 'generation', 'rule', 'unchanged']) {
    const id = await task()
    await assign(id)
    if (edit === 'editor' || edit === 'unchanged') {
      await db.organizationMember.updateMany({ where: { userId: s.outsiderId }, data: { deactivatedAt: null } })
      await db.teamMember.createMany({ data: [{ teamId: s.teamId, userId: s.outsiderId }], skipDuplicates: true })
      await db.projectMember.createMany({ data: [{ projectId: s.projectId, userId: s.outsiderId }],
        skipDuplicates: true })
    }
    await request(id, edit === 'editor' || edit === 'unchanged' ? s.outsiderId : s.editorId)
    await replay()
    const work = await db.agentTicketWork.findFirstOrThrow({ where: { taskId: id } })
    const run = await db.run.findFirstOrThrow({ where: { ticketWorkId: work.id } })
    assert.ok(work.pendingStartApproval)
    if (edit === 'brief') {
      await db.task.update({ where: { id }, data: { title: 'Changed after settlement' } })
      await db.task.update({ where: { id }, data: { title: 'Fix login redirect' } })
    }
    if (edit === 'eval') await db.taskEval.create({ data: { organizationId: s.organizationId,
      taskId: id, sequence: 1, title: 'Different acceptance criteria' } })
    if (edit === 'editor') await db.organizationMember.updateMany({ where: { userId: s.outsiderId },
      data: { deactivatedAt: new Date() } })
    if (edit === 'generation') await db.task.update({ where: { id }, data: { startGeneration: { increment: 1 } } })
    if (edit === 'rule') {
      const rule = await db.agentTrigger.findUniqueOrThrow({ where: { id: s.triggerId } })
      await db.agentTrigger.update({ where: { id: rule.id }, data: {
        config: { ...(rule.config as Prisma.InputJsonObject), instructions: { general: 'Another brief' } },
      } })
    }
    const deps = { prisma: db, humanAuthorityAdmission: localFixtureAdmission(db) } as ExecutionDependencies
    if (edit === 'unchanged') {
      const candidate = await prepareFirstTicketStart(deps, work.id)
      assert.ok(candidate)
      await db.$transaction(async tx => {
        assert.equal(await checkFirstTicketStart(tx, candidate), work.id)
        // A second connection cannot change the rule between verification and claim.
        await assert.rejects(db.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${s.triggerId}::uuid
          FOR NO KEY UPDATE NOWAIT`, /55P03|could not obtain lock/)
        await assert.rejects(db.$queryRaw`SELECT id FROM organization_members
          WHERE organization_id = ${s.organizationId}::uuid AND user_id = ${s.outsiderId}::uuid
          FOR NO KEY UPDATE NOWAIT`, /55P03|could not obtain lock/)
        await assert.rejects(db.$queryRaw`SELECT id FROM project_members
          WHERE project_id = ${s.projectId}::uuid AND user_id = ${s.outsiderId}::uuid
          FOR UPDATE NOWAIT`, /55P03|could not obtain lock/)
        await assert.rejects(db.$queryRaw`SELECT id FROM team_members
          WHERE team_id = ${s.teamId}::uuid AND user_id = ${s.editorId}::uuid
          FOR UPDATE NOWAIT`, /55P03|could not obtain lock/)
      })
    }
    const { claim } = await claimRunJobExecution(deps,
      { run } as unknown as RunContext, run.triggerMessageId!)
    const current = await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
    assert.equal(claim?.claimed, edit === 'unchanged', edit)
    if (edit === 'unchanged') assert.equal(current.pendingStartApproval, null)
    else {
      assert.equal(current.status, 'cancelled')
      assert.equal((await db.run.findUniqueOrThrow({ where: { id: run.id } })).startedAt, null)
    }
  }
})

runDatabaseTest('pausing a manual or combined rule ends only its work and replay cannot revive it', async t => {
  for (const manual of [true, false]) {
    const { db, s, task, assign, request, enter, replay, count } = await setup(t, manual)
    const unrelated = await seedTicketWork(db)
    try {
      const other = await newTask(db, unrelated)
      await move(db, unrelated, other.id, unrelated.columns.inProgress)
      const id = await task()
      await assign(id)
      if (manual) await request(id)
      else await enter(id)
      await replay()
      assert.equal(await count(id), 1)
      await updateAgentTrigger(db, { organizationId: s.organizationId, triggerId: s.triggerId }, { enabled: false })
      await replay()
      assert.equal(await count(id), 1)
      assert.equal((await db.agentTicketWork.findFirstOrThrow({ where: { taskId: id } })).endedReason, 'trigger_disabled')
      await drainTicketJobs(db, unrelated, new Set())
      assert.equal((await db.agentTicketWork.findFirstOrThrow({ where: { taskId: other.id } })).status, 'active')
    } finally { await unrelated.cleanup() }
  }
})

runDatabaseTest('combined settlement rejects a ticket linked externally or a board made managed after entry', async t => {
  const { db, s, task, assign, enter, replay, count } = await setup(t)
  const { organizationId, projectId, editorId } = s
  const connection = await db.boardSourceConnection.create({ data: { organizationId, ownerUserId: editorId,
    provider: 'linear', externalAccountId: randomUUID() } })
  const source = await db.boardSource.create({ data: { organizationId, projectId, provider: 'linear',
    createdByUserId: editorId, connectionId: connection.id, name: 'External', container: {}, containerKey: randomUUID() } })
  for (const managed of [false, true]) {
    const id = await task()
    await assign(id)
    await enter(id)
    if (managed) await db.board.update({ where: { id: s.boardId }, data: { managedSourceId: source.id } })
    else await db.taskExternalLink.create({ data: { organizationId, taskId: id, sourceId: source.id,
      externalId: 'remote', externalKey: 'EXT-1', externalUrl: 'https://example.test/EXT-1' } })
    await replay()
    assert.equal(await count(id), 0)
  }
})

const combinedWork = async (t: TestContext, extraColumns = false) => {
  const fixture = await setup(t, false, extraColumns)
  const { db, s, task, assign, enter, replay } = fixture
  const id = await task()
  await assign(id)
  await enter(id)
  await replay()
  const work = await db.agentTicketWork.findFirstOrThrow({ where: { taskId: id } })
  assert.equal(work.status, 'active')
  const delivery = async () => {
    const ticket = await db.task.findUniqueOrThrow({ where: { id } })
    assert.ok(ticket.columnEventId)
    return db.agentTriggerDelivery.findFirst({ where: { triggerId: s.triggerId,
      payload: { path: ['taskEventId'], equals: ticket.columnEventId } } })
  }
  const goal = async () => {
    const run = await db.run.findFirstOrThrow({ where: { ticketWorkId: work.id } })
    if (!run.goalBudgetState) await db.run.update({ where: { id: run.id },
      data: { goalBudgetState: initialGoalBudget() as Prisma.InputJsonObject } })
    return activateTicketGoal(db, s.actorContext, work.id, { schemaVersion: 1, objective: 'Check the plan',
      criteria: [{ id: 'plan', requirement: 'Optional details', required: false }] })
  }
  return { ...fixture, work, id, goal, delivery }
}

runDatabaseTest('Stop fences a delayed combined move and both halves of a later pickup', async t => {
  const { db, s, id, work, goal, enter, replay, count, assign } = await combinedWork(t, true)
  const { owner } = await goal()
  await move(db, s, id, s.columns.review)
  const ticket = await db.task.findUniqueOrThrow({ where: { id } })
  assert.equal((await updateGoal(db, s.actorContext, owner, { action: 'stop', revision: 1 })).state, 'cancelled')
  await replay()
  assert.equal(await count(id), 1, 'the delayed move must not restart work')
  assert.equal((await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).status, 'cancelled')
  await enter(id)
  await replay()
  assert.equal(await count(id), 1, 'a fresh move cannot borrow the pre-Stop assignment')
  await assign(id, null)
  await assign(id)
  await move(db, s, id, s.columns.review)
  await replay()
  assert.equal(await count(id), 2, 'fresh assignment and entry can start again')
  assert.ok(ticket.assignmentEventId && ticket.columnEventId)
  const ids = [ticket.assignmentEventId, ticket.columnEventId]
  const halves = await db.taskEvent.findMany({ where: { id: { in: ids } } })
  assert.equal(halves.length, 2)
  for (const half of halves) assert.equal((half.payload as Prisma.JsonObject).startGeneration, ticket.startGeneration)
})

runDatabaseTest('Goal completion consumes the ticket start generation', async t => {
  const { db, s, id, work, goal } = await combinedWork(t)
  const { owner } = await goal()
  await finishRuns(db, work.threadId)
  const before = await db.task.findUniqueOrThrow({ where: { id } })
  const completed = await updateGoal(db, s.actorContext, owner, { action: 'complete', revision: 1 })
  assert.equal(completed.state, 'complete')
  const after = await db.task.findUniqueOrThrow({ where: { id } })
  assert.equal(after.startGeneration, before.startGeneration + 1)
})

runDatabaseTest('a closed Goal suppresses the Done kickoff and records the skipped delivery', async t => {
  const { db, s, id, work, goal, replay, delivery } = await combinedWork(t)
  await goal()
  await finishRuns(db, work.threadId)
  await move(db, s, id, s.columns.done)
  await replay()
  assert.equal(await db.run.count({ where: { ticketWorkId: work.id } }), 1)
  assert.equal((await delivery())?.status, 'skipped')
  assert.equal((await delivery())?.errorMessage, 'no_longer_applies')
})

runDatabaseTest('superseded refused re-entry leaves no skip or false banner', async t => {
  const { db, s, id, enter, replay, delivery } = await combinedWork(t)
  await move(db, s, id, s.columns.review)
  await enter(id, true)
  const stale = await db.task.findUniqueOrThrow({ where: { id } })
  assert.ok(stale.columnEventId)
  await move(db, s, id, s.columns.review)
  await enter(id)
  await replay()
  assert.equal((await delivery())?.status, 'delivered')
  assert.equal(await db.agentTriggerDelivery.count({ where: { triggerId: s.triggerId,
    payload: { path: ['taskEventId'], equals: stale.columnEventId } } }), 0)
})

runDatabaseTest('an edited rule can wake active work but cannot resume a parked generation', async t => {
  for (const parked of [false, true]) {
    const { db, s, id, work, enter, replay, delivery, count } = await combinedWork(t)
    await finishRuns(db, work.threadId)
    await move(db, s, id, s.columns.review)
    if (parked) await db.agentTicketWork.update({ where: { id: work.id }, data: { status: 'parked' } })
    const rule = await db.agentTrigger.findUniqueOrThrow({ where: { id: s.triggerId } })
    await db.agentTrigger.update({ where: { id: rule.id }, data: {
      config: { ...(rule.config as Prisma.InputJsonObject), instructions: { general: 'Review the changes.' } },
    } })
    await enter(id)
    await replay()
    assert.equal((await delivery())?.status, parked ? 'skipped' : 'delivered')
    assert.equal(await count(id), 1)
    assert.equal((await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).status,
      parked ? 'parked' : 'active')
  }
})

runDatabaseTest('a mover can clear their automatic assignment and assign the CTO in the same column', async t => {
  const { db, s, task, enter, assign, replay, count } = await setup(t)
  const id = await task()
  await enter(id)
  assert.equal((await db.task.findUniqueOrThrow({ where: { id } })).assigneeUserId, s.editorId)
  await assign(id, null)
  await assign(id)
  await replay()
  await replay()
  assert.equal(await count(id), 1)
  const stale = await task()
  await assign(stale)
  await enter(stale)
  await assign(stale, null)
  await assign(stale)
  await replay()
  assert.equal(await count(stale), 0, 'an entry paired with the previous CTO assignment cannot be reused')
})
