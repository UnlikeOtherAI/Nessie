import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import {
  ensureTicketWorkCheckBack,
  TICKET_WORK_BLOCKED_IDLE_CHECK_NOTE,
  TICKET_WORK_HOURLY_CHECK_NOTE,
  TICKET_WORK_IDLE_REVIEW_CHECK_NOTE,
} from '@nessie/team-admin'

import { runTicketWorkSweep } from '../../src/control/ticket-work-sweep.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import { runDatabaseTest } from './support.js'
import {
  drainTicketJobs, finishRuns, move, newTask, seedTicketWork, ticketWorkToolContext, type TicketWorkSeed,
} from './ticket-work-fixture.js'

const startWork = async (prisma: PrismaClient, s: TicketWorkSeed, seen: Set<string>) => {
  const task = await newTask(prisma, s)
  await move(prisma, s, task.id, s.columns.inProgress)
  await drainTicketJobs(prisma, s, seen)
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { triggerId: s.triggerId, taskId: task.id } })
  await finishRuns(prisma, work.threadId)
  return { task, work }
}

const onRealRun = async (
  prisma: PrismaClient,
  context: BuiltinToolRuntimeContext,
): Promise<BuiltinToolRuntimeContext> => {
  const run = await prisma.run.create({
    data: { agentId: context.agentId, threadId: context.run.threadId, status: 'completed' },
  })
  return { ...context, run: { ...context.run, id: run.id } }
}

const pendingOf = (prisma: PrismaClient, workId: string) =>
  prisma.agentReminder.findMany({ where: { workId, status: 'pending' } })

const clearPending = (prisma: PrismaClient, workId: string) =>
  prisma.agentReminder.updateMany({
    where: { workId, status: 'pending' },
    data: { status: 'cancelled', cancelledReason: 'replaced' },
  })

const assertNoLiveRuns = async (prisma: PrismaClient, threadId: string) => {
  assert.equal(await prisma.run.count({
    where: { threadId, status: { in: ['pending', 'running', 'waiting_approval', 'waiting_input'] } },
  }), 0, `expected no live runs on thread ${threadId}`)
}

runDatabaseTest('settled Review tickets back off to 12h, guard all unsettled receipts, and tighten via sweep on non-waking moves', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const seen = new Set<string>()
  const { task, work } = await startWork(prisma, s, seen)
  const context = await onRealRun(prisma, ticketWorkToolContext(prisma, s, work))

  // Review with an active unreleased writer stays on the 60-minute cap.
  await move(prisma, s, task.id, s.columns.review)
  await drainTicketJobs(prisma, s, seen)
  await finishRuns(prisma, work.threadId)
  const writerId = randomUUID()
  const requestKey = randomUUID()
  await prisma.$executeRaw`
    INSERT INTO dev_ticket_writers (
      id, task_id, work_id, agent_id, project_id, team_id, organization_id,
      assignment_revision, generation, source, request_key, intent, pr_number
    ) VALUES (
      ${writerId}::uuid, ${task.id}::uuid, ${work.id}::uuid, ${s.agentId}::uuid,
      ${s.projectId}::uuid, ${s.teamId}::uuid, ${s.organizationId}::uuid,
      1, 1, 't3', ${requestKey}::uuid, '{}'::jsonb, 42
    )`
  const activeLong = await executeBuiltinTool('check_back_in', { minutes: 480, note: 'still open' }, context)
  assert.equal(activeLong.success, true, activeLong.output)
  assert.match(activeLong.output, /checked at least hourly, so this is 60 minutes, not 480/)
  await clearPending(prisma, work.id)

  // Withdrawn but not yet released stays on the 60-minute safety net.
  await prisma.$executeRaw`
    UPDATE dev_ticket_writers SET withdrawn_at = now() WHERE id = ${writerId}::uuid`
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
  assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_HOURLY_CHECK_NOTE)
  await clearPending(prisma, work.id)

  // Released writer with missing=true or unsettled mergeWake stays hourly.
  await prisma.$executeRaw`
    UPDATE dev_ticket_writers SET released_at = now(),
      shutdown = '{"archived":true,"missing":true}'::jsonb
    WHERE id = ${writerId}::uuid`
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
  assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_HOURLY_CHECK_NOTE)
  await clearPending(prisma, work.id)

  await prisma.$executeRaw`
    UPDATE dev_ticket_writers SET shutdown = '{"archived":true}'::jsonb,
      feedback_state = '{"mergeWake":"abc123"}'::jsonb
    WHERE id = ${writerId}::uuid`
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
  assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_HOURLY_CHECK_NOTE)
  await clearPending(prisma, work.id)

  // Pending transfer source receipt keeps the ticket hourly.
  const turnKey = randomUUID()
  await prisma.$executeRaw`
    UPDATE dev_ticket_writers
    SET feedback_state = '{"mergeWake":"abc123","settledMerge":"abc123"}'::jsonb,
        intent = '{"originalEnvironmentId":"env-1"}'::jsonb
    WHERE id = ${writerId}::uuid`
  await prisma.$executeRaw`
    INSERT INTO dev_ticket_turns (writer_id, request_key, digest, run_id, receipt)
    VALUES (${writerId}::uuid, ${turnKey}::uuid, 'd1', ${context.run.id}, '{"mode":"transferred"}'::jsonb)`
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
  assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_HOURLY_CHECK_NOTE)
  await clearPending(prisma, work.id)
  await prisma.$executeRaw`DELETE FROM dev_ticket_turns WHERE writer_id = ${writerId}::uuid`

  // Pending import settlement keeps the ticket hourly.
  await prisma.$executeRaw`
    UPDATE dev_ticket_writers SET intent = '{"importToken":"tok-1"}'::jsonb WHERE id = ${writerId}::uuid`
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
  assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_HOURLY_CHECK_NOTE)
  await clearPending(prisma, work.id)

  // Interrupted archiveRetirement on a superseded writer keeps the ticket hourly.
  const supersededId = randomUUID()
  await prisma.$executeRaw`
    UPDATE dev_ticket_writers SET intent = '{}'::jsonb WHERE id = ${writerId}::uuid`
  await prisma.$executeRaw`
    INSERT INTO dev_ticket_writers (
      id, task_id, work_id, agent_id, project_id, team_id, organization_id,
      assignment_revision, generation, source, request_key, intent,
      released_at, worktree, branch
    ) VALUES (
      ${supersededId}::uuid, ${task.id}::uuid, ${work.id}::uuid, ${s.agentId}::uuid,
      ${s.projectId}::uuid, ${s.teamId}::uuid, ${s.organizationId}::uuid,
      1, 1, 't3', ${randomUUID()}::uuid, '{"archiveRetirement":true}'::jsonb,
      now(), '/tmp/wt', 'feat/old'
    )`
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
  assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_HOURLY_CHECK_NOTE)
  await clearPending(prisma, work.id)
  await prisma.$executeRaw`DELETE FROM dev_ticket_writers WHERE id = ${supersededId}::uuid`

  // A later non-PR writer released with shutdown.missing=true keeps the ticket hourly
  // even when an earlier writer was cleanly archived, while a provably unstarted
  // writer (pr_number NULL, shutdown NULL) does not block backoff.
  const missingNonPrId = randomUUID()
  await prisma.$executeRaw`
    INSERT INTO dev_ticket_writers (
      id, task_id, work_id, agent_id, project_id, team_id, organization_id,
      assignment_revision, generation, source, request_key, intent,
      released_at, shutdown
    ) VALUES (
      ${missingNonPrId}::uuid, ${task.id}::uuid, ${work.id}::uuid, ${s.agentId}::uuid,
      ${s.projectId}::uuid, ${s.teamId}::uuid, ${s.organizationId}::uuid,
      1, 1, 't3', ${randomUUID()}::uuid, '{}'::jsonb,
      now(), '{"archived":true,"missing":true}'::jsonb
    )`
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
  assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_HOURLY_CHECK_NOTE)
  await clearPending(prisma, work.id)
  await prisma.$executeRaw`
    UPDATE dev_ticket_writers SET shutdown = NULL WHERE id = ${missingNonPrId}::uuid`

  // Cleanly settled writer (plus provably unstarted non-PR row) backs off to 12 hours.
  const now = new Date()
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id, now }), true)
  const [idleFallback] = await pendingOf(prisma, work.id)
  assert.equal(idleFallback!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)
  const idleMinutes = (idleFallback!.dueAt.getTime() - now.getTime()) / 60_000
  assert.ok(idleMinutes > 719 && idleMinutes <= 720.5, `expected ~720m idle fallback, got ${idleMinutes}`)

  // Sibling Review ticket waiting for a human answer (no writers) also backs off to 12h
  // and stays untouched when the sweep tightens another ticket.
  const sibling = await startWork(prisma, s, seen)
  await move(prisma, s, sibling.task.id, s.columns.review)
  await drainTicketJobs(prisma, s, seen)
  await finishRuns(prisma, sibling.work.threadId)
  await prisma.agentTicketWork.update({ where: { id: sibling.work.id }, data: { awaitingAnswerAt: now } })
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: sibling.work.id, runId: null, now }), true)
  const [siblingBefore] = await pendingOf(prisma, sibling.work.id)
  assert.equal(siblingBefore!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)

  // Token-origin move back to In progress does not start a run; runTicketWorkSweep
  // alone must pull the 12h automatic reminder back inside 60 minutes.
  const runsBeforeMove = await prisma.run.count({ where: { threadId: work.threadId } })
  await move(prisma, s, task.id, s.columns.inProgress, { kind: 'token', keyId: 'mcp-key-1' })
  await drainTicketJobs(prisma, s, seen)
  assert.equal(await prisma.run.count({ where: { threadId: work.threadId } }), runsBeforeMove)
  await assertNoLiveRuns(prisma, work.threadId)
  await assertNoLiveRuns(prisma, sibling.work.threadId)
  await runTicketWorkSweep(prisma, { now })
  const [pulledAuto] = await pendingOf(prisma, work.id)
  assert.equal(pulledAuto!.note, TICKET_WORK_HOURLY_CHECK_NOTE)
  const pulledAutoMinutes = (pulledAuto!.dueAt.getTime() - now.getTime()) / 60_000
  assert.ok(pulledAutoMinutes > 59 && pulledAutoMinutes <= 60.5, `expected <=60m, got ${pulledAutoMinutes}`)
  const [siblingAfter] = await pendingOf(prisma, sibling.work.id)
  assert.equal(siblingAfter!.dueAt.getTime(), siblingBefore!.dueAt.getTime())

  // Back in Review: explicit 1440m check_back_in is honoured, and a non-waking
  // token-origin move to In progress + runTicketWorkSweep pulls it back to 60m.
  await move(prisma, s, task.id, s.columns.review)
  await drainTicketJobs(prisma, s, seen)
  await finishRuns(prisma, work.threadId)
  const beforeExplicit = Date.now()
  const explicit = await executeBuiltinTool('check_back_in', { minutes: 1440, note: 'waiting on UAT' }, context)
  assert.equal(explicit.success, true, explicit.output)
  assert.doesNotMatch(explicit.output, /not 1440/)
  const [explicitRow] = await pendingOf(prisma, work.id)
  const explicitMinutes = (explicitRow!.dueAt.getTime() - beforeExplicit) / 60_000
  assert.ok(explicitMinutes > 1439 && explicitMinutes < 1441, `expected 1440m, got ${explicitMinutes}`)

  await move(prisma, s, task.id, s.columns.inProgress, { kind: 'token', keyId: 'mcp-key-1' })
  await drainTicketJobs(prisma, s, seen)
  await assertNoLiveRuns(prisma, work.threadId)
  await assertNoLiveRuns(prisma, sibling.work.threadId)
  const sweepNow = new Date()
  await runTicketWorkSweep(prisma, { now: sweepNow })
  const [pulledExplicit] = await pendingOf(prisma, work.id)
  assert.equal(pulledExplicit!.note, 'waiting on UAT')
  const pulledExplicitMinutes = (pulledExplicit!.dueAt.getTime() - sweepNow.getTime()) / 60_000
  assert.ok(pulledExplicitMinutes > 59 && pulledExplicitMinutes <= 60.5, `expected <=60m, got ${pulledExplicitMinutes}`)
})

runDatabaseTest(
  'blocked/awaiting cleanly idle tickets back off to 12h, guard transferred archives, and tighten on change',
  async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const seen = new Set<string>()
  const prereq = await newTask(prisma, s)
  const { task, work } = await startWork(prisma, s, seen)
  const context = await onRealRun(prisma, ticketWorkToolContext(prisma, s, work))
  await prisma.taskDependency.create({ data: { taskId: task.id, dependsOnTaskId: prereq.id } })

  // Unreleased writer with a cleanly idle DevThreadLink while blocked on an open prerequisite.
  const writerId = randomUUID()
  const envId = randomUUID()
  const reqKey = randomUUID()
  await prisma.$executeRaw`
    INSERT INTO dev_ticket_writers (
      id, task_id, work_id, agent_id, project_id, team_id, organization_id,
      assignment_revision, generation, source, request_key, intent, branch, worktree, pr_number, session_id, last_run_id
    ) VALUES (
      ${writerId}::uuid, ${task.id}::uuid, ${work.id}::uuid, ${s.agentId}::uuid,
      ${s.projectId}::uuid, ${s.teamId}::uuid, ${s.organizationId}::uuid,
      1, 1, 't3', ${reqKey}::uuid, '{}'::jsonb, 'feat/blocked', '/tmp/wt', 55, 't3-blocked', 'run-1'
    )`
  await prisma.devThreadLink.create({
    data: {
      id: writerId, organizationId: s.organizationId, teamId: s.teamId, environmentId: envId,
      taskId: task.id, projectId: s.projectId, remoteProjectId: 'proj-1', threadId: 't3-blocked',
      requestKey: reqKey, requestDigest: 'dig-1', credentialDigest: 'cred-1',
      role: 'implementer', title: 'Blocked idle session', state: 'idle',
      agentId: s.agentId, runId: context.run.id,
    },
  })
  await clearPending(prisma, work.id)

  // Automatic fallback backs off to 12h with TICKET_WORK_BLOCKED_IDLE_CHECK_NOTE.
  const now = new Date()
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id, now }), true)
  const [blockedAuto] = await pendingOf(prisma, work.id)
  assert.equal(blockedAuto!.note, TICKET_WORK_BLOCKED_IDLE_CHECK_NOTE)
  const blockedMins = (blockedAuto!.dueAt.getTime() - now.getTime()) / 60_000
  assert.ok(blockedMins > 719 && blockedMins <= 720.5, `expected ~720m blocked fallback, got ${blockedMins}`)

  // Explicit 480m check_back_in is honoured while cleanly idle & blocked.
  const explicitBlocked = await executeBuiltinTool(
    'check_back_in', { minutes: 480, note: 'waiting on prereq' }, context,
  )
  assert.equal(explicitBlocked.success, true, explicitBlocked.output)
  assert.doesNotMatch(explicitBlocked.output, /not 480/)

  // Failing checks or an open coordination question immediately tighten via sweep back inside 60m.
  await prisma.agentTicketWork.update({
    where: { id: work.id },
    data: { lastChecks: { passed: 2, failed: 1, pending: 0 } },
  })
  await runTicketWorkSweep(prisma, { now })
  const [pulledChecks] = await pendingOf(prisma, work.id)
  assert.ok((pulledChecks!.dueAt.getTime() - now.getTime()) / 60_000 <= 60.5)
  await prisma.agentTicketWork.update({
    where: { id: work.id },
    data: { lastChecks: { passed: 3, failed: 0, pending: 0 } },
  })
  await executeBuiltinTool('check_back_in', { minutes: 480, note: 'waiting on prereq' }, context)

  const coordId = randomUUID()
  await prisma.devTicketCoordination.create({
    data: {
      id: coordId, writerId, workId: work.id, organizationId: s.organizationId, teamId: s.teamId,
      projectId: s.projectId, generation: 1, coordinatorRunId: context.run.id,
      key: 'q-1', kind: 'question', status: 'human',
    },
  })
  await runTicketWorkSweep(prisma, { now })
  assert.ok(((await pendingOf(prisma, work.id))[0]!.dueAt.getTime() - now.getTime()) / 60_000 <= 60.5)
  await prisma.devTicketCoordination.delete({ where: { id: coordId } })

  // A working session also tightens via sweep.
  await executeBuiltinTool('check_back_in', { minutes: 480, note: 'waiting on prereq' }, context)
  await prisma.devThreadLink.update({ where: { id: writerId }, data: { state: 'working' } })
  await runTicketWorkSweep(prisma, { now })
  assert.ok(((await pendingOf(prisma, work.id))[0]!.dueAt.getTime() - now.getTime()) / 60_000 <= 60.5)
  await prisma.devThreadLink.update({ where: { id: writerId }, data: { state: 'idle' } })

  // Closing the prerequisite (done) tightens the long reminder back to <= 60m.
  await executeBuiltinTool('check_back_in', { minutes: 480, note: 'waiting on prereq' }, context)
  await prisma.task.update({ where: { id: prereq.id }, data: { status: 'done' } })
  await runTicketWorkSweep(prisma, { now })
  assert.ok(((await pendingOf(prisma, work.id))[0]!.dueAt.getTime() - now.getTime()) / 60_000 <= 60.5)

  // Cleanly idle writer + awaitingAnswerAt (even with no open prereqs) also backs off to 12h,
  // unless lastPrState is MERGED.
  await prisma.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: now } })
  await clearPending(prisma, work.id)
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id, now }), true)
  assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_BLOCKED_IDLE_CHECK_NOTE)
  await prisma.agentTicketWork.update({ where: { id: work.id }, data: { lastPrState: 'MERGED' } })
  await runTicketWorkSweep(prisma, { now })
  assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_HOURLY_CHECK_NOTE)
  await prisma.agentTicketWork.update({
    where: { id: work.id },
    data: { awaitingAnswerAt: null, lastPrState: 'MERGED' },
  })

  // Review ticket with a transferred-PR archived predecessor (stale organizeState before release)
  // stays hourly until settled; once observed reopened after release it no longer blocks idle_review.
  await move(prisma, s, task.id, s.columns.review)
  await drainTicketJobs(prisma, s, seen)
  await finishRuns(prisma, work.threadId)
  const relAt = new Date(now.getTime() - 10_000)
  await prisma.$executeRaw`
    UPDATE dev_ticket_writers
    SET withdrawn_at = ${relAt}, released_at = ${relAt}, shutdown = '{"archived":true,"threadId":"t3-blocked"}'::jsonb
    WHERE id = ${writerId}::uuid`
  await prisma.devThreadLink.update({
    where: { id: writerId },
    data: {
      state: 'closed', lastCheckedAt: new Date(relAt.getTime() - 5_000),
      organizeState: { archived: false, settled: false, snoozed: false, group: null },
    },
  })
  const succId = randomUUID()
  await prisma.$executeRaw`
    INSERT INTO dev_ticket_writers (
      id, task_id, work_id, agent_id, project_id, team_id, organization_id,
      assignment_revision, generation, source, request_key, intent, branch, worktree, pr_number,
      session_id, last_run_id, created_at, withdrawn_at, released_at, shutdown
    ) VALUES (
      ${succId}::uuid, ${task.id}::uuid, ${work.id}::uuid, ${s.agentId}::uuid,
      ${s.projectId}::uuid, ${s.teamId}::uuid, ${s.organizationId}::uuid,
      1, 1, 't3', ${randomUUID()}::uuid,
      ${JSON.stringify({ transfer: { from: writerId, number: 55, head: 'a'.repeat(40), marker: writerId } })}::jsonb,
      'feat/blocked', '/tmp/wt2', 55, 't3-succ', 'run-2', ${now}, ${now}, ${now}, '{"archived":true}'::jsonb
    )`
  await clearPending(prisma, work.id)
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id, now }), true)
  assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_HOURLY_CHECK_NOTE)

  // Once a fresh observation after release records archived=false (reopened), the historical
  // shutdown receipt is ignored even while settled=false, allowing idle_review 12h backoff.
  await prisma.devThreadLink.update({
    where: { id: writerId },
    data: {
      lastCheckedAt: new Date(relAt.getTime() + 5_000),
      organizeState: { archived: false, settled: false, snoozed: false, group: null },
    },
  })
  await clearPending(prisma, work.id)
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id, now }), true)
  assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)
})
