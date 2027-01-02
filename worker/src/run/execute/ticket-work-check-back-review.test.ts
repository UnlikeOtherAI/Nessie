import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { TICKET_WORK_PURPOSE, type RunExecuteJobPayload } from '@nessie/schemas'

import { createRunLoopLifecycle } from './run-loop-lifecycle.js'
import { PlanEditSchema } from './run-work-state.js'
import type { ExecutionDependencies, RunContext } from './types.js'

const buildLifecycle = (purpose: string | undefined, supervised = false) => {
  let reviewCalls = 0
  const prisma = {
    agentTicketWork: { findFirst: async () => null },
    agent: { update: async () => ({}) },
    run: { findUnique: async () => null },
    toolCall: { create: async () => ({ id: randomUUID() }) },
  } as unknown as ExecutionDependencies['prisma']
  const deps = {
    prisma,
    realtimeTransport: { publishSse: async () => {}, publishWs: async () => {} },
  } as unknown as ExecutionDependencies
  const payload = {
    actorContext: {
      actionContext: { ...(purpose ? { purpose } : {}), requestId: randomUUID() },
      actor: { actorId: randomUUID(), actorType: 'agent' },
      tenant: { organizationId: randomUUID(), teamId: randomUUID() },
    },
  } as unknown as RunExecuteJobPayload
  const context = {
    agent: { id: randomUUID(), agentKind: 'shared', name: 'CTO', parentAgentId: null },
    boundAgentIds: [],
    channel: {
      id: randomUUID(),
      organizationId: randomUUID(),
      projectId: null,
      teamId: randomUUID(),
      visibility: 'private',
    },
    consumedSources: {
      list: () => [],
      organizationWideReads: () => [],
      privateConversationSources: () => [],
      hostOutputScopes: () => [],
      retainsOwnerScope: () => false,
    },
    run: { id: randomUUID(), goalBudgetRootRunId: null, threadId: randomUUID(), delegationAwaitingResults: false },
    ...(supervised ? {
      supervision: {
        reviewInput: async () => ({ ageBand: 'teen', alreadyRaised: [], guidance: [], uncheckedEarlier: false }),
        note: async () => {},
      },
    } : {}),
  } as unknown as RunContext
  const inference = {
    lane: 'cloud' as const,
    decide: null,
    runUtility: async () => {
      reviewCalls += 1
      const outputText = supervised
        ? '{"needsFollowUp":false,"reason":"ok","supervision":{"outcome":"nothing"}}'
        : '{"needsFollowUp":false,"reason":"ok"}'
      return { invocations: [], outputText, toolCalls: [], finishReason: 'stop' }
    },
  }
  const thinkingRecorder = {
    appendStatus: async () => {},
    appendToolLine: async () => {},
    linkToolCall: async () => {},
  }
  const lifecycle = createRunLoopLifecycle(deps, payload, context, {
    conversation: { reader: { timeZone: 'UTC' } as never, watermark: null },
    crashCheckpoint: { write: async () => true } as never,
    describeTool: (name) => name,
    inference: inference as never,
    invocationSink: [],
    normalizeToolName: (name) => name,
    steeringRequesterUserId: null,
    thinkingRecorder: thinkingRecorder as never,
  })
  return { lifecycle, getReviewCalls: () => reviewCalls }
}

test('a ticket.work run skips follow-up review after cleanly scheduling check_back_in', async () => {
  const { lifecycle, getReviewCalls } = buildLifecycle(TICKET_WORK_PURPOSE)
  await lifecycle.callbacks.onToolCallEnd(
    'check_back_in', { minutes: 30, note: 'waiting' }, 'Reminder set', 10, true, 'minutes=30', new Date(),
    undefined, undefined, 'call-1',
  )
  const decision = await lifecycle.reviewCompletion!([], 'Scheduled check-back in 30 minutes.', {})
  assert.equal(decision.needsFollowUp, false)
  assert.equal(getReviewCalls(), 0, 'follow_up_review utility should not run after clean check_back_in')

  // A subsequent failed tool call re-enables completion review.
  await lifecycle.callbacks.onToolCallEnd(
    'dev_thread_send', {}, 'failed', 10, false, 'send', new Date(),
    undefined, undefined, 'call-2',
  )
  await lifecycle.reviewCompletion!([], 'Tried sending.', {})
  assert.equal(getReviewCalls(), 1)
})

test('a ticket.work run skips follow-up review on clean quiet mark or T3 handoff, but not after failures', async () => {
  const quiet = buildLifecycle(TICKET_WORK_PURPOSE)
  const quietDecision = await quiet.lifecycle.reviewCompletion!([], '✅', {})
  assert.equal(quietDecision.needsFollowUp, false)
  assert.equal(quiet.getReviewCalls(), 0, 'follow_up_review should skip clean ✅ ticket-work exit')

  const handoff = buildLifecycle(TICKET_WORK_PURPOSE)
  await handoff.lifecycle.callbacks.onToolCallEnd(
    'dev_thread_send', { sessionId: 's1', message: 'continue' }, 'Sent', 10, true, 'send', new Date(),
    undefined, undefined, 'call-1',
  )
  const handoffDecision = await handoff.lifecycle.reviewCompletion!([], 'Sent next step.', {})
  assert.equal(handoffDecision.needsFollowUp, false)
  assert.equal(handoff.getReviewCalls(), 0, 'follow_up_review should skip after clean dev_thread_send')

  await handoff.lifecycle.callbacks.onToolCallEnd(
    'dev_thread_publish', {}, 'failed', 10, false, 'publish', new Date(),
    undefined, undefined, 'call-2',
  )
  await handoff.lifecycle.reviewCompletion!([], '✅', {})
  assert.equal(handoff.getReviewCalls(), 1, 'non-correctable tool failure must re-enable follow_up_review even on ✅')
})

test('non-ticket runs and supervised runs still run completion review after check_back_in', async () => {
  for (const [purpose, supervised] of [[undefined, false], [TICKET_WORK_PURPOSE, true]] as const) {
    const { lifecycle, getReviewCalls } = buildLifecycle(purpose, supervised)
    await lifecycle.callbacks.onToolCallEnd(
      'check_back_in', { minutes: 30, note: 'waiting' }, 'Reminder set', 10, true, 'minutes=30', new Date(),
      undefined, undefined, 'call-1',
    )
    await lifecycle.reviewCompletion!([], 'Done.', {})
    assert.equal(getReviewCalls(), 1)
  }
})

test('PlanEditSchema accepts descriptive step ids up to 64 chars without failing validation', () => {
  const parsed = PlanEditSchema.safeParse({
    items: [{ id: 'verify-pr-checks-and-merge-erp-12', text: 'Verify PR', status: 'open' }],
  })
  assert.equal(parsed.success, true)
})
