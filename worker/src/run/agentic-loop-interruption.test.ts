import assert from 'node:assert/strict'
import test from 'node:test'

import type { InferenceResult, ProviderMessage } from '@nessie/runtime'
import { runAgenticLoop, type BudgetLimits } from './agentic-loop.js'
import { RunInterruption } from './execute/run-control.js'
import { InferenceAbortedError } from './inference-abort.js'
import type { LoopResumeState } from './loop-resume.js'
import { INTERRUPTED_CALL_OUTPUT } from './tool-call-guard.js'

// The loop's side of Stop and Pause reaching the work in flight: whatever the
// interrupted call threw, the boundary flags decide the exit, and a paused
// batch leaves the call marked not completed for the Continue to re-decide.

const budget: BudgetLimits = { toolIdleLimitMs: 30 * 60_000 }
const settle = async (turns = 20): Promise<void> => {
  for (let turn = 0; turn < turns; turn += 1) await new Promise((resolve) => setImmediate(resolve))
}
type Recorded = Pick<LoopResumeState, 'toolResults' | 'toolFailureCounts'>
const callbacks = (checkpoints: Recorded[] = []) => ({
  onIterationStart: async () => undefined,
  onToolCallStart: async () => undefined,
  onToolCallEnd: async () => undefined,
  onTextDelta: async () => undefined,
  onBudgetExhausted: async () => undefined,
  onCheckpoint: async (state: LoopResumeState) => {
    checkpoints.push({ toolResults: { ...state.toolResults }, toolFailureCounts: { ...state.toolFailureCounts } })
  },
})
const initialMessages: ProviderMessage[] = [{ content: 'Look Acme up in the CRM.', role: 'user' }]
const lookup: InferenceResult = {
  invocations: [], model: 'fixture', provider: 'openai', requestId: 'r-1', outputText: '',
  toolCalls: [{ arguments: { query: 'Acme' }, toolCallId: 'tc-crm', toolName: 'mcp_crm_search' }],
}

test('Pause mid-call: the batch closes with the call not completed, and a late result is never recorded', async () => {
  const control = new AbortController()
  const flags = { cancel: false, pause: false }
  const checkpoints: Recorded[] = []
  let answerLate: (() => void) | undefined
  let inferences = 0
  const loop = runAgenticLoop({
    budget, callbacks: callbacks(checkpoints), initialMessages, tools: [],
    checkCancelled: async () => flags.cancel,
    checkPaused: async () => flags.pause,
    runSignal: control.signal,
    runInference: async () => {
      inferences += 1
      return lookup
    },
    // The connected app answers only after the person has given up on it.
    executeTool: (_name, _args, _id, signal) => new Promise((resolve) => {
      signal?.addEventListener('abort', () => {
        answerLate = () => resolve({ inputSummary: 'Acme', output: 'Acme Ltd, 12 contacts', success: true })
      }, { once: true })
    }),
  })
  await settle()
  flags.pause = true
  control.abort(new RunInterruption('pause'))
  const result = await loop
  answerLate?.()
  await settle()

  assert.equal(result.paused, true)
  assert.equal(result.cancelled, false)
  assert.equal(inferences, 1, 'nothing was asked of the model after the pause')
  const answered = result.messages.find((message) => message.role === 'tool')
  assert.equal(answered?.content, INTERRUPTED_CALL_OUTPUT.pause,
    'the call reads as not completed, so the Continue re-decides it')
  assert.ok(checkpoints.length > 0)
  for (const state of checkpoints) {
    assert.equal(state.toolResults['tc-crm'], undefined, 'a result the model never saw was recorded as done')
    assert.deepEqual(state.toolFailureCounts, {}, 'the interruption counted toward the breaker')
  }
})

for (const kind of ['stop', 'pause'] as const) {
  test(`${kind === 'stop' ? 'Stop' : 'Pause'} during a model call ends the run there, never as a failure`, async () => {
    const control = new AbortController()
    const flags = { cancel: false, pause: false }
    const loop = runAgenticLoop({
      budget, callbacks: callbacks(), initialMessages, tools: [],
      checkCancelled: async () => flags.cancel,
      checkPaused: async () => flags.pause,
      runSignal: control.signal,
      // A slow model: it answers only if nobody stops it first.
      runInference: () => new Promise<InferenceResult>((_resolve, reject) => {
        control.signal.addEventListener('abort', () => reject(new InferenceAbortedError(control.signal.reason)),
          { once: true })
      }),
      executeTool: async () => assert.fail('no call was asked for'),
    })
    await settle()
    if (kind === 'stop') flags.cancel = true
    else flags.pause = true
    control.abort(new RunInterruption(kind))
    const result = await loop
    assert.equal(result.cancelled, kind === 'stop')
    assert.equal(result.paused === true, kind === 'pause')
  })
}

test('a failure while the run works on is still a failure', async () => {
  const control = new AbortController()
  const failure = new Error('provider exploded')
  await assert.rejects(runAgenticLoop({
    budget, callbacks: callbacks(), initialMessages, tools: [],
    checkCancelled: async () => false,
    checkPaused: async () => false,
    runSignal: control.signal,
    runInference: async () => { throw failure },
    executeTool: async () => assert.fail('no call was asked for'),
  }), (error) => error === failure)
})

for (const kind of ['stop', 'pause'] as const) {
  test(`a cancelled machine receipt before the ${kind} watch tick is not recorded as a completed call or failure`, async () => {
    const control = new AbortController()
    const checkpoints: Recorded[] = []
    let interrupted = false
    const result = await runAgenticLoop({
      budget, callbacks: callbacks(checkpoints), initialMessages, tools: [], runSignal: control.signal,
      checkCancelled: async () => interrupted && kind === 'stop',
      checkPaused: async () => interrupted && kind === 'pause',
      runInference: async () => lookup,
      executeTool: async () => { interrupted = true; throw new RunInterruption(kind) },
    })
    assert.equal(control.signal.aborted, false, 'the cancellation receipt beat the watch')
    assert.equal(result.cancelled, kind === 'stop')
    assert.equal(result.paused === true, kind === 'pause')
    assert(checkpoints.length > 0)
    for (const state of checkpoints) {
      assert.equal(state.toolResults['tc-crm'], undefined)
      assert.deepEqual(state.toolFailureCounts, {})
    }
  })
}
