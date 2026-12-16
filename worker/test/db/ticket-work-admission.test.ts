import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { OrganizationIdSchema, TeamIdSchema, TriggerTicketDispatchJobPayloadSchema } from '@nessie/schemas'
import { resumeLegacyTicketQueue } from '../../src/control/ticket-work-migration.js'
import { settleTicketDelivery } from '../../src/control/ticket-trigger-settle.js'
import { dispatchTicketEvent } from '../../src/control/ticket-trigger-dispatch.js'
import { createTicketWorkSeam } from '../../src/control/ticket-work.js'
import { endStandingPolicyInTransaction } from '@nessie/executor-manage'
import { applyTicketWorkLeftBoard, assignProjectTask, createTaskComment, moveProjectTaskToColumn, updateGoal }
  from '@nessie/team-admin'
import { setOrganizationMemberDeactivated } from '../../../api/src/services/local-organization-membership.js'
import { localFixtureAdmission, prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { checkFirstTicketStart, prepareFirstTicketStart } from '../../src/run/execute/ticket-start-claim.js'
import { claimRunJobExecution } from '../../src/run/execute/ticket-question-claim.js'
import type { ExecutionDependencies, RunContext } from '../../src/run/execute/types.js'
import { runDatabaseTest } from './support.js'
import { finishRuns, move, SESSION } from './ticket-work-fixture.js'
import { combinedWork, setup } from './ticket-work-setup-fixture.js'

for (const via of ['comment', 're-entry']) {
  runDatabaseTest(`a paused Goal keeps its question and state on a human ${via}`, async t => {
    const { db, s, id, work, goal, replay, enter } = await combinedWork(t)
    const { owner } = await goal()
    await finishRuns(db, work.threadId)
    const parked = via === 're-entry'
    if (parked) {
      await move(db, s, id, s.columns.review)
      await replay()
      await finishRuns(db, work.threadId)
    }
    const before = await db.agentTicketWork.update({ where: { id: work.id }, data: {
      awaitingAnswerAt: new Date(), clockStartedAt: null, status: parked ? 'parked' : 'active',
    } })
    await updateGoal(db, s.actorContext, owner, { action: 'pause', revision: 1 })
    const runs = await db.run.count({ where: { ticketWorkId: work.id } })
    if (parked) await enter(id)
    else {
      const result = await createTaskComment(db, { organizationId: s.organizationId, teamId: s.teamId,
        userId: s.editorId, isOrganizationAdmin: false, origin: SESSION }, { taskId: id, body: 'Please review.' })
      assert.ok(!('error' in result))
    }
    await replay()
    const after = await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
    assert.equal(after.status, before.status)
    assert.deepEqual(after.awaitingAnswerAt, before.awaitingAnswerAt)
    assert.equal(after.clockStartedAt, null)
    assert.equal(await db.run.count({ where: { ticketWorkId: work.id } }), runs)
    assert.equal(await db.taskEvent.count({ where: { taskId: id, eventType: 'work_resumed' } }), 0)
    assert.ok(await db.agentTriggerDelivery.count({ where: { triggerId: s.triggerId, status: 'skipped',
      errorMessage: 'no_longer_applies' } }))
  })
}

for (const via of ['Done with Goal', 'cancel', 'policy revocation']) {
  runDatabaseTest(`a terminal generation cannot reopen without fresh assignment after ${via}`, async t => {
    const { db, s, id, work, goal, replay, enter, count, assign } = await combinedWork(t, false, via === 'policy revocation')
    await finishRuns(db, work.threadId)
    if (via === 'Done with Goal') {
      await goal()
      await move(db, s, id, s.columns.done)
    } else {
      await move(db, s, id, s.columns.review)
      if (via === 'cancel') await db.$transaction(tx => applyTicketWorkLeftBoard(tx, { taskId: id, by: s.editorId }))
      else {
        const policy = await db.executorStandingPolicy.findFirstOrThrow({ where: { triggerId: s.triggerId } })
        await db.agentTicketWork.update({ where: { id: work.id }, data: { policyId: policy.id } })
        await db.$transaction(tx => endStandingPolicyInTransaction(tx, {
          policyId: policy.id, actor: { userId: s.editorId }, reason: 'person',
        }))
      }
    }
    const ended = await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
    assert.ok(ended.endedAt)
    await enter(id)
    await replay()
    assert.equal(await count(id), 1, 'reopening must not reuse the old assignment')
    await assign(id, null)
    await assign(id)
    await replay()
    assert.equal(await count(id), 2, 'both fresh halves may start a new generation')
  })
}

for (const refused of [false, true]) {
  runDatabaseTest(`current active re-entry without an assignment pointer records refusal=${refused}`, async t => {
    const { db, s, id, work, enter, replay, delivery } = await combinedWork(t)
    await finishRuns(db, work.threadId)
    await move(db, s, id, s.columns.review)
    await db.task.update({ where: { id }, data: { assignmentEventId: null } })
    await enter(id, refused)
    await replay()
    const row = await delivery()
    assert.equal(row?.status, refused ? 'skipped' : 'delivered')
    if (refused) assert.equal(row?.errorMessage, 'agent_origin')
  })
}

const editorPair = async (t: TestContext) => {
  const f = await setup(t)
  const { db, s, task, replay } = f
  const id = await task()
  const { projectId } = s
  const organizationId = OrganizationIdSchema.parse(s.organizationId)
  const teamId = TeamIdSchema.parse(s.teamId)
  const person = async () => {
    const user = await db.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Editor' } })
    const userId = user.id
    t.after(async () => { await db.user.delete({ where: { id: userId } }) })
    await db.organizationMember.create({ data: { organizationId, userId, role: 'member' } })
    await db.teamMember.create({ data: { teamId, userId } })
    await db.projectMember.create({ data: { projectId, userId } })
    const actorContext = await prepareLocalFixtureActor(db, {
      actor: { actorId: userId, actorType: 'user', roles: ['member'] },
      actionContext: { requestId: randomUUID(), teamId }, tenant: { organizationId, teamId },
    })
    return { userId, actorContext }
  }
  const assigner = await person()
  const mover = await person()
  assert.ok(!('error' in await assignProjectTask(db, { organizationId, taskId: id, actorContext: assigner.actorContext,
    assigneeAgentId: s.agentId, origin: SESSION })))
  assert.ok(!('error' in await moveProjectTaskToColumn(db, { taskId: id, organizationId, origin: SESSION,
    actorId: mover.userId, actorContext: mover.actorContext, columnId: s.columns.inProgress })))
  await replay()
  const work = await db.agentTicketWork.findFirstOrThrow({ where: { taskId: id } })
  const run = await db.run.findFirstOrThrow({ where: { ticketWorkId: work.id } })
  const deps = { prisma: db, humanAuthorityAdmission: localFixtureAdmission(db) } as ExecutionDependencies
  return { ...f, id, assigner, mover, work, run, deps }
}

for (const change of ['assigner', 'mover', 'move', 'unchanged'] as const) {
  runDatabaseTest(`combined first claim rechecks both editors and the exact event pair — ${change}`, async t => {
    const pair = await editorPair(t)
    const { db, s, id, work, run, deps } = pair
    if (change === 'unchanged') {
      const candidate = await prepareFirstTicketStart(deps, work.id)
      assert.ok(candidate)
      await db.$transaction(async tx => {
        assert.equal(await checkFirstTicketStart(tx, candidate), work.id)
        for (const editor of [pair.assigner, pair.mover]) {
          await assert.rejects(db.$queryRaw`SELECT id FROM project_members
            WHERE project_id = ${s.projectId}::uuid AND user_id = ${editor.userId}::uuid
            FOR UPDATE NOWAIT`, /55P03|could not obtain lock/)
        }
      })
    }
    if (change === 'move') {
      await move(db, s, id, s.columns.review)
      await pair.enter(id)
    } else if (change !== 'unchanged') {
      await db.projectMember.deleteMany({ where: { projectId: s.projectId, userId: pair[change].userId } })
    }
    const { claim } = await claimRunJobExecution(deps, { run } as unknown as RunContext, run.triggerMessageId!)
    assert.equal(claim?.claimed, change === 'unchanged')
    const current = await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
    if (change === 'unchanged') assert.equal(current.pendingStartApproval, null)
    else assert.equal(current.status, 'cancelled')
    assert.ok(work.pendingStartApproval)
  })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

runDatabaseTest('real private-owner deactivation and first claim serialize without a deadlock', async t => {
  const { db, s, assign, task, request, replay } = await setup(t, true)
  const id = await task()
  await assign(id)
  await request(id)
  await replay()
  const work = await db.agentTicketWork.findFirstOrThrow({ where: { taskId: id } })
  await db.agent.update({ where: { id: s.agentId }, data: { visibility: 'private', ownerUserId: s.editorId } })
  await db.organizationMember.updateMany({ where: { userId: s.outsiderId }, data: { role: 'admin' } })
  const deps = { prisma: db, humanAuthorityAdmission: localFixtureAdmission(db) } as ExecutionDependencies
  const start = await prepareFirstTicketStart(deps, work.id)
  assert.ok(start?.owner)
  const held = deferred<void>()
  const release = deferred<void>()
  const writer = db.$extends({ query: { organizationMember: { async update({ args, query }) {
    const result = await query(args)
    held.resolve()
    await release.promise
    return result
  } } } })
  const deactivation = setOrganizationMemberDeactivated(writer as unknown as PrismaClient, {
    actorUserId: s.outsiderId, organizationId: s.organizationId, requestId: randomUUID(),
    userId: s.editorId, deactivated: true,
  })
  await Promise.race([held.promise, deactivation])
  const pid = deferred<number>()
  const claim = db.$transaction(async tx => {
    const [backend] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`
    pid.resolve(backend!.pid)
    return checkFirstTicketStart(tx, start)
  }, { timeout: 15_000 })
  try {
    const backend = await pid.promise
    // Wait for actual lock contention, never a timing guess about which writer won.
    const deadline = Date.now() + 5_000
    for (;;) {
      const [row] = await db.$queryRaw<{ waiting: boolean }[]>
        `SELECT cardinality(pg_blocking_pids(${backend}::int)) > 0 AS waiting`
      if (row?.waiting) break
      assert.ok(Date.now() < deadline, 'first claim must wait on the deactivation')
    }
  } finally { release.resolve() }
  const [result, disabled] = await Promise.allSettled([claim, deactivation])
  assert.deepEqual(disabled, { status: 'fulfilled', value: undefined })
  assert.deepEqual(result, { status: 'fulfilled', value: null })
  assert.equal((await db.agentTrigger.findUniqueOrThrow({ where: { id: s.triggerId } })).enabled, false)
  assert.equal((await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).status, 'cancelled')
})

runDatabaseTest('a delayed move within selected columns cannot outlive policy revocation', async t => {
  const { db, s, id, work, replay, count } = await combinedWork(t, true, true)
  await finishRuns(db, work.threadId)
  const policy = await db.executorStandingPolicy.findFirstOrThrow({ where: { triggerId: s.triggerId } })
  await db.agentTicketWork.update({ where: { id: work.id }, data: { policyId: policy.id } })
  await move(db, s, id, s.columns.review)
  await db.$transaction(tx => endStandingPolicyInTransaction(tx, {
    policyId: policy.id, actor: { userId: s.editorId }, reason: 'person',
  }))
  await replay()
  assert.equal(await count(id), 1)
})

runDatabaseTest('an admitted re-entry answers the open question and resumes a parked Goal once', async t => {
  const { db, s, id, work, goal, replay, enter, delivery } = await combinedWork(t)
  await goal()
  await finishRuns(db, work.threadId)
  await move(db, s, id, s.columns.review)
  await replay()
  await finishRuns(db, work.threadId)
  await db.agentTicketWork.update({ where: { id: work.id }, data: {
    awaitingAnswerAt: new Date(), clockStartedAt: null, status: 'parked',
  } })
  await enter(id)
  await replay()
  await replay()
  const after = await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
  assert.equal(after.status, 'active')
  assert.equal(after.awaitingAnswerAt, null)
  assert.ok(after.clockStartedAt)
  assert.equal(await db.taskEvent.count({ where: { taskId: id, eventType: 'work_resumed' } }), 1)
  assert.equal((await delivery())?.status, 'delivered')
  assert.equal(await db.run.count({ where: { ticketWorkId: work.id, status: 'pending' } }), 1)
})

runDatabaseTest('active re-entry checks the mover again at settlement', async t => {
  const { db, s, id, mover, work } = await editorPair(t)
  await finishRuns(db, work.threadId)
  await move(db, s, id, s.columns.review)
  assert.ok(!('error' in await moveProjectTaskToColumn(db, { taskId: id, organizationId: s.organizationId,
    origin: SESSION, actorId: mover.userId, actorContext: mover.actorContext, columnId: s.columns.inProgress })))
  const { columnEventId } = await db.task.findUniqueOrThrow({ where: { id } })
  const real = createTicketWorkSeam(db, localFixtureAdmission(db))
  const job = TriggerTicketDispatchJobPayloadSchema.parse({
    organizationId: s.organizationId, taskEventId: columnEventId })
  await dispatchTicketEvent(db, job, { seam: { ...real, wakeTicketWork: async (tx, input) => {
    await tx.projectMember.deleteMany({ where: { projectId: s.projectId, userId: mover.userId } })
    return real.wakeTicketWork(tx, input)
  } } })
  const row = await db.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: s.triggerId,
    payload: { path: ['taskEventId'], equals: columnEventId! } } })
  assert.equal(row.status, 'skipped')
  assert.equal(row.errorMessage, 'not_board_editor')
})

runDatabaseTest('a parked combined resume still requires the current assignment proof', async t => {
  const { db, s, id, work, enter, replay, delivery } = await combinedWork(t)
  await finishRuns(db, work.threadId)
  await move(db, s, id, s.columns.review)
  await db.agentTicketWork.update({ where: { id: work.id }, data: { status: 'parked' } })
  await db.task.update({ where: { id }, data: { assignmentEventId: null } })
  await enter(id)
  await replay()
  assert.equal((await delivery())?.status, 'skipped')
  assert.equal((await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).status, 'parked')
})

runDatabaseTest('legacy queue recovery cannot resume a suspended Goal or announce a delivery', async t => {
  const { db, s, id, work, goal } = await combinedWork(t)
  const { owner } = await goal()
  await updateGoal(db, s.actorContext, owner, { action: 'pause', revision: 1 })
  await db.agentTicketWork.update({ where: { id: work.id }, data: { status: 'queued', clockStartedAt: null } })
  await resumeLegacyTicketQueue(db, work.id)
  assert.equal((await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).status, 'queued')
  assert.equal(await db.taskEvent.count({ where: { taskId: id, eventType: 'work_resumed' } }), 0)
  assert.equal(await db.agentTriggerDelivery.count({ where: {
    triggerId: s.triggerId, dedupeKey: `project-manager-migration:${work.id}`,
  } }), 0)
})

runDatabaseTest('a reminder locks its trigger before its work claim can race first execution', async t => {
  const { db, s, id, work } = await combinedWork(t)
  let locked = false
  await settleTicketDelivery(db, {
    triggerId: s.triggerId, dedupeKey: randomUUID(),
    base: { reminderId: randomUUID(), taskId: id, eventType: 'reminder', originKind: 'system' },
    decision: { kind: 'follow', source: 'reminder', workId: work.id, wakeReason: 'reminder', untrusted: false },
    claim: async () => {
      try {
        await db.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${s.triggerId}::uuid FOR NO KEY UPDATE NOWAIT`
      } catch (error) {
        if (!/55P03|could not obtain lock/.test(String(error))) throw error
        locked = true
      }
      return false
    },
    act: async () => assert.fail('the reminder lost its claim'),
  })
  assert.ok(locked)
})
