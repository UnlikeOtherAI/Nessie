import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import { workflowStarter } from '@nessie/schemas'
import {
  ensureTicketWorkCheckBack,
  TICKET_WORK_BLOCKED_IDLE_CHECK_NOTE,
  TICKET_WORK_HOURLY_CHECK_NOTE,
  TICKET_WORK_IDLE_REVIEW_CHECK_NOTE,
} from '@nessie/team-admin'

import { runTicketWorkSweep } from '../../src/control/ticket-work-sweep.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import { drainTicketJobs, finishRuns, move, newTask, type TicketWorkSeed } from './ticket-work-fixture.js'

const pendingOf = (prisma: PrismaClient, workId: string) =>
  prisma.agentReminder.findMany({ where: { workId, status: 'pending' } })

const clearPending = (prisma: PrismaClient, workId: string) =>
  prisma.agentReminder.updateMany({
    where: { workId, status: 'pending' },
    data: { status: 'cancelled', cancelledReason: 'replaced' },
  })

const cleanFeedback = { status: 'confirmed', snapshot: { state: 'open', incomplete: ['checks'], checks: {} } }

export async function runBlockedIdleReminderTests(
  prisma: PrismaClient, s: TicketWorkSeed, seen: Set<string>,
  startWork: () => Promise<{ task: { id: string }; work: { id: string; threadId: string } }>,
  onRealRun: (work: { id: string; threadId: string }) => Promise<BuiltinToolRuntimeContext>,
) {
  const prereq = await newTask(prisma, s)
  const { task, work } = await startWork()
  const context = await onRealRun(work)
  await prisma.taskDependency.create({ data: { taskId: task.id, dependsOnTaskId: prereq.id } })

  const env = await prisma.devEnvironment.create({ data: { organizationId: s.organizationId, teamId: s.teamId } })
  const writerId = randomUUID()
  const reqKey = randomUUID()
  const now = new Date()
  await prisma.$executeRaw`
    INSERT INTO dev_ticket_writers (
      id, task_id, work_id, agent_id, project_id, team_id, organization_id,
      assignment_revision, generation, source, request_key, intent, canonical_repository,
      branch, worktree, pr_number, session_id, last_run_id, feedback_state, created_at
    ) VALUES (
      ${writerId}::uuid, ${task.id}::uuid, ${work.id}::uuid, ${s.agentId}::uuid,
      ${s.projectId}::uuid, ${s.teamId}::uuid, ${s.organizationId}::uuid,
      1, 1, 't3', ${reqKey}::uuid, '{}'::jsonb, 'acme/app',
      'feat/blocked', '/tmp/wt', 55, 't3-blocked', 'run-1',
      ${JSON.stringify(cleanFeedback)}::jsonb, ${new Date(now.getTime() - 60_000)}
    )`
  await prisma.devThreadLink.create({
    data: {
      id: writerId, organizationId: s.organizationId, teamId: s.teamId, environmentId: env.id,
      taskId: task.id, projectId: s.projectId, remoteProjectId: 'proj-1', threadId: 't3-blocked',
      requestKey: reqKey, requestDigest: 'dig-1', credentialDigest: 'cred-1',
      role: 'implementer', title: 'Blocked idle session', state: 'idle',
      lastCheckedAt: new Date(now.getTime() - 5 * 60_000),
      agentId: s.agentId, runId: context.run.id,
    },
  })
  await clearPending(prisma, work.id)

  const armLong = async () => {
    const res = await executeBuiltinTool('check_back_in', { minutes: 480, note: 'waiting on prereq' }, context)
    assert.equal(res.success, true, res.output)
    assert.doesNotMatch(res.output, /not 480/)
  }
  const assertTightened = async (label: string) => {
    await runTicketWorkSweep(prisma, { now })
    const mins = ((await pendingOf(prisma, work.id))[0]!.dueAt.getTime() - now.getTime()) / 60_000
    assert.ok(mins <= 60.5, `${label}: expected <=60m, got ${mins}`)
  }

  // Confirmed zero-workflow open PR (lastChecks null, incomplete: ['checks'], checks: {}) backs off to 12h.
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id, now }), true)
  const [blockedAuto] = await pendingOf(prisma, work.id)
  assert.equal(blockedAuto!.note, TICKET_WORK_BLOCKED_IDLE_CHECK_NOTE)
  const blockedMins = (blockedAuto!.dueAt.getTime() - now.getTime()) / 60_000
  assert.ok(blockedMins > 719 && blockedMins <= 720.5, `expected ~720m blocked fallback, got ${blockedMins}`)

  // H1: Null/unverified/incomplete/pending/failed/unknown CI on open PR tightens back to <= 60m.
  for (const [label, fb] of [
    ['null feedback', null],
    ['unverified feedback', { status: 'unverified', snapshot: { state: 'open', incomplete: [], checks: {} } }],
    ['incomplete actions', { status: 'confirmed', snapshot: { state: 'open', incomplete: ['actions'], checks: {} } }],
    ['incomplete statuses', { status: 'confirmed', snapshot: { state: 'open', incomplete: ['statuses'], checks: {} } }],
    ['pending check', { status: 'confirmed', snapshot: {
      state: 'open', incomplete: ['checks'], checks: { c1: { state: 'pending' } },
    } }],
    ['failed check', { status: 'confirmed', snapshot: {
      state: 'open', incomplete: ['checks'], checks: { c1: { state: 'failed' } },
    } }],
    ['unknown check', { status: 'confirmed', snapshot: {
      state: 'open', incomplete: ['checks'], checks: { c1: { state: 'unknown' } },
    } }],
  ] as const) {
    await armLong()
    await prisma.$executeRaw`UPDATE dev_ticket_writers SET feedback_state = ${fb ? JSON.stringify(fb) : null}::jsonb
      WHERE id = ${writerId}::uuid`
    await assertTightened(label)
    await prisma.$executeRaw`UPDATE dev_ticket_writers SET feedback_state = ${JSON.stringify(cleanFeedback)}::jsonb
      WHERE id = ${writerId}::uuid`
  }

  // Mismatched open work.pullRequestUrl with null lastChecks tightens even when an unreleased writer has a clean PR.
  await armLong()
  await prisma.agentTicketWork.update({
    where: { id: work.id },
    data: { pullRequestUrl: 'https://github.com/acme/app/pull/99', lastPrState: 'OPEN', lastChecks: Prisma.DbNull },
  })
  await assertTightened('mismatched open work PR with null checks')
  await prisma.agentTicketWork.update({
    where: { id: work.id },
    data: { pullRequestUrl: 'https://github.com/acme/app/pull/55' },
  })
  await armLong()
  await prisma.agentTicketWork.update({
    where: { id: work.id },
    data: { pullRequestUrl: null, lastPrState: null },
  })

  // Recorded failing or pending lastChecks tighten via sweep when unnotified.
  for (const checks of [{ passed: 2, failed: 1, pending: 0 }, { passed: 2, failed: 0, pending: 1 }]) {
    await armLong()
    await prisma.agentTicketWork.update({ where: { id: work.id }, data: { lastChecks: checks } })
    await assertTightened('lastChecks ' + JSON.stringify(checks))
    await prisma.agentTicketWork.update({ where: { id: work.id }, data: { lastChecks: Prisma.DbNull } })
  }

  // Already-notified failed CI on current head with no outbox allows 12h blocked_idle;
  // outbox, new head, new check id, or extra work.lastChecks failure still tighten.
  const snap = { head: 'abc123', state: 'open', incomplete: ['checks'], checks: { c1: { id: 'r1', state: 'failed' } } }
  const notifiedFailed = { status: 'confirmed', snapshot: snap, notified: snap }
  const oneFail = { passed: 0, failed: 1, pending: 0 }
  const setFb = (fb: unknown) => prisma.$executeRaw`UPDATE dev_ticket_writers
    SET feedback_state = ${JSON.stringify(fb)}::jsonb WHERE id = ${writerId}::uuid`
  await setFb(notifiedFailed)
  await prisma.agentTicketWork.update({
    where: { id: work.id },
    data: { pullRequestUrl: 'https://github.com/acme/app/pull/55', lastPrState: 'OPEN', lastChecks: oneFail },
  })
  await clearPending(prisma, work.id)
  assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id, now }), true)
  assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_BLOCKED_IDLE_CHECK_NOTE)
  for (const [label, fb, lc] of [
    ['outbox pending', { ...notifiedFailed, outbox: { key: 'k1' } }, null],
    ['new head', { ...notifiedFailed, snapshot: { ...snap, head: 'def456' } }, null],
    ['new check id', { ...notifiedFailed, snapshot: { ...snap, checks: { c1: { id: 'r2', state: 'failed' } } } }, null],
    ['extra work.lastChecks failure', notifiedFailed, { passed: 0, failed: 2, pending: 0 }],
  ] as const) {
    await armLong()
    await setFb(fb)
    if (lc) await prisma.agentTicketWork.update({ where: { id: work.id }, data: { lastChecks: lc } })
    await assertTightened(label)
    await setFb(notifiedFailed)
    await prisma.agentTicketWork.update({ where: { id: work.id }, data: { lastChecks: oneFail } })
  }
  await setFb(cleanFeedback)
  await prisma.agentTicketWork.update({
    where: { id: work.id }, data: { pullRequestUrl: null, lastPrState: null, lastChecks: Prisma.DbNull },
  })

  // H2: Work-unit failing checks and merged PR state tighten via sweep.
  const def = await prisma.workflowDefinition.create({
    data: { teamId: s.teamId, organizationId: s.organizationId, name: 'WF',
      graph: JSON.parse(JSON.stringify(workflowStarter('Blank'))) },
  })
  const rev = await prisma.workflowRevision.create({
    data: { definitionId: def.id, version: 1, graph: JSON.parse(JSON.stringify(workflowStarter('Blank'))) },
  })
  const inst = await prisma.workflowInstallationV2.create({ data: { revisionId: rev.id } })
  const wfRun = await prisma.workflowRunV2.create({
    data: { delegatedActorId: s.editorId, event: 'manual', taskId: task.id,
      installationId: inst.id, cursor: {}, revisionId: rev.id },
  })
  const unit = await prisma.workUnit.create({
    data: { workflowRunId: wfRun.id, repository: 'acme/app', workspace: 'w', branch: 'feat/blocked' },
  })
  try {
    await prisma.$executeRaw`UPDATE dev_ticket_writers SET work_unit_id = ${unit.id}::uuid WHERE id = ${writerId}::uuid`
    await armLong()
    await prisma.workUnit.update({ where: { id: unit.id }, data: { lastChecks: { passed: 0, failed: 1, pending: 0 } } })
    await assertTightened('work unit failing checks')
    await prisma.workUnit.update({ where: { id: unit.id }, data: { lastChecks: Prisma.DbNull } })
    await armLong()
    await prisma.workUnit.update({ where: { id: unit.id }, data: { lastPrState: 'MERGED' } })
    await assertTightened('work unit merged')
    await prisma.$executeRaw`UPDATE dev_ticket_writers SET work_unit_id = NULL WHERE id = ${writerId}::uuid`

    // H4: Native sessionIds and pending T3 reviewer block backoff; recording t3Review clears it.
    await armLong()
    await prisma.agentTicketWork.update({ where: { id: work.id }, data: { sessionIds: ['native-rev-1'] } })
    await assertTightened('active native sessionIds')
    await prisma.agentTicketWork.update({ where: { id: work.id }, data: { sessionIds: [] } })

    await armLong()
    const revThread = await prisma.devUsageThread.create({
      data: { organizationId: s.organizationId, teamId: s.teamId, projectId: s.projectId,
        taskId: task.id, environmentId: env.id, threadId: 't3-rev-1', role: 'reviewer' },
    })
    await assertTightened('pending T3 reviewer')
    await prisma.agentTicketWork.update({
      where: { id: work.id },
      data: { deliveryReceipt: { t3Review: { threadId: 't3-rev-1' } } },
    })
    await armLong()
    await prisma.devUsageThread.delete({ where: { id: revThread.id } })
    await prisma.agentTicketWork.update({ where: { id: work.id }, data: { deliveryReceipt: Prisma.DbNull } })

    // Two parallel reviewers: unit t3_review evidence and finished usage for only reviewer A must not hide reviewer B.
    await armLong()
    await prisma.workUnit.update({
      where: { id: unit.id },
      data: {
        lastPrState: 'OPEN',
        pullRequest: { headSha: 'b'.repeat(40) },
        evidence: [{ environment: 't3_review', headSha: 'b'.repeat(40) }],
      },
    })
    await prisma.$executeRaw`UPDATE dev_ticket_writers SET work_unit_id = ${unit.id}::uuid WHERE id = ${writerId}::uuid`
    const revA = await prisma.devUsageThread.create({
      data: { organizationId: s.organizationId, teamId: s.teamId, projectId: s.projectId,
        taskId: task.id, environmentId: env.id, threadId: 't3-rev-a', role: 'reviewer' },
    })
    const revB = await prisma.devUsageThread.create({
      data: { organizationId: s.organizationId, teamId: s.teamId, projectId: s.projectId,
        taskId: task.id, environmentId: env.id, threadId: 't3-rev-b', role: 'reviewer' },
    })
    await prisma.devRunUsage.create({
      data: { taskId: task.id, runId: 'rev-a-run-1', usageThreadId: revA.id, ordinal: 1,
        status: 'completed', attempts: 1, models: [], coverage: 'complete', observedAt: now },
    })
    await assertTightened('second pending reviewer not hidden by first usage or unit evidence')
    await prisma.devRunUsage.create({
      data: { taskId: task.id, runId: 'rev-b-run-1', usageThreadId: revB.id, ordinal: 1,
        status: 'completed', attempts: 1, models: [], coverage: 'complete', observedAt: now },
    })
    await armLong()
    await prisma.devUsageThread.deleteMany({ where: { id: { in: [revA.id, revB.id] } } })
    await prisma.$executeRaw`UPDATE dev_ticket_writers SET work_unit_id = NULL WHERE id = ${writerId}::uuid`
    await prisma.workUnit.update({
      where: { id: unit.id },
      data: { lastPrState: null, pullRequest: Prisma.DbNull, evidence: [] },
    })

    // M1, M2, and unreleased-writer guards (publication, stale link, withdrawn, fenced, working, failed,
    // non-t3, open coordination question).
    await armLong()
    await prisma.$executeRaw`UPDATE dev_ticket_writers SET publication = '{"phase":"posting"}'::jsonb
      WHERE id = ${writerId}::uuid`
    await assertTightened('unresolved publication')
    await prisma.$executeRaw`UPDATE dev_ticket_writers SET publication = NULL WHERE id = ${writerId}::uuid`

    await armLong()
    await prisma.devThreadLink.update({
      where: { id: writerId }, data: { lastCheckedAt: new Date(now.getTime() - 90 * 60_000) },
    })
    await assertTightened('stale link observation')
    await prisma.devThreadLink.update({
      where: { id: writerId }, data: { lastCheckedAt: new Date(now.getTime() - 5 * 60_000) },
    })

    await armLong()
    await prisma.$executeRaw`UPDATE dev_ticket_writers SET withdrawn_at = ${now} WHERE id = ${writerId}::uuid`
    await assertTightened('withdrawn writer')
    await prisma.$executeRaw`UPDATE dev_ticket_writers SET withdrawn_at = NULL WHERE id = ${writerId}::uuid`

    await armLong()
    await prisma.devThreadLink.update({ where: { id: writerId }, data: { fencedAt: now } })
    await assertTightened('fenced link')
    await prisma.devThreadLink.update({ where: { id: writerId }, data: { fencedAt: null } })

    for (const state of ['working', 'failed'] as const) {
      await armLong()
      await prisma.devThreadLink.update({ where: { id: writerId }, data: { state } })
      await assertTightened(`link state ${state}`)
      await prisma.devThreadLink.update({ where: { id: writerId }, data: { state: 'idle' } })
    }

    await armLong()
    await prisma.$executeRaw`UPDATE dev_ticket_writers SET source = 'native' WHERE id = ${writerId}::uuid`
    await assertTightened('non-t3 writer')
    await prisma.$executeRaw`UPDATE dev_ticket_writers SET source = 't3' WHERE id = ${writerId}::uuid`

    const coordId = randomUUID()
    await armLong()
    await prisma.devTicketCoordination.create({
      data: { id: coordId, writerId, workId: work.id, organizationId: s.organizationId, teamId: s.teamId,
        projectId: s.projectId, generation: 1, coordinatorRunId: context.run.id,
        key: 'q-1', kind: 'question', status: 'human' },
    })
    await assertTightened('open human coordination question')
    await prisma.devTicketCoordination.delete({ where: { id: coordId } })

    // Closing the prerequisite tightens; awaitingAnswerAt backs off again and clearing it tightens via sweep.
    await armLong()
    await prisma.task.update({ where: { id: prereq.id }, data: { status: 'done' } })
    await assertTightened('prerequisite closed')

    await prisma.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: now } })
    await clearPending(prisma, work.id)
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id, now }), true)
    assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_BLOCKED_IDLE_CHECK_NOTE)
    await prisma.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: null } })
    await assertTightened('awaitingAnswerAt cleared')

    // M4 & M3 & m2: Transferred-PR archived predecessor + reopened active released link + note refresh (m1).
    const relAt = new Date(now.getTime() - 20_000)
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
    const succReq = randomUUID()
    await prisma.$executeRaw`
      INSERT INTO dev_ticket_writers (
        id, task_id, work_id, agent_id, project_id, team_id, organization_id,
        assignment_revision, generation, source, request_key, intent, canonical_repository,
        branch, worktree, pr_number, session_id, last_run_id, feedback_state, created_at
      ) VALUES (
        ${succId}::uuid, ${task.id}::uuid, ${work.id}::uuid, ${s.agentId}::uuid,
        ${s.projectId}::uuid, ${s.teamId}::uuid, ${s.organizationId}::uuid,
        1, 1, 't3', ${succReq}::uuid,
        ${JSON.stringify({ transfer: { from: writerId, number: 55, head: 'a'.repeat(40), marker: writerId } })}::jsonb,
        'acme/app', 'feat/blocked', '/tmp/wt2', 55, 't3-succ', 'run-2', ${JSON.stringify(cleanFeedback)}::jsonb,
        ${new Date(now.getTime() - 10_000)}
      )`
    await prisma.devThreadLink.create({
      data: {
        id: succId, organizationId: s.organizationId, teamId: s.teamId, environmentId: env.id,
        taskId: task.id, projectId: s.projectId, remoteProjectId: 'proj-1', threadId: 't3-succ',
        requestKey: succReq, requestDigest: 'dig-2', credentialDigest: 'cred-1',
        role: 'implementer', title: 'Successor session', state: 'idle',
        lastCheckedAt: new Date(now.getTime() - 2 * 60_000), agentId: s.agentId, runId: context.run.id,
      },
    })
    // While PR is OPEN, transferred predecessor does NOT block blocked_idle backoff.
    await prisma.task.update({ where: { id: prereq.id }, data: { status: 'inbox' } })
    await prisma.agentTicketWork.update({ where: { id: work.id }, data: { lastPrState: 'OPEN' } })
    await clearPending(prisma, work.id)
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id, now }), true)
    assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_BLOCKED_IDLE_CHECK_NOTE)

    // Once PR merges in Review and successor is released, unsettled transferred predecessor blocks idle_review.
    await move(prisma, s, task.id, s.columns.review)
    await drainTicketJobs(prisma, s, seen)
    await finishRuns(prisma, work.threadId)
    await prisma.agentTicketWork.update({ where: { id: work.id }, data: { lastPrState: 'MERGED' } })
    await prisma.$executeRaw`
      UPDATE dev_ticket_writers SET withdrawn_at = ${now}, released_at = ${now}, shutdown = '{"archived":true}'::jsonb
      WHERE id = ${succId}::uuid`
    await clearPending(prisma, work.id)
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id, now }), true)
    assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_HOURLY_CHECK_NOTE)

    // Reopened released writer observed working blocks idle_review (M3); once closed with post-release archived=false,
    // idle_review passes.
    await prisma.devThreadLink.update({
      where: { id: writerId },
      data: {
        state: 'working', lastCheckedAt: new Date(relAt.getTime() + 5_000),
        organizeState: { archived: false, settled: false, snoozed: false, group: null },
      },
    })
    await clearPending(prisma, work.id)
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id, now }), true)
    assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_HOURLY_CHECK_NOTE)

    await prisma.devThreadLink.update({ where: { id: writerId }, data: { state: 'closed' } })
    await clearPending(prisma, work.id)
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id, now }), true)
    assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)

    // idle_review guards: active sessionIds, pending T3 reviewer, open work.lastChecks, and released work-unit CI.
    const assertIdleReviewBlocked = async (label: string) => {
      await clearPending(prisma, work.id)
      assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id, now }), true)
      assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_HOURLY_CHECK_NOTE, label)
    }
    await prisma.agentTicketWork.update({ where: { id: work.id }, data: { sessionIds: ['native-rev-2'] } })
    await assertIdleReviewBlocked('idle_review native sessionIds')
    await prisma.agentTicketWork.update({ where: { id: work.id }, data: { sessionIds: [] } })

    const reviewIdleRev = await prisma.devUsageThread.create({
      data: { organizationId: s.organizationId, teamId: s.teamId, projectId: s.projectId,
        taskId: task.id, environmentId: env.id, threadId: 't3-rev-idle', role: 'reviewer' },
    })
    await assertIdleReviewBlocked('idle_review pending T3 reviewer')
    await prisma.devUsageThread.delete({ where: { id: reviewIdleRev.id } })

    await prisma.agentTicketWork.update({
      where: { id: work.id },
      data: { lastPrState: 'OPEN', lastChecks: { passed: 1, failed: 1, pending: 0 } },
    })
    await assertIdleReviewBlocked('idle_review open PR failing checks')
    await prisma.agentTicketWork.update({
      where: { id: work.id },
      data: { lastPrState: 'MERGED', lastChecks: Prisma.DbNull },
    })

    await prisma.workUnit.update({
      where: { id: unit.id },
      data: { lastPrState: 'OPEN', lastChecks: { passed: 0, failed: 1, pending: 0 } },
    })
    await prisma.$executeRaw`UPDATE dev_ticket_writers SET work_unit_id = ${unit.id}::uuid WHERE id = ${succId}::uuid`
    await assertIdleReviewBlocked('idle_review released work-unit open PR failing checks')
    await prisma.$executeRaw`UPDATE dev_ticket_writers SET work_unit_id = NULL WHERE id = ${succId}::uuid`
    await prisma.workUnit.update({ where: { id: unit.id }, data: { lastPrState: null, lastChecks: Prisma.DbNull } })
    await clearPending(prisma, work.id)
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id, now }), true)
    assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)

    // m1: Moving from idle_review to blocked_idle refreshes the pending automatic fallback note.
    await prisma.agentTicketWork.update({ where: { id: work.id }, data: { lastPrState: 'CLOSED' } })
    await move(prisma, s, task.id, s.columns.inProgress, { kind: 'token', keyId: 'mcp-key-1' })
    await drainTicketJobs(prisma, s, seen)
    await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: context.run.id, now })
    assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_BLOCKED_IDLE_CHECK_NOTE)

    // H1: An open work.pullRequestUrl with zero matching unreleased ticket PR writers and null lastChecks tightens.
    await prisma.agentTicketWork.update({
      where: { id: work.id },
      data: { pullRequestUrl: 'https://github.com/acme/app/pull/55', lastPrState: 'OPEN', lastChecks: Prisma.DbNull },
    })
    await assertTightened('open work PR with null checks and no unreleased PR writer')

    // Single transient failed wake stays at 60m retry; a live retry run is not clamped; 2 consecutive failures
    // restore 12h backoff (applies to both blocked_idle and idle_review).
    await prisma.agentTicketWork.update({
      where: { id: work.id },
      data: { pullRequestUrl: null, lastPrState: 'CLOSED', lastChecks: Prisma.DbNull },
    })
    await prisma.run.updateMany({ where: { threadId: work.threadId }, data: { status: 'completed' } })
    const latestRun = await prisma.run.findFirst({
      where: { threadId: work.threadId },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    })
    const baseMs = Math.max(Date.now(), now.getTime(), latestRun?.createdAt.getTime() ?? 0)
    const fail1 = await prisma.run.create({
      data: {
        agentId: s.agentId, threadId: work.threadId, status: 'failed',
        createdAt: new Date(baseMs + 1_000),
      },
    })
    await clearPending(prisma, work.id)
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: fail1.id, now }), true)
    assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_HOURLY_CHECK_NOTE)

    const retryRunning = await prisma.run.create({
      data: {
        agentId: s.agentId, threadId: work.threadId, status: 'running',
        createdAt: new Date(baseMs + 2_000),
      },
    })
    await armLong()
    await prisma.run.update({ where: { id: retryRunning.id }, data: { status: 'failed' } })
    await clearPending(prisma, work.id)
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: retryRunning.id, now }), true)
    assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_BLOCKED_IDLE_CHECK_NOTE)

    // Same single-failure vs consecutive-failure rule in idle_review.
    await prisma.task.update({ where: { id: task.id }, data: { status: 'review' } })
    await clearPending(prisma, work.id)
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: retryRunning.id, now }), true)
    assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_IDLE_REVIEW_CHECK_NOTE)
    await prisma.run.update({ where: { id: fail1.id }, data: { status: 'completed' } })
    await clearPending(prisma, work.id)
    assert.equal(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: retryRunning.id, now }), true)
    assert.equal((await pendingOf(prisma, work.id))[0]!.note, TICKET_WORK_HOURLY_CHECK_NOTE)
  } finally {
    // Revisions are immutable (`workflow_revision_immutable`); move the definition into
    // a kept org/team so the seeded organisation can still be deleted in after().
    await prisma.$executeRaw`UPDATE dev_ticket_writers SET work_unit_id = NULL WHERE work_id = ${work.id}::uuid`
    await prisma.workUnit.deleteMany({ where: { id: unit.id } })
    await prisma.workflowRunV2.deleteMany({ where: { id: wfRun.id } })
    await prisma.workflowInstallationV2.deleteMany({ where: { id: inst.id } })
    const kept = await prisma.organization.create({ data: { name: `workflow-kept-${def.id}` } })
    const keptProject = await prisma.project.create({ data: { name: 'Kept', organizationId: kept.id } })
    const keptTeam = await prisma.team.create({ data: { name: 'Kept', projectId: keptProject.id } })
    await prisma.workflowDefinition.update({
      where: { id: def.id },
      data: { organizationId: kept.id, teamId: keptTeam.id },
    })
  }
}
