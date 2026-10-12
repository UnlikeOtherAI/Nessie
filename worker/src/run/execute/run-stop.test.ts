import assert from 'node:assert/strict'
import test from 'node:test'

import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { LoopResult } from '../agentic-loop.js'
import type { RunInference } from './run-inference.js'
import {
  buildPauseStopNotice,
  prepareRunPause,
  prepareRunStop,
  prepareWindDownHandover,
  WIND_DOWN_INSTRUCTION,
} from './run-stop.js'
import { createConsumedSourceSink } from './disclosure-basis.js'
import type { ExecutionDependencies, RunContext } from './types.js'

const loopResult = (over: Partial<LoopResult> = {}): LoopResult => ({
  cacheReadTokens: 12_000,
  cancelled: false,
  effectiveTokensUsed: 31_000,
  exhaustedBudget: null,
  finalText: 'here is what I found; X remains',
  invocations: [],
  iterations: 5,
  messages: [{ content: 'go', role: 'user' }],
  toolCallsUsed: 3,
  toolMs: 10,
  totalCostCents: 4,
  totalTokensUsed: 40_000,
  wallclockMs: 1_000,
  woundDown: true,
  ...over,
})

const context = {
  agent: { id: 'agent-1' },
  boundAgentIds: [],
  // The checkpoint now carries the writing run's disclosure basis, so the
  // context needs the sink and the destination chain the basis is computed
  // against. An empty sink is the common case: an unrestricted run.
  channel: {
    id: 'channel-1',
    organizationId: 'org-1',
    projectId: 'project-1',
    teamId: 'team-1',
  },
  consumedSources: createConsumedSourceSink(),
  replyRootMessageId: 'root-1',
  run: { id: 'run-1', threadId: 'thread-1' },
  task: { id: 'task-1' },
} as unknown as RunContext

const inference = {
  runUtility: async () => ({
    invocations: [],
    outputText: '## State\nhalf done\n\n## Sources\n- https://example.com/a',
  }),
} as unknown as RunInference

const PAUSED_AT = new Date('2026-10-05T10:00:00.000Z')

const depsWith = (input: {
  upsert?: (arg: unknown) => Promise<{ id: string }>
  events?: unknown[]
}): ExecutionDependencies => {
  const taskEvent = {
    create: async (arg: unknown) => {
      input.events?.push(arg)
      return {}
    },
  }
  return {
    prisma: {
      $transaction: async (work: (tx: unknown) => Promise<unknown>) => work({
        channel: { findMany: async () => [] },
        runBasisScope: { createMany: async () => ({ count: 0 }) },
        runCheckpoint: { upsert: input.upsert ?? (async () => ({ id: 'checkpoint-1' })) },
        runCheckpointDisclosureSource: { createMany: async () => ({ count: 0 }) },
        taskEvent,
      }),
      // Who pressed Pause, read for the `run.paused` event.
      run: { findUnique: async () => ({ pauseRequestedAt: PAUSED_AT, pauseRequestedByUserId: 'user-7' }) },
      taskEvent,
    },
  } as unknown as ExecutionDependencies
}

test('a wound-down interactive run gets a quiet checkpoint and continuable metadata', async () => {
  const upserts: unknown[] = []
  const events: unknown[] = []
  const metadata = await prepareWindDownHandover(
    depsWith({
      events,
      upsert: async (arg) => {
        upserts.push(arg)
        return { id: 'checkpoint-9' }
      },
    }),
    { interactive: true } as unknown as RunExecuteJobPayload,
    context,
    {
      goal: 'research slack clones', inference, invocationSink: [], loopResult: loopResult(), priorGeneration: 0,
      reason: 'wound_down',
    },
  )
  assert.deepEqual(metadata, {
    checkpointId: 'checkpoint-9',
    continuable: true,
    runId: 'run-1',
    stopReason: 'wound_down',
  })
  const created = (upserts[0] as { create: { reason: string; generation: number } }).create
  assert.equal(created.reason, 'wound_down')
  assert.equal(created.generation, 1)
  assert.equal(events.length, 1)
})

test('a non-interactive wound-down run is checkpointed but not offered continue', async () => {
  const metadata = await prepareWindDownHandover(
    depsWith({}),
    {} as unknown as RunExecuteJobPayload,
    context,
    { goal: 'goal', inference, invocationSink: [], loopResult: loopResult(), priorGeneration: 2, reason: 'wound_down' },
  )
  assert.equal(metadata?.continuable, false)
  assert.equal(metadata?.stopReason, 'wound_down')
})

test('a failed checkpoint degrades to null — the run still completes normally', async () => {
  const metadata = await prepareWindDownHandover(
    depsWith({ upsert: async () => { throw new Error('db down') } }),
    { interactive: true } as unknown as RunExecuteJobPayload,
    context,
    { goal: 'goal', inference, invocationSink: [], loopResult: loopResult(), priorGeneration: 0, reason: 'wound_down' },
  )
  assert.equal(metadata, null)
})

test('a paused run keeps its place: a paused checkpoint, continuable whoever started it, and a notice', async () => {
  const upserts: Array<{ create: { reason: string } }> = []
  const events: Array<{ data: { eventType: string; payload: Record<string, unknown> } }> = []
  const pause = await prepareRunPause(
    depsWith({
      events: events as unknown[],
      upsert: async (arg) => {
        upserts.push(arg as { create: { reason: string } })
        return { id: 'checkpoint-4' }
      },
    }),
    // An automation's run: a person pressed Pause, so a person continues it.
    {} as unknown as RunExecuteJobPayload,
    context,
    {
      goal: 'reconcile the bank feed', hadPartialText: true, inference, invocationSink: [],
      loopResult: loopResult({ woundDown: false }), priorGeneration: 0,
    },
  )
  assert.deepEqual(pause.runStopMetadata, {
    checkpointId: 'checkpoint-4',
    continuable: true,
    runId: 'run-1',
    stopReason: 'paused',
    notice: { version: 1, key: 'paused', partial: true, continuable: true },
  })
  assert.equal(upserts[0]?.create.reason, 'paused')
  assert.deepEqual(pause.notice, { version: 1, key: 'paused', partial: true, continuable: true })
  const paused = events.find((event) => event.data.eventType === 'run.paused')
  assert.equal(paused?.data.payload.pausedByUserId, 'user-7')
  assert.equal(paused?.data.payload.pauseRequestedAt, PAUSED_AT.toISOString())
  assert.equal(paused?.data.payload.checkpointId, 'checkpoint-4')
})

test('a pause whose checkpoint could not be written says so and offers nothing to continue', async () => {
  const pause = await prepareRunPause(
    depsWith({ upsert: async () => { throw new Error('db down') } }),
    { interactive: true } as unknown as RunExecuteJobPayload,
    context,
    {
      goal: 'goal', hadPartialText: false, inference, invocationSink: [],
      loopResult: loopResult({ woundDown: false }), priorGeneration: 0,
    },
  )
  assert.deepEqual(pause.runStopMetadata, { continuable: false, runId: 'run-1', stopReason: 'paused',
    notice: { version: 1, key: 'paused', partial: false, continuable: false } })
  assert.deepEqual(pause.notice, buildPauseStopNotice(false, false))
})

test('the effort reminder keeps authorized work available and requires retrievable evidence', () => {
  assert.match(WIND_DOWN_INSTRUCTION, /This is advice, not a limit/)
  assert.match(WIND_DOWN_INSTRUCTION, /continue the authorized tools, reads and reasoning/)
  assert.match(WIND_DOWN_INSTRUCTION, /Do not substitute snippets or guesses/)
  assert.doesNotMatch(WIND_DOWN_INSTRUCTION, /Do not open new lines of work|what remains/)
})

test('technical root binding alone preserves ordinary continuation; an explicit Goal owns its wake', async () => {
  const previous = process.env['NESSIE_RUN_AUTO_CONTINUATIONS']
  process.env['NESSIE_RUN_AUTO_CONTINUATIONS'] = '2'
  try {
    const ordinary = { ...context, run: { ...context.run, goalBudgetRootRunId: context.run.id } } as RunContext
    const input = { goal: 'Continue research', hadPartialText: false, inference, invocationSink: [],
      loopResult: { ...loopResult(), exhaustedBudget: 'iterations' as const }, priorGeneration: 0 }
    const plan = await prepareRunStop(depsWith({}), { interactive: true } as RunExecuteJobPayload,
      ordinary, input)
    assert.equal(plan.continuation.kind, 'reply')
    const explicit = { ...ordinary, run: { ...ordinary.run, goalOwnerKind: 'outcome_job',
      goalOwnerId: 'goal-owner' } } as RunContext
    const goalPlan = await prepareRunStop(depsWith({}), { interactive: true } as RunExecuteJobPayload,
      explicit, input)
    assert.equal(goalPlan.continuation.kind, 'auto')
  } finally {
    if (previous === undefined) delete process.env['NESSIE_RUN_AUTO_CONTINUATIONS']
    else process.env['NESSIE_RUN_AUTO_CONTINUATIONS'] = previous
  }
})

test('shared root exhaustion saves a mechanical checkpoint but cannot auto-continue either owner', async () => {
  const events: Array<{ data: { eventType: string; payload: Record<string, unknown> } }> = []
  const upserts: Array<{ create: { reason: string; note: string } }> = []
  const noInference = {
    runUtility: async () => assert.fail('exhausted allowance cannot fund a note'),
  } as unknown as RunInference
  for (const goalBound of [false, true]) {
    const runContext = { ...context, run: { ...context.run,
      ...(goalBound ? { goalOwnerKind: 'outcome_job', goalOwnerId: 'goal-owner' } : {}) } } as RunContext
    const plan = await prepareRunStop(depsWith({ events: events as unknown[],
      upsert: async arg => { upserts.push(arg as { create: { reason: string; note: string } })
        return { id: 'checkpoint-root' } } }),
    { interactive: true } as RunExecuteJobPayload, runContext,
    { goal: 'Package the app', hadPartialText: false, inference: noInference, invocationSink: [],
      loopResult: { ...loopResult(), exhaustedBudget: 'root_allowance' }, priorGeneration: 0 })
    assert.equal(plan.continuation.kind, 'none')
    assert.equal(plan.runStopMetadata.continuable, false)
    assert.ok(plan.notice.key === 'budget' && plan.notice.reason === 'root_allowance'
      && plan.notice.continuation === 'none')
  }
  assert.equal(upserts.length, 2)
  assert(upserts.every(row => row.create.reason === 'root_allowance'))
  assert.equal(events.filter(event => event.data.eventType === 'run.budget_exhausted').length, 2)
})
