import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

import { prepareActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { admitClaimedCheckpointSources } from '../../src/run/execute/checkpoint-source-admission.js'
import { runHasCurrentStartOccurrence } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'
import { resumeSuspendedRun, type GoalBudgetState } from '@nessie/team-admin'
import { readContextView } from '../../src/run/execute/context-state-store.js'
import { threadLabelOf, withThreadLabel } from '../../src/run/execute/thread-token.js'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'

import {
  catalogTurn, CHECKPOINT_NOTE, personContext,
  startOneOnOneHarness,
  type OneOnOneHarness,
  type OneOnOneRoom,
} from './one-on-one-run-fixture.js'
import { registerReplySkillTests } from './reply-skill-checkpoint.fixture.js'
import { verifySetupRetry } from './reply-setup-retry.fixture.js'
import { expireAppConnection } from './expired-app-connection.fixture.js'
import { runDatabaseTest } from './support.js'

// Pause keeps a working run's place; Stop abandons it
// (docs/standards/tech-and-run-budgets.md → "Active run lifecycle controls").
// The flag `POST /api/v1/agents/runs/:id/pause` writes is set here directly while the run
// waits on its model, exactly where a person presses Pause; everything after it
// is the real run executor, whose Stop/Pause watch ends the model call in
// flight. The route itself is `api/test/run-pause.test.ts`.

const ORIGINAL = '  Rebuild the VAT position Ω-009 for the last quarter.\nKeep checksum 00:Č:0042 exact.  '
const PAUSED_WORK = `Opening the quarter.\n${CHECKPOINT_NOTE}`
/** The request as the model reads it: its thread label, then the person's exact bytes. */
const originalTurn = async (prisma: PrismaClient, runId: string): Promise<string> => {
  const { triggerMessageId } = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
  assert(triggerMessageId)
  return withThreadLabel(threadLabelOf(await prisma.message.findUniqueOrThrow({
    where: { id: triggerMessageId }, select: { id: true, rootMessageId: true, createdAt: true } })), ORIGINAL)
}
const pausedView = async (prisma: PrismaClient, runId: string) => {
  const view = await readContextView(prisma, runId)
  assert(view)
  const asked = await originalTurn(prisma, runId)
  const original = view.manifest.blocks.find(block => block.retention === 'protected'
    && block.messages.some(message => message.content === asked))
  assert(original, 'the exact original request remains a protected durable block')
  assert(view.manifest.blocks.some(block => block.messages.some(message => message.content === PAUSED_WORK)),
    'meaningful paused work remains in the durable working manifest')
  return { view, original }
}
const assertResumed = async (h: OneOnOneHarness, sourceRunId: string, resumedRunId: string,
  priorBudget: GoalBudgetState) => {
  const [sourceRun, resumedRun] = await Promise.all([
    h.prisma.run.findUniqueOrThrow({ where: { id: sourceRunId } }),
    h.prisma.run.findUniqueOrThrow({ where: { id: resumedRunId } }),
  ])
  const currentBudget = sourceRun.goalBudgetState as unknown as GoalBudgetState
  assert.equal(currentBudget.createdAt, priorBudget.createdAt, 'resume never restarts the allowance clock')
  assert.deepEqual(currentBudget.reservations.slice(0, priorBudget.reservations.length), priorBudget.reservations,
    'resume preserves every prior reservation and settlement')
  assert(currentBudget.reservations.length > priorBudget.reservations.length, 'new inference spends the same ledger')
  assert.equal(sourceRun.pauseRequestedAt, null, 'the claimed pause resume reopens the same ordinary root')
  assert.equal(resumedRun.continuationOfRunId, sourceRunId)
  assert.equal(resumedRun.goalBudgetRootRunId, sourceRun.goalBudgetRootRunId,
    'reply/Continue retain the existing technical root rather than admitting fresh zero usage')
  const source = await pausedView(h.prisma, sourceRunId)
  const asked = await originalTurn(h.prisma, sourceRunId)
  const resumed = await readContextView(h.prisma, resumedRunId)
  assert(resumed)
  assert(resumed.manifest.blocks.some(block => block.retention === 'protected'
    && block.hash === source.original.hash && block.messages.some(message => message.content === asked)))
  assert(resumed.manifest.blocks.some(block => block.messages.some(message => message.content === PAUSED_WORK)))
  const request = JSON.parse(h.requests[0]!) as { messages: Array<{ content?: string }> }
  assert(request.messages.some(message => message.content === asked), 'provider receives the exact original bytes')
  assert(request.messages.some(message => message.content === PAUSED_WORK), 'provider receives meaningful paused work')
  assert.equal(h.requests.length, 1, 'resume makes one main request')
  for (const body of h.inferenceRequests) {
    if (body === h.requests[0]) continue
    const utility = JSON.parse(body) as { messages: Array<{ role?: string; content?: string }> }
    assert(utility.messages[0]?.role === 'system'
      && utility.messages[0].content?.startsWith('[nessie.follow_up_review.v1]\n'),
    'the only extra inference is the existing completion review, never a checkpoint summary')
  }
}

let harness: OneOnOneHarness | null = null
const useHarness = async (): Promise<OneOnOneHarness> => {
  harness ??= await startOneOnOneHarness()
  return harness
}

const flag = (prisma: PrismaClient, runId: string, flags: { cancel?: boolean; pause?: boolean }, userId: string) =>
  prisma.run.update({
    where: { id: runId },
    data: {
      ...(flags.pause ? { pauseRequestedAt: new Date(), pauseRequestedByUserId: userId } : {}),
      ...(flags.cancel ? { cancelRequestedAt: new Date(), cancelRequestedByUserId: userId } : {}),
    },
  })

/**
 * A run pressed while it worked: after one settled step, the flags land during
 * its second model call, which is held past the run's one-second Stop/Pause
 * watch (`run-control.ts`) — the press reaches the call in flight, and the
 * model never answers it.
 */
const pressedRun = async (
  h: OneOnOneHarness,
  room: OneOnOneRoom,
  flags: { cancel?: boolean; pause?: boolean },
) => {
  const started = await h.startRun(room, ORIGINAL)
  h.script(
    [catalogTurn(PAUSED_WORK, `pause-${started.runId.slice(0, 8)}`), { text: 'Rebuilt.' }],
    async (_body, index) => {
      if (index !== 1) return
      await flag(h.prisma, started.runId, flags, room.people[0]!)
      await delay(2_500)
    },
  )
  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })
  return started
}

const lastAnswer = (prisma: PrismaClient, room: OneOnOneRoom) =>
  prisma.message.findFirstOrThrow({
    where: { role: 'assistant', threadId: room.threadId },
    orderBy: { createdAt: 'desc' },
  })

runDatabaseTest('T4: a pause stops at the boundary with a checkpoint the notice offers to continue', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const started = await pressedRun(h, room, { pause: true })

  assert.equal(h.requests.length, 2, 'the run asked its model nothing after the call the pause interrupted')
  const run = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
  assert.equal(run.status, 'completed')
  const checkpoint = await h.prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: started.runId } })
  assert.equal(checkpoint.reason, 'paused')
  const { view } = await pausedView(h.prisma, started.runId)
  assert.equal(checkpoint.note, `Work paused at durable context revision ${view.manifest.revision}. `
    + 'Resume the protected assignment and recover retained evidence through context_view.')
  assert.equal(h.inferenceRequests.length, 2, 'Pause never asks for a model-written summary')
  assert.equal(checkpoint.consumedByRunId, null)
  assert.equal(checkpoint.crashState, null, 'resume uses the durable manifest rather than a serialized machine stack')

  const notice = await lastAnswer(h.prisma, room)
  assert.equal(notice.content, PAUSED_WORK, 'persisted body retains the exact partial model output')
  assert.deepEqual((notice.metadata as { runStop: unknown }).runStop, {
    checkpointId: checkpoint.id,
    continuable: true,
    runId: started.runId,
    stopReason: 'paused',
    notice: { version: 1, key: 'paused', partial: true, continuable: true },
  })
  const paused = await h.prisma.taskEvent.findFirstOrThrow({
    where: { eventType: 'run.paused', taskId: started.taskId },
  })
  assert.equal((paused.payload as { pausedByUserId: string }).pausedByUserId, room.people[0])
  assert.equal((paused.payload as { checkpointId: string }).checkpointId, checkpoint.id)

  // The admin holds "Pausing…" until the bubble goes: the run's outbox job
  // ends the stream with the notice, as it does for every finished run.
  await h.deliver(started.runId)
  const done = h.sse.find((event) => event.event === 'stream.done' && event.data.runId === started.runId)
  assert.equal(done?.data.messageId, notice.id)
})

runDatabaseTest('T4: Continue resumes a paused run from its checkpoint', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const started = await pressedRun(h, room, { pause: true })
  await h.deliver(started.runId)
  const checkpoint = await h.prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: started.runId } })

  const priorBudget = (await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } }))
    .goalBudgetState as unknown as GoalBudgetState
  const context = personContext(room, room.people[0]!)
  const continuation = await h.prisma.$transaction(tx => resumeSuspendedRun(tx, {
    runId: started.runId, suspendedStatus: null, organizationId: room.organizationId,
    resumeActorContext: context, resumedByUserId: room.people[0]!, interactive: true,
    triggerMessageId: started.messageId, queueKeyPrefix: 'run:pause-fixture',
  }))
  const job = await h.prisma.queueJob.findUniqueOrThrow({
    where: { idempotencyKey: `run:pause-fixture:${continuation.runId}` },
  })
  h.script('Picking up at receipt fifteen.')
  await h.executeRunJob(h.pipeline.deps, RunExecuteJobPayloadSchema.parse(job.payload),
    { attempt: 1, maxAttempts: 3 })

  assert.equal((await h.prisma.run.findUniqueOrThrow({ where: { id: continuation.runId } })).status, 'completed')
  await assertResumed(h, started.runId, continuation.runId, priorBudget)
  assert.equal((await h.prisma.runCheckpoint.findUniqueOrThrow({ where: { id: checkpoint.id } }))
    .consumedByRunId, continuation.runId)
  await h.deliver(continuation.runId)
})

for (const refusal of ['withdrawn start', 'stopped root', 'stopped approval', 'separate pause']) {
  runDatabaseTest(`a ${refusal} leaves the checkpoint unclaimed on reply`, async t => {
    const h = await useHarness()
    const room = await h.seedRoom(t)
    const started = await pressedRun(h, room, { pause: true })
    await h.deliver(started.runId)
    const source = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
    assert.ok(source.triggerDeliveryId)
    if (refusal === 'stopped approval' || refusal === 'separate pause') {
      await h.prisma.runCheckpoint.update({ where: { runId: source.id }, data: { reason: 'approval_required' } })
      if (refusal === 'stopped approval') {
        await h.prisma.run.update({ where: { id: source.id }, data: {
          status: 'waiting_approval', finishedAt: null, pauseRequestedAt: null, pauseRequestedByUserId: null,
        } })
        const { requestRunCancellation } = await import('../../../api/src/services/runs.js')
        const userId = room.people[0]!
        const stopped = await requestRunCancellation(h.prisma, { organizationId: room.organizationId,
          teamId: room.teamId, cancelledByUserId: userId, sourceActor: personContext(room, userId), runId: source.id })
        assert.equal(stopped.kind, 'cancelled')
      } else assert.ok(source.pauseRequestedAt)
    } else if (refusal === 'stopped root') {
      await flag(h.prisma, source.id, { cancel: true }, room.people[0]!)
    } else {
      await h.prisma.agentTriggerDelivery.update({ where: { id: source.triggerDeliveryId }, data: { status: 'skipped' } })
    }
    assert.equal(await runHasCurrentStartOccurrence(h.prisma, source.id), refusal !== 'withdrawn start')
    for (const question of ['Carry on, please.', 'Start another comparison.']) {
      const reply = await h.startRun(room, question)
      const original = await h.prisma.independentRunAdmissionReceipt.findUniqueOrThrow({ where: { runId: reply.runId } })
      assert.equal(original.nestedLineage, null)
      assert.equal(await runHasCurrentStartOccurrence(h.prisma, reply.runId), true)
      h.script('What should I compare?')
      await h.executeRunJob(h.pipeline.deps, reply.payload, { attempt: 1, maxAttempts: 3 })
      const fresh = await h.prisma.run.findUniqueOrThrow({ where: { id: reply.runId } })
      assert.equal(fresh.status, 'completed')
      assert.equal(fresh.continuationOfRunId, null)
      assert.equal(fresh.goalBudgetRootRunId, fresh.id)
      const checkpoint = await h.prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: source.id } })
      assert.equal(checkpoint.consumedByRunId, null)
      const proof = await h.prisma.independentRunAdmissionReceipt.findUniqueOrThrow({ where: { runId: reply.runId } })
      assert.deepEqual(proof, original)
      await h.deliver(reply.runId)
    }
  })
}

const expireParkedRun = async (prisma: PrismaClient, room: OneOnOneRoom, runId: string, taskId: string,
  reason: 'approval_required' | 'card_response') => {
  const { agentId, channelId, organizationId, projectId, teamId, threadId } = room
  const expiresAt = new Date(Date.now() - 60_000)
  if (reason === 'approval_required') {
    const { terminalizeWaitingApprovalRunInTransaction } = await import('../../../api/src/services/approval-resume.js')
    await prisma.$transaction(async tx => {
      const approval = await tx.approvalRequest.create({ data: {
        action: 'tool.invoke', agentId, channelId, continuationToken: randomUUID(), expiresAt, organizationId,
        projectId, reason: 'Review the comparison', requesterId: agentId, runId, status: 'expired', taskId,
        teamId, toolName: 'message_send', toolCallId: randomUUID(), argsHash: 'comparison',
      } })
      assert.ok(await terminalizeWaitingApprovalRunInTransaction(tx, approval.id, 'expired'))
    })
  } else {
    const { endRunWaitingOnExpiredCard } = await import('../../../api/src/services/agent-card-expiry.js')
    await prisma.$transaction(async tx => {
      const message = await tx.message.create({ data: { agentId, content: 'Confirm?', role: 'assistant', threadId } })
      const card = await tx.agentCard.create({ data: {
        agentId, channelId, expiresAt, messageId: message.id, organizationId, respondentUserIds: room.people,
        runId, spec: { schemaVersion: 1, title: 'Confirm?', blocks: [],
          actions: [{ key: 'ok', label: 'Confirm', style: 'primary', submits: false }] },
        status: 'expired', threadId, waitRunId: runId,
      } })
      assert.ok(await endRunWaitingOnExpiredCard(tx, { ...card, waitRunId: runId }))
    })
  }
}

for (const [prompt, status] of [
  ['approval_required', 'waiting_approval'], ['card_response', 'waiting_input'], ['app_connection', 'waiting_input'],
] as const) {
  for (const outcome of ['stop', 'expired continuation', 'expired root', 'other failure'] as const) {
    if (prompt === 'app_connection' && (outcome === 'stop' || outcome === 'other failure')) continue
    const reason = prompt === 'app_connection' ? 'card_response' : prompt
    runDatabaseTest(`a reply after ${outcome} on ${prompt} preserves the decision and accounting`, async t => {
      const h = await useHarness()
      const room = await h.seedRoom(t)
      const root = outcome === 'expired root' ? null : await pressedRun(h, room, { pause: true })
      if (root) await h.deliver(root.runId)
      const parked = await h.startRun(room, 'Continue the comparison.')
      h.script('The comparison needs a decision.')
      await h.executeRunJob(h.pipeline.deps, parked.payload, { attempt: 1, maxAttempts: 3 })
      await h.deliver(parked.runId)
      const run = (id: string) => h.prisma.run.findUniqueOrThrow({ where: { id } })
      assert.equal(h.requests.length, 1, 'parking requires one main request')
      const source = await run(parked.runId)
      const rootId = root?.runId ?? parked.runId
      assert.equal(source.continuationOfRunId, root?.runId ?? null)
      assert.equal(source.goalBudgetRootRunId, rootId)
      const { persistRunCheckpoint } = await import('../../src/run/execute/checkpoint.js')
      const checkpointId = await persistRunCheckpoint(h.prisma, {
        agentId: room.agentId, basis: [], disclosureSources: [], generation: root ? 2 : 1, investigation: {},
        note: 'Waiting for a decision on the comparison.', organizationId: room.organizationId, reason,
        rootMessageId: source.replyRootMessageId, runId: source.id, sources: [],
        taskId: parked.taskId, threadId: room.threadId,
      })
      await h.prisma.run.update({ where: { id: source.id }, data: { status, finishedAt: null } })
      const expired = outcome === 'expired continuation' || outcome === 'expired root'
      if (expired) {
        if (prompt === 'app_connection') await expireAppConnection(h.prisma, source.id, room.people[0]!)
        else await expireParkedRun(h.prisma, room, source.id, parked.taskId, reason)
      } else if (outcome === 'stop') {
        const { requestRunCancellation } = await import('../../../api/src/services/runs.js')
        const userId = room.people[0]!
        const stopped = await requestRunCancellation(h.prisma, { organizationId: room.organizationId,
          teamId: room.teamId, cancelledByUserId: userId, sourceActor: personContext(room, userId), runId: source.id })
        assert.equal(stopped.kind, 'cancelled')
      } else {
        await h.prisma.run.update({ where: { id: source.id }, data: { status: 'failed', finishedAt: new Date() } })
      }
      const ended = outcome === 'stop' ? 'cancelled' : 'failed'
      assert.equal((await run(source.id)).status, ended)
      const original = await run(rootId)
      assert.equal(original.status, root ? 'completed' : 'failed')
      assert.equal(original.cancelRequestedAt, null)
      assert.equal(original.pauseRequestedAt, null)
      assert.equal(await runHasCurrentStartOccurrence(h.prisma, source.id), true)

      const reply = await h.startRun(room, 'Please check the comparison again.')
      h.script('Here is the comparison.')
      await h.executeRunJob(h.pipeline.deps, reply.payload, { attempt: 1, maxAttempts: 3 })
      assert.equal(h.requests.length, 1, 'the new reply makes one main request')
      const result = await run(reply.runId)
      assert.equal(result.status, 'completed')
      assert.equal(result.continuationOfRunId, expired ? source.id : null)
      assert.equal(result.goalBudgetRootRunId, expired ? rootId : result.id)
      assert.equal((await run(source.id)).status, ended)
      const checkpoint = await h.prisma.runCheckpoint.findUniqueOrThrow({ where: { id: checkpointId } })
      assert.equal(checkpoint.consumedByRunId, expired ? result.id : null)
      if (!root) {
        const { reserveRootToolCall, settleRootToolCall, GoalBudgetError } = await import('@nessie/team-admin')
        await assert.rejects(reserveRootToolCall(h.prisma, { rootRunId: rootId, runId: rootId, toolCallId: 'old' }),
          error => error instanceof GoalBudgetError && error.code === 'GOAL_NOT_ACTIVE')
        const tool = { rootRunId: rootId, runId: result.id, toolCallId: 'new' }
        assert.equal((await reserveRootToolCall(h.prisma, tool)).replay, false)
        await settleRootToolCall(h.prisma, { ...tool, status: 'confirmed' })
      }
      await h.deliver(reply.runId)
    })
  }
}

runDatabaseTest('redelivery after a reply claims work reuses its exact continuation receipt', async t => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const started = await pressedRun(h, room, { pause: true })
  await h.deliver(started.runId)
  const reply = await h.startRun(room, 'Resume the review.')
  const { createWorkerHumanAuthority, HumanAuthorityDeferredError } = await import('../../src/run/human-authority.js')
  const { loadRunContext } = await import('../../src/run/execute/lifecycle.js')
  const { admitReplyCheckpoint } = await import('../../src/run/execute/reply-checkpoint-admission.js')
  const first = structuredClone(reply.payload)
  await createWorkerHumanAuthority(h.pipeline.deps, first.actorContext)()
  const context = await loadRunContext(h.prisma, first)
  assert(context)
  // Simulate a lost reader proof. A separate connection can acquire the
  // checkpoint lock during renewal, even though the first claim found a view.
  let unavailable = true
  context.assertHumanAuthority = async () => {
    await h.prisma.$transaction(tx => tx.$queryRaw`
      SELECT id FROM run_checkpoints WHERE run_id = ${started.runId}::uuid FOR UPDATE NOWAIT`)
    if (unavailable) throw new HumanAuthorityDeferredError('unavailable')
    await createWorkerHumanAuthority(h.pipeline.deps, first.actorContext)()
  }
  await assert.rejects(admitReplyCheckpoint(h.pipeline.deps, first, context),
    error => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'unavailable')
  const note = await h.prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: started.runId } })
  assert.equal(note.consumedByRunId, null)
  assert.equal(context.run.continuationOfRunId, null)
  unavailable = false
  const refresh = context.assertHumanAuthority
  // Renewal succeeds, but the receipt times out when saved sources are read.
  const real = localFixtureAdmission(h.prisma)
  let consumed = false
  const expiring: HumanAuthorityAdmission = Object.assign((scope: Parameters<typeof real>[0]) => real(scope), {
    prepare: real.prepare, consume: async () => {
      consumed = true
      return { status: 'expired' as const }
    },
  })
  context.assertHumanAuthority = async () => {
    const prepared = await prepareActorHumanAuthority(expiring, first.actorContext)
    assert(prepared.actorContext)
    first.actorContext = prepared.actorContext
  }
  await assert.rejects(admitReplyCheckpoint(h.pipeline.deps, first, context),
    error => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'unavailable')
  assert.ok(consumed)
  assert.equal((await h.prisma.runCheckpoint.findUniqueOrThrow({ where: { id: note.id } })).consumedByRunId, null)
  assert.equal(context.run.continuationOfRunId, null)
  context.assertHumanAuthority = refresh
  await refresh()
  await admitReplyCheckpoint(h.pipeline.deps, first, context)
  assert.equal(context.run.continuationOfRunId, started.runId)
  const receipt = () => h.prisma.independentRunAdmissionReceipt.findUniqueOrThrow({ where: { runId: reply.runId } })
  const claimed = await receipt()
  assert.ok(claimed.nestedLineage)
  assert.equal(claimed.writePermit, null)
  // Once committed, an outage must retry this same claim. An unbound actor cannot read the note.
  unavailable = true
  const basis = { sourceRunId: started.runId, basisScopes: [], disclosureSources: [] }
  const viewer = { kind: 'user' as const, userId: room.people[0]!, teamId: room.teamId, scopes: [] }
  await assert.rejects(admitClaimedCheckpointSources(h.pipeline.deps, first, context, basis, viewer),
    error => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'unavailable')
  // The second authority read is inside authorizeContextSources, after the viewer check.
  const readFailure = new Error('source lookup interrupted')
  let proofReads = 0
  await assert.rejects(admitClaimedCheckpointSources(h.pipeline.deps, first, {
    ...context, assertHumanAuthority: async () => { if (++proofReads === 2) throw readFailure },
  }, basis, viewer), error => error === readFailure)
  assert.equal(await admitClaimedCheckpointSources(h.pipeline.deps, structuredClone(first),
    { ...context, assertHumanAuthority: async () => undefined }, basis, viewer), false)
  const changed = { ...first, actorContext: { ...first.actorContext, tenant: {
    ...first.actorContext.tenant, teamId: randomUUID(),
  } } }
  assert.equal(await admitClaimedCheckpointSources(h.pipeline.deps, changed,
    { ...context, assertHumanAuthority: async () => undefined }, basis, viewer), false)
  assert.deepEqual(await receipt(), claimed)
  // Discard the first worker's in-memory context and dispatch the same job again.
  h.script('Continuing after the restart.')
  await h.executeRunJob(h.pipeline.deps, reply.payload, { attempt: 2, maxAttempts: 3 })
  assert.equal((await h.prisma.run.findUniqueOrThrow({ where: { id: reply.runId } })).status, 'completed')
  assert.deepEqual(await receipt(), claimed)
  assert.equal(h.requests.length, 1)
  await h.deliver(reply.runId)
})

for (const kind of ['plain', 'dev', 'search'] as const) {
  runDatabaseTest(`a running reply keeps the ${kind} checkpoint after a setup outage`, async t => {
    const h = await useHarness()
    const room = await h.seedRoom(t)
    const started = await pressedRun(h, room, { pause: true })
    await h.deliver(started.runId)
    await verifySetupRetry(h, room, started, kind)
  })
}

runDatabaseTest('T4: a reply in the conversation resumes a paused run from its checkpoint', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const started = await pressedRun(h, room, { pause: true })
  await h.deliver(started.runId)
  const checkpoint = await h.prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: started.runId } })

  const priorBudget = (await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } }))
    .goalBudgetState as unknown as GoalBudgetState
  const reply = await h.startRun(room, 'Carry on, please.')
  const queued = await h.prisma.run.findUniqueOrThrow({ where: { id: reply.runId } })
  h.script('Carrying on from receipt fifteen.')
  await h.executeRunJob(h.pipeline.deps, reply.payload, { attempt: 1, maxAttempts: 3 })

  assert.equal((await h.prisma.run.findUniqueOrThrow({ where: { id: reply.runId } })).status, 'completed')
  const source = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
  const resumed = await h.prisma.run.findUniqueOrThrow({ where: { id: reply.runId } })
  const proof = await h.prisma.independentRunAdmissionReceipt.findUniqueOrThrow({ where: { runId: reply.runId } })
  assert.ok(source.triggerDeliveryId && resumed.triggerDeliveryId)
  assert.notEqual(queued.triggerId, source.triggerId)
  assert.equal(resumed.triggerId, queued.triggerId)
  assert.equal(resumed.triggerDeliveryId, queued.triggerDeliveryId)
  assert.notEqual(resumed.triggerDeliveryId, source.triggerDeliveryId)
  assert.ok(proof.triggerDeliveryIds.includes(source.triggerDeliveryId))
  assert.ok(proof.triggerDeliveryIds.includes(resumed.triggerDeliveryId))
  assert.equal(proof.writePermit, null)
  assert.equal(await runHasCurrentStartOccurrence(h.prisma, reply.runId), true)
  await assertResumed(h, started.runId, reply.runId, priorBudget)
  assert.equal(
    (await h.prisma.runCheckpoint.findUniqueOrThrow({ where: { id: checkpoint.id } })).consumedByRunId,
    reply.runId,
  )
  await h.deliver(reply.runId)
})

runDatabaseTest('T4: Stop still keeps nothing, and wins over a pause pressed as well', async (t) => {
  const h = await useHarness()
  for (const flags of [{ cancel: true }, { cancel: true, pause: true }]) {
    const room = await h.seedRoom(t)
    const started = await pressedRun(h, room, flags)

    const run = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
    assert.equal(run.status, 'cancelled', JSON.stringify(flags))
    assert.equal(await h.prisma.runCheckpoint.count({ where: { runId: started.runId } }), 0, 'nothing to continue')
    assert.equal(await h.prisma.taskEvent.count({ where: { eventType: 'run.paused', taskId: started.taskId } }), 0)
    assert.equal(await h.prisma.taskEvent.count({ where: { eventType: 'run.cancelled', taskId: started.taskId } }), 1)
  }
})

registerReplySkillTests(useHarness, pressedRun)

runDatabaseTest('harness teardown', async () => {
  if (!harness) return
  await harness.close()
  harness = null
})
