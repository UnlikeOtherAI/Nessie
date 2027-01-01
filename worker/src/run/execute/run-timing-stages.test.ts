import assert from 'node:assert/strict'
import test from 'node:test'

import type { InvocationRecord, ProviderMessage } from '@nessie/runtime'
import { coverProviderInputComponent } from './provenanced-provider-input.js'
import {
  buildRunStageAttempts,
  buildRunStageTiming,
  estimatePromptTokensByAdapter,
  measurePromptSections,
  stagePurposeOf,
} from './run-timing-stages.js'

const origin = new Date('2026-10-11T19:49:00.000Z')
const at = (ms: number) => new Date(origin.getTime() + ms)
const call = (invocationId: string, latencyMs: number, metadata?: Record<string, unknown>): InvocationRecord =>
  ({ invocationId, latencyMs, ...(metadata ? { metadata } : {}) }) as unknown as InvocationRecord

test('a call’s purpose is the label the ledger row already carries', () => {
  assert.equal(stagePurposeOf(call('a', 0)), 'main')
  assert.equal(stagePurposeOf(call('b', 0, { utilityPurpose: 'utility' })), 'utility')
  assert.equal(stagePurposeOf(call('c', 0, { utilityPurpose: 'follow_up_review' })), 'follow_up_review')
  assert.equal(stagePurposeOf(call('d', 0, { utilityPurpose: 'reviewer' })), 'reviewer')
  assert.equal(stagePurposeOf(call('e', 0, { utilityPurpose: 'agent_store_prepare' })), 'utility')
  assert.equal(stagePurposeOf(call('f', 0, { taskWorker: true, utilityPurpose: 'utility' })), 'worker')
})

test('prompt tokens are estimated per source adapter, tools on their own line', () => {
  const tokens = estimatePromptTokensByAdapter([
    coverProviderInputComponent({ role: 'system', content: 'x'.repeat(400) }, 'prompt_system'),
    coverProviderInputComponent({ role: 'user', content: 'Ahoj, jak se máš?' }, 'direct_prompt'),
    coverProviderInputComponent({ role: 'user', content: 'y'.repeat(40) }, 'conversation'),
    coverProviderInputComponent({ role: 'assistant', content: 'z'.repeat(40) }, 'conversation'),
    { role: 'user', content: 'never covered' },
  ], [{ toolName: 'tool_catalog', description: 'd'.repeat(100), inputSchema: {} } as never])
  // The run's own estimator: ceil(chars / 4) plus four per message.
  assert.deepEqual(tokens, {
    prompt_system: 104,
    direct_prompt: 9,
    conversation: 28,
    unclassified: 8,
    tool_schemas: Math.ceil('tool_catalog: '.concat('d'.repeat(100), ' {}').length / 4),
  })
})

test('measured sections count under their own labels, also after the working view relabels the prompt', () => {
  const todoFacts = `To-do facts:\n${'t'.repeat(396)}`
  const memory = 'Relevant long-term memories:\n1. a thought\n\nLearned memories:\n- a lesson [memory r]'
  const note = 'Working notes from an earlier incomplete run'
  const built = [
    coverProviderInputComponent({ role: 'system', content: 'You are Aria.' }, 'prompt_system'),
    coverProviderInputComponent({ role: 'user', content: todoFacts }, 'generated_utility'),
    coverProviderInputComponent({ role: 'user', content: 'Ahoj' }, 'conversation'),
    coverProviderInputComponent({ role: 'system', content: memory }, 'memory'),
    coverProviderInputComponent({ role: 'system', content: note }, 'admitted_checkpoint'),
  ]
  const ledger = measurePromptSections(built, {
    memory: { memory_learned: 9, memory_thoughts: 12 }, todoFacts,
  })
  const direct = estimatePromptTokensByAdapter(built, [], ledger)
  // ceil(chars / 4) + 4 per message; what a section does not cover stays with its component.
  assert.deepEqual(direct, {
    admitted_checkpoint: 15, conversation: 5, memory: 4, memory_learned: 9, memory_thoughts: 12,
    prompt_system: 8, todo_facts: 107,
  })
  // The working view re-admits the same bytes as `managed_view`, the memory block as a user turn.
  const managed = built.map((message, index) => coverProviderInputComponent(
    { ...message, ...(message.role === 'system' && index > 0 ? { role: 'user' as const } : {}) } as ProviderMessage,
    'managed_view'))
  assert.deepEqual(estimatePromptTokensByAdapter(managed, [], ledger), {
    admitted_checkpoint: 15, managed_view: 8 + 5 + 4, memory_learned: 9, memory_thoughts: 12, todo_facts: 107,
  })
})

test('a main call carries the memory budget its run was given', () => {
  const [attempt] = buildRunStageAttempts({ origin, runLane: 'cloud', localAttempts: [],
    calls: [{ invocation: call('main', 100, {
      memoryBudgetTokens: 480, promptTokensByAdapter: { memory_thoughts: 70 },
    }), recordedAt: at(500) }] })
  assert.equal(attempt?.memoryBudgetTokens, 480)
  assert.deepEqual(attempt?.promptTokensByAdapter, { memory_thoughts: 70 })
})

test('a local call is timed from its attempt row; a cloud call from its own latency', () => {
  const attempts = buildRunStageAttempts({
    origin,
    runLane: 'local',
    calls: [
      { invocation: call('main', 0, { promptTokensByAdapter: { conversation: 9000, prompt_system: 3216 },
        generationMs: 17_700 }), recordedAt: at(32_100) },
      { invocation: call('review', 0, { utilityPurpose: 'follow_up_review' }), recordedAt: at(40_800) },
    ],
    localAttempts: [
      { invocationId: 'review', createdAt: at(33_500), leasedAt: at(34_100), acceptedAt: at(34_400),
        firstFrameAt: at(39_600), terminalAt: at(40_700) },
      { invocationId: 'main', createdAt: at(14_000), acceptedAt: at(14_300), firstFrameAt: at(31_800),
        terminalAt: at(32_000) },
      // Expired before it returned anything: listed, with no purpose to claim.
      { invocationId: 'expired', createdAt: at(4000), acceptedAt: null, terminalAt: at(9000) },
      // Still in flight on the row: nothing to time.
      { invocationId: 'open', createdAt: at(41_000), acceptedAt: null, terminalAt: null },
    ],
  })
  assert.deepEqual(attempts, [
    { lane: 'local', dispatchedMs: 4000, resultMs: 9000 },
    { purpose: 'main', promptTokensByAdapter: { conversation: 9000, prompt_system: 3216 }, lane: 'local',
      dispatchedMs: 14_000, acceptedMs: 14_300, firstFrameMs: 31_800, resultMs: 32_000, generationMs: 17_700 },
    { purpose: 'follow_up_review', lane: 'local', dispatchedMs: 33_500, leasedMs: 34_100, acceptedMs: 34_400,
      firstFrameMs: 39_600, resultMs: 40_700 },
  ])

  const cloud = buildRunStageAttempts({
    origin,
    runLane: 'subscription',
    calls: [
      { invocation: call('carried', 900), recordedAt: null },
      { invocation: call('worker', 2500, { taskWorker: true }), recordedAt: at(9000) },
      { invocation: call('main', 1200), recordedAt: at(6000) },
    ],
    localAttempts: [],
  })
  assert.deepEqual(cloud, [
    { purpose: 'main', lane: 'subscription', dispatchedMs: 4800, resultMs: 6000 },
    { purpose: 'worker', lane: 'subscription', dispatchedMs: 6500, resultMs: 9000 },
  ], 'a carried-over call has no instant here and is left out; the rest sort by dispatch')
})

test('only a result in the resumed attempt can start its delivery timer', () => {
  const recovered = (resultMs: number) => buildRunStageTiming({
    triggerMessageAt: origin,
    run: { createdAt: at(10), decideClaimedAt: null, decidedAt: null },
    claimedAt: at(40), resumedAt: at(6000), setupDoneAt: at(6100), finishedAt: at(6500),
    attempts: [{ lane: 'local', dispatchedMs: 100, resultMs }],
  })
  assert.equal(recovered(500).deliveryUnmeasured, true)
  assert.equal(recovered(6200).deliveryUnmeasured, undefined)
  assert.equal(recovered(6200).setupDoneMs, undefined)
})

test('the stage record measures every boundary from the trigger message', () => {
  const stages = buildRunStageTiming({
    triggerMessageAt: origin,
    run: { createdAt: at(2600), decideClaimedAt: at(1000), decidedAt: at(2550) },
    claimedAt: at(3800),
    setupDoneAt: at(9900),
    finishedAt: at(41_300),
    attempts: [],
  })
  assert.deepEqual(stages, {
    version: 1, triggerMessageAt: origin.toISOString(), decideClaimedMs: 1000, decidedMs: 2550,
    runCreatedMs: 2600, runClaimedMs: 3800, setupDoneMs: 9900, attempts: [], deliveredMs: 41_300,
  })
  const direct = buildRunStageTiming({
    triggerMessageAt: origin,
    run: { createdAt: at(10), decideClaimedAt: null, decidedAt: null },
    claimedAt: at(40),
    setupDoneAt: null,
    finishedAt: at(90),
    attempts: [],
  })
  assert.deepEqual(Object.keys(direct).sort(),
    ['attempts', 'deliveredMs', 'runClaimedMs', 'runCreatedMs', 'triggerMessageAt', 'version'])
})
