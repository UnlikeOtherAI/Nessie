import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import type { PrismaClient } from '@prisma/client'

import { ToolCircuitBreaker } from './circuit-breaker.js'
import { RunInterruption, watchRunControl } from './execute/run-control.js'
import { executeToolBatch } from './tool-batch.js'
import { INTERRUPTED_CALL_OUTPUT } from './tool-call-guard.js'
import { noteWorkActivity, WorkIdleError } from './work-idle.js'

// Stop and Pause reach the call in flight (tech-and-run-budgets.md → active-run
// lifecycle controls). The run-control watch is the real one, over a run row
// whose flags the test sets where the person presses the button; the clock is
// mocked, so "within a second" and "thirty minutes" are exact.

const MINUTE = 60_000
const IDLE_LIMIT_MS = 30 * MINUTE

const settle = async (turns = 20): Promise<void> => {
  for (let turn = 0; turn < turns; turn += 1) await new Promise((resolve) => setImmediate(resolve))
}

const pressable = (t: TestContext) => {
  const flags = { cancelRequestedAt: null as Date | null, pauseRequestedAt: null as Date | null }
  const prisma = { run: { findUnique: async () => ({ ...flags }) } } as unknown as PrismaClient
  const watch = watchRunControl(prisma, 'run-1')
  t.after(watch.dispose)
  return { flags, watch }
}

const ended: Array<{ output: string; success: boolean }> = []
const callbacks = {
  onToolCallStart: async () => undefined,
  onToolCallEnd: async (
    _name: string, _args: Record<string, unknown>, output: string, _ms: number, success: boolean,
  ) => {
    ended.push({ output, success })
  },
}

/** A connected-app call that never answers unless somebody aborts it. */
const neverAnswers = (observed: { signal?: AbortSignal }) =>
  (_name: string, _args: Record<string, unknown>, _id: string, signal?: AbortSignal): Promise<never> => {
    observed.signal = signal
    return new Promise<never>(() => undefined)
  }

for (const kind of ['stop', 'pause'] as const) {
  test(`a call that never answers ends within a second of ${kind === 'stop' ? 'Stop' : 'Pause'}, and says so`,
    async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
      ended.length = 0
      const run = pressable(t)
      const observed: { signal?: AbortSignal } = {}
      const circuitBreaker = new ToolCircuitBreaker()
      const outcome = { done: false }
      const batch = executeToolBatch({
        callbacks, circuitBreaker, executeTool: neverAnswers(observed), idleLimitMs: IDLE_LIMIT_MS,
        runSignal: run.watch.signal, signatureCounts: new Map(),
        toolCalls: [{ arguments: { query: 'acme' }, toolCallId: 'tc-1', toolName: 'mcp_crm_search' }],
      })
      void batch.finally(() => { outcome.done = true })
      await settle()
      t.mock.timers.tick(10 * MINUTE)
      await settle()
      assert.equal(outcome.done, false, 'the call was cut short while nobody asked')

      if (kind === 'stop') run.flags.cancelRequestedAt = new Date()
      else run.flags.pauseRequestedAt = new Date()
      t.mock.timers.tick(1_000)
      await settle()
      assert.equal(outcome.done, true, `${kind} waited for a call that never answers`)
      const result = await batch
      assert.equal(result.results[0]?.output, INTERRUPTED_CALL_OUTPUT[kind])
      assert.equal(result.results[0]?.success, false)
      assert.deepEqual(ended, [{ output: INTERRUPTED_CALL_OUTPUT[kind], success: false }])
      assert.deepEqual(circuitBreaker.snapshot(), {}, 'an interruption is not a failure the breaker counts')
      assert.equal(observed.signal?.aborted, true, 'the far side is told: the call\'s own signal is aborted')
      assert.ok(observed.signal?.reason instanceof RunInterruption)
    })
}

test('a run already stopped never sends the call at all', async () => {
  const control = new AbortController()
  control.abort(new RunInterruption('pause'))
  let sent = false
  const result = await executeToolBatch({
    callbacks: { onToolCallStart: async () => undefined, onToolCallEnd: async () => undefined },
    circuitBreaker: new ToolCircuitBreaker(),
    executeTool: async () => {
      sent = true
      return { inputSummary: '', output: 'ran', success: true }
    },
    runSignal: control.signal, signatureCounts: new Map(),
    toolCalls: [{ arguments: {}, toolCallId: 'tc-1', toolName: 'mcp_crm_search' }],
  })
  assert.equal(sent, false)
  assert.equal(result.results[0]?.output, INTERRUPTED_CALL_OUTPUT.pause)
})

test('a tool that shows a sign of life every 29 minutes for two hours is never cut off', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
  const run = pressable(t)
  const batch = executeToolBatch({
    callbacks: { onToolCallStart: async () => undefined, onToolCallEnd: async () => undefined },
    circuitBreaker: new ToolCircuitBreaker(),
    executeTool: async () => {
      for (let beat = 0; beat < 5; beat += 1) {
        await new Promise((resolve) => setTimeout(resolve, 29 * MINUTE))
        // What a watching tool's own progress line does (`agent-loop.ts`).
        noteWorkActivity()
      }
      return { inputSummary: '', output: 'two hours of work', success: true }
    },
    idleLimitMs: IDLE_LIMIT_MS, runSignal: run.watch.signal, signatureCounts: new Map(),
    toolCalls: [{ arguments: {}, toolCallId: 'tc-1', toolName: 'coding_session_wait' }],
  })
  await settle()
  for (let minute = 0; minute < 150; minute += 1) {
    t.mock.timers.tick(MINUTE)
    await settle(3)
  }
  const result = await batch
  assert.equal(result.results[0]?.output, 'two hours of work')
  assert.equal(result.results[0]?.success, true)
})

test('a call silent for the whole idle limit is cut off and ends the run with the tool named', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
  const run = pressable(t)
  const observed: { signal?: AbortSignal } = {}
  const circuitBreaker = new ToolCircuitBreaker()
  const batch = executeToolBatch({
    callbacks: { onToolCallStart: async () => undefined, onToolCallEnd: async () => undefined },
    circuitBreaker, executeTool: neverAnswers(observed), idleLimitMs: IDLE_LIMIT_MS,
    runSignal: run.watch.signal, signatureCounts: new Map(),
    toolCalls: [{ arguments: {}, toolCallId: 'tc-1', toolName: 'mcp_crm_search' }],
  }).catch((error: unknown) => error)
  await settle()
  t.mock.timers.tick(IDLE_LIMIT_MS - 1)
  await settle()
  assert.equal(observed.signal?.aborted, false, 'cut off before the limit')
  t.mock.timers.tick(1)
  await settle()
  const error = await batch
  assert.ok(error instanceof WorkIdleError)
  assert.equal(error.subject, 'mcp_crm_search')
  assert.equal(error.minutes, 30)
  assert.equal(observed.signal?.aborted, true)
})

test('a tool\'s own deadline wins over the idle limit, longer or shorter', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
  const observed: { signal?: AbortSignal } = {}
  const batch = executeToolBatch({
    callbacks: { onToolCallStart: async () => undefined, onToolCallEnd: async () => undefined },
    circuitBreaker: new ToolCircuitBreaker(), executeTool: neverAnswers(observed), idleLimitMs: IDLE_LIMIT_MS,
    signatureCounts: new Map(), toolTimeoutMsFor: () => 45 * MINUTE,
    toolCalls: [{ arguments: {}, toolCallId: 'tc-1', toolName: 'executor_command_run' }],
  })
  await settle()
  t.mock.timers.tick(31 * MINUTE)
  await settle()
  assert.equal(observed.signal?.aborted, false, 'the idle limit overrode the tool\'s own deadline')
  t.mock.timers.tick(14 * MINUTE)
  await settle()
  const result = await batch
  assert.match(result.results[0]?.output ?? '', /timed out after 2700000ms/)
})
