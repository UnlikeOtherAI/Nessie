import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { drainPendingThreadMessages } from '@nessie/db'
import { endTicketWork } from '@nessie/executor-manage'
import { kickoffEventAllowsEndedWork } from '@nessie/schemas'
import {
  ensureTicketWorkCheckBack,
  TICKET_WORK_HOURLY_CHECK_NOTE,
  TICKET_WORK_IDLE_REVIEW_CHECK_NOTE,
  TICKET_WORK_IMPORT_PEER_RECOVERED_NOTE,
} from '@nessie/team-admin'

import { sweepDueAgentReminders } from '../../src/control/agent-reminder-fire.js'
import { kickoffMetadata } from '../../src/control/ticket-work-run.js'
import { runTicketWorkSweep } from '../../src/control/ticket-work-sweep.js'
import { revalidateClaimedTicketQuestions } from '../../src/run/execute/ticket-question-kickoff.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { runDatabaseTest } from './support.js'
import { runBlockedIdleReminderTests } from './ticket-work-blocked-idle-cases.js'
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

  // Superseded archived-unsettled or interrupted archiveRetirement keeps the ticket hourly,
  // while an owner-escalated reversal (ownerCheckAt) allows 12h idle_review backoff
  // unless the link itself reopens to working/waiting.
  const supersededId = randomUUID()
  const supEnv = await prisma.devEnvironment.create({ data: { organizationId: s.organizationId, teamId: s.teamId } })
  const supLink = {
    id: supersededId, organizationId: s.organizationId, teamId: s.teamId, environmentId: supEnv.id,
    taskId: task.id, projectId: s.projectId, remoteProjectId: 'proj-old', threadId: 't3-old',
    requestKey: randomUUID(), requestDigest: 'd', credentialDigest: 'c', role: 'implementer',
    title: 'Superseded session', state: 'closed', provider: 'codex', agentId: s.agentId, runId: context.run.id,
    organizeState: { archived: true, settled: false, snoozed: false, group: null },
  }
  await prisma.$executeRaw`
    UPDATE dev_ticket_writers SET intent = '{}'::jsonb, session_id = 't3-new', last_run_id = 'run-new'
    WHERE id = ${writerId}::uuid`
  await prisma.devThreadLink.create({ data: supLink })
  await prisma.$executeRaw`
    INSERT INTO dev_ticket_writers (
      id, task_id, work_id, agent_id, project_id, team_id, organization_id,
      assignment_revision, generation, source, request_key, intent,
      created_at, released_at, withdrawn_at, session_id, last_run_id, worktree, branch, shutdown
    ) VALUES (
      ${supersededId}::uuid, ${task.id}::uuid, ${work.id}::uuid, ${s.agentId}::uuid,
      ${s.projectId}::uuid, ${s.teamId}::uuid, ${s.organizationId}::uuid,
      1, 1, 't3', ${randomUUID()}::uuid, '{}'::jsonb,
      now() - interval '1 minute', now(), now(), 't3-old', 'run-old', '/tmp/wt', 'feat/old', '{"archived":true}'::jsonb
    )`
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
  assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_HOURLY_CHECK_NOTE)
  await clearPending(prisma, work.id)
  await prisma.$executeRaw`
    UPDATE dev_ticket_writers SET intent = '{"archiveRetirement":true}'::jsonb WHERE id = ${supersededId}::uuid`
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
  assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_HOURLY_CHECK_NOTE)
  await clearPending(prisma, work.id)
  const ownerEscalated = JSON.stringify({
    archiveRetirement: { key: 'k', id: randomUUID(), step: 'unarchive', ownerCheckAt: new Date().toISOString() },
  })
  await prisma.$executeRaw`
    UPDATE dev_ticket_writers SET intent = ${ownerEscalated}::jsonb WHERE id = ${supersededId}::uuid`
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
  assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)
  await clearPending(prisma, work.id)
  await prisma.devThreadLink.update({ where: { id: supersededId }, data: { state: 'working' } })
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
  assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_HOURLY_CHECK_NOTE)
  await clearPending(prisma, work.id)
  await prisma.$executeRaw`DELETE FROM dev_ticket_writers WHERE id = ${supersededId}::uuid`
  await prisma.devThreadLink.delete({ where: { id: supersededId } })
  await prisma.devEnvironment.delete({ where: { id: supEnv.id } })

  // A released PR writer with importScanUnavailable stays in 12h backoff while its blocking
  // peer is unchanged/offline/paused, and tightens ONCE with an actionable note on recovery.
  const peerExec = await prisma.executor.create({
    data: {
      organizationId: s.organizationId, pairingTeamId: s.teamId, pairingOwnerUserId: s.editorId,
      label: 'Peer import recovery', scopeKind: 'private', status: 'online', activeConnectionEpoch: 10n,
    },
  })
  const peerEnv = await prisma.devEnvironment.create({
    data: { organizationId: s.organizationId, teamId: s.teamId, machineId: peerExec.id },
  })
  const setPeerIntent = (extra: Record<string, unknown>) => prisma.$executeRaw`
    UPDATE dev_ticket_writers SET intent = ${JSON.stringify(extra)}::jsonb WHERE id = ${writerId}::uuid`
  const setPeerMarker = (peers: unknown) => setPeerIntent({
    importScanUnavailable: { at: new Date().toISOString(), peers },
  })
  try {
    const samePeer = [{
      environmentId: peerEnv.id, machineId: peerExec.id, status: 'online', epoch: '10', paused: false,
    }]
    await setPeerMarker(samePeer)
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
    assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)

    // Epoch advance pulls the 12h reminder inside 60m ONCE (even with awaitingAnswerAt set),
    // stamps acknowledgedAt, and returns to 12h if the next run does not clear the marker.
    await prisma.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: new Date() } })
    await prisma.executor.update({ where: { id: peerExec.id }, data: { activeConnectionEpoch: 11n } })
    await runTicketWorkSweep(prisma)
    assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_IMPORT_PEER_RECOVERED_NOTE)
    await clearPending(prisma, work.id)
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
    assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)
    await clearPending(prisma, work.id)
    await prisma.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: null } })

    // Offline -> online tightens.
    await prisma.executor.update({ where: { id: peerExec.id }, data: { status: 'offline' } })
    await setPeerMarker([{
      environmentId: peerEnv.id, machineId: peerExec.id, status: 'offline', epoch: '11', paused: false,
    }])
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
    assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)
    await prisma.executor.update({ where: { id: peerExec.id }, data: { status: 'online' } })
    await runTicketWorkSweep(prisma)
    assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_IMPORT_PEER_RECOVERED_NOTE)
    await clearPending(prisma, work.id)

    // Timed work pause: active deadline stays 12h; expired dev_paused_until tightens even with dev_paused_at set.
    const pausedAt = new Date()
    await prisma.executor.update({
      where: { id: peerExec.id },
      data: { devPausedAt: pausedAt, devPausedUntil: new Date(pausedAt.getTime() + 600_000) },
    })
    await setPeerMarker([{
      environmentId: peerEnv.id, machineId: peerExec.id, status: 'online', epoch: '11', paused: true,
    }])
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
    assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)
    await prisma.executor.update({
      where: { id: peerExec.id },
      data: { devPausedUntil: new Date(pausedAt.getTime() - 60_000) },
    })
    await runTicketWorkSweep(prisma)
    assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_IMPORT_PEER_RECOVERED_NOTE)
    await clearPending(prisma, work.id)
    await prisma.executor.update({ where: { id: peerExec.id }, data: { devPausedAt: null, devPausedUntil: null } })

    // Settled import, removed peer, and malformed marker all stay 12h.
    await setPeerIntent({
      importSettlement: { token: 'tok-done', sha: 'abc123' },
      importScanUnavailable: {
        at: new Date().toISOString(),
        peers: [{ environmentId: peerEnv.id, machineId: peerExec.id, status: 'offline', epoch: '11', paused: false }],
      },
    })
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
    assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)
    await clearPending(prisma, work.id)
    await setPeerMarker([
      { environmentId: peerEnv.id, machineId: peerExec.id, status: 'online', epoch: '99999999999999999999', paused: false },
      'bad',
    ])
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id }), true)
    assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)
    await clearPending(prisma, work.id)
  } finally {
    await prisma.$executeRaw`UPDATE dev_ticket_writers SET intent = '{}'::jsonb WHERE id = ${writerId}::uuid`
    await prisma.devEnvironment.delete({ where: { id: peerEnv.id } })
    await prisma.executor.delete({ where: { id: peerExec.id } })
  }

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
    await runBlockedIdleReminderTests(
      prisma, s, seen,
      () => startWork(prisma, s, seen),
      (work) => onRealRun(prisma, ticketWorkToolContext(prisma, s, work)),
    )
  },
)

runDatabaseTest(
  'ended ticket work withdraws queued live-only wakes at drain and claim while preserving explicit end wakes',
  async (t) => {
    const prisma = new PrismaClient()
    const s = await seedTicketWork(prisma)
    t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
    const seen = new Set<string>()

    // Eligibility helper distinguishes explicit end wakes, legacy moves, live moves and live-only wakes.
    assert.equal(kickoffEventAllowsEndedWork({ reason: 'ticket_moved', allowsEndedWork: true }), true)
    assert.equal(kickoffEventAllowsEndedWork({ reason: 'ticket_moved' }), true)
    assert.equal(kickoffEventAllowsEndedWork({ reason: 'ticket_moved', allowsEndedWork: false }), false)
    assert.equal(kickoffEventAllowsEndedWork({ reason: 'reminder' }), false)
    assert.equal(kickoffEventAllowsEndedWork({ reason: 't3_request' }), false)

    // 1. Live-only reminder queued behind an active run whose work ends -> withdrawn on drain, zero zombie run.
    const first = await startWork(prisma, s, seen)
    const wakesBeforeFirst = (await prisma.agentTicketWork.findUniqueOrThrow({
      where: { id: first.work.id }, select: { wakeCount: true },
    })).wakeCount
    const busy1 = await prisma.run.create({ data: {
      agentId: s.agentId, threadId: first.work.threadId, ticketWorkId: first.work.id, status: 'running',
    } })
    await prisma.agentReminder.create({ data: {
      agentId: s.agentId, threadId: first.work.threadId, workId: first.work.id,
      dueAt: new Date(Date.now() - 1_000), note: 'pre-closure check',
    } })
    await sweepDueAgentReminders(prisma, { limit: 20, humanAuthorityAdmission: localFixtureAdmission(prisma) })
    const pending1 = await prisma.runThreadPendingMessage.findFirstOrThrow({
      where: { threadId: first.work.threadId }, select: { messageId: true, triggerDeliveryId: true },
    })
    assert.ok(pending1.triggerDeliveryId)
    await prisma.$transaction(tx => endTicketWork(tx, {
      work: first.work, status: 'done', reason: 'left_flow', news: 'quiet', by: `agent:${s.agentId}`,
    }))
    await prisma.run.update({ where: { id: busy1.id }, data: { status: 'completed', finishedAt: new Date() } })
    const drained1 = await drainPendingThreadMessages(prisma, { agentId: s.agentId, threadId: first.work.threadId })
    assert.equal(drained1, null)
    assert.equal(await prisma.runThreadPendingMessage.count({ where: { threadId: first.work.threadId } }), 0)
    assert.equal(await prisma.message.findUnique({ where: { id: pending1.messageId } }), null)
    assert.equal((await prisma.agentTicketWork.findUniqueOrThrow({
      where: { id: first.work.id }, select: { wakeCount: true },
    })).wakeCount, wakesBeforeFirst)
    const delivery1 = await prisma.agentTriggerDelivery.findUniqueOrThrow({
      where: { id: pending1.triggerDeliveryId }, select: { status: true, errorMessage: true },
    })
    assert.deepEqual(delivery1, { status: 'skipped', errorMessage: 'no_longer_applies' })

    // 2. Folded live reminder + live ticket_moved + explicit end move -> strips live events, runs end wake.
    const second = await startWork(prisma, s, seen)
    const busy2 = await prisma.run.create({ data: {
      agentId: s.agentId, threadId: second.work.threadId, ticketWorkId: second.work.id, status: 'running',
    } })
    await prisma.agentReminder.create({ data: {
      agentId: s.agentId, threadId: second.work.threadId, workId: second.work.id,
      dueAt: new Date(Date.now() - 1_000), note: 'folded reminder',
    } })
    await sweepDueAgentReminders(prisma, { limit: 20, humanAuthorityAdmission: localFixtureAdmission(prisma) })
    await move(prisma, s, second.task.id, s.columns.review)
    await drainTicketJobs(prisma, s, seen)
    await move(prisma, s, second.task.id, s.columns.done)
    await drainTicketJobs(prisma, s, seen)
    await prisma.run.update({ where: { id: busy2.id }, data: { status: 'completed', finishedAt: new Date() } })
    const drained2 = await drainPendingThreadMessages(prisma, { agentId: s.agentId, threadId: second.work.threadId })
    assert.ok(drained2, 'explicit end wake must still drain')
    const endRun = await prisma.run.findUniqueOrThrow({
      where: { id: drained2 }, select: { triggerMessage: { select: { metadata: true } } },
    })
    const surviving = kickoffMetadata(endRun.triggerMessage?.metadata ?? null)
    assert.ok(surviving)
    assert.equal(surviving.events.length, 1)
    assert.equal(surviving.events[0]?.reason, 'ticket_moved')
    assert.equal(surviving.events[0]?.allowsEndedWork, true)

    // 3. Pending Run already claimed before work ended -> cancelled cleanly at revalidateClaimedTicketQuestions.
    const third = await startWork(prisma, s, seen)
    const wakesBeforeThird = (await prisma.agentTicketWork.findUniqueOrThrow({
      where: { id: third.work.id }, select: { wakeCount: true },
    })).wakeCount
    await prisma.agentReminder.create({ data: {
      agentId: s.agentId, threadId: third.work.threadId, workId: third.work.id,
      dueAt: new Date(Date.now() - 1_000), note: 'claimed before end',
    } })
    await sweepDueAgentReminders(prisma, { limit: 20, humanAuthorityAdmission: localFixtureAdmission(prisma) })
    const claimedRun = await prisma.run.findFirstOrThrow({
      where: { threadId: third.work.threadId, status: 'pending', ticketWorkId: third.work.id },
      select: { id: true, triggerMessageId: true, triggerDeliveryId: true },
    })
    assert.ok(claimedRun.triggerMessageId && claimedRun.triggerDeliveryId)
    await prisma.$transaction(tx => endTicketWork(tx, {
      work: third.work, status: 'cancelled', reason: 'left_flow', news: 'quiet', by: `agent:${s.agentId}`,
    }))
    const revalidated = await prisma.$transaction(tx => revalidateClaimedTicketQuestions(tx, {
      runId: claimedRun.id, agentId: s.agentId, threadId: third.work.threadId,
      workId: third.work.id, messageId: claimedRun.triggerMessageId!,
    }))
    assert.equal(revalidated, 'cancelled')
    const afterRun = await prisma.run.findUniqueOrThrow({
      where: { id: claimedRun.id }, select: { status: true, triggerDeliveryId: true },
    })
    assert.deepEqual(afterRun, { status: 'cancelled', triggerDeliveryId: null })
    const afterDelivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({
      where: { id: claimedRun.triggerDeliveryId }, select: { status: true, errorMessage: true },
    })
    assert.deepEqual(afterDelivery, { status: 'skipped', errorMessage: 'no_longer_applies' })
    assert.equal((await prisma.agentTicketWork.findUniqueOrThrow({
      where: { id: third.work.id }, select: { wakeCount: true },
    })).wakeCount, wakesBeforeThird)
  },
)
