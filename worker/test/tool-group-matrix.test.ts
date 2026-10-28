import assert from 'node:assert/strict'
import test from 'node:test'
import type { InferenceResult, InvocationRecord } from '@nessie/runtime'
import { evaluateToolGroupTrial, getToolGroupEvaluationManifest, runToolGroupEvaluationBatch,
  selectToolGroupTrials, TOOL_GROUP_MODEL_PRESETS, validateToolGroupTrialSelector,
  type ToolGroupInferenceEvent, type ToolGroupMatrixClaim, type ToolGroupMatrixJournal,
  type ToolGroupTrialResult, type ToolGroupTrialSelector } from '../src/tool-groups.js'

const selector = () => selectToolGroupTrials({ modelPreset: 'qwen3.8-27b', caseId: 'builtin-todos' })[0]!
const executionId = '00000000-0000-4000-8000-000000000001'
const answer = (selected: ToolGroupTrialSelector): InferenceResult => ({
  requestId: 'fixture', provider: 'openai-compatible',
  model: TOOL_GROUP_MODEL_PRESETS[selected.modelPreset].modelName, invocations: [], outputText: '', toolCalls: [],
})
const result = (selected: ToolGroupTrialSelector) => evaluateToolGroupTrial({ selector: selected, executionId,
  infer: async () => answer(selected), recordEvent: async () => {} })

class Journal implements ToolGroupMatrixJournal {
  entries = new Map<string, ToolGroupMatrixClaim>()
  unknownReasons: string[] = []
  async claim(selected: ToolGroupTrialSelector): Promise<ToolGroupMatrixClaim> {
    const prior = this.entries.get(selected.trialId)
    if (prior) return prior
    this.entries.set(selected.trialId, { status: 'unknown' })
    return { status: 'claimed', claimId: selected.trialId }
  }
  async complete(input: { claimId: string; result: ToolGroupTrialResult }) {
    assert.equal(input.claimId, input.result.selector.trialId)
    this.entries.set(input.claimId, { status: 'completed', result: input.result })
  }
  async markUnknown(input: { claimId: string; trialId: string; reason: string }) {
    this.unknownReasons.push(input.reason)
    this.entries.set(input.trialId, { status: 'unknown' })
  }
}

test('the immutable bank produces 936 stable exact-model trial identities without shared mutable results', () => {
  const first = getToolGroupEvaluationManifest()
  const second = getToolGroupEvaluationManifest()
  assert.deepEqual(first, second)
  assert.equal(first.cases.length, 26)
  assert.equal(first.trials.length, 936)
  assert.equal(new Set(first.trials.map(row => row.trialId)).size, 936)
  assert.deepEqual(Object.keys(first.models), ['deepseek-flash', 'qwen3.8-27b', 'anthropic/claude-haiku-5.5'])
  for (const preset of Object.keys(first.models)) {
    assert.equal(first.trials.filter(row => row.modelPreset === preset).length, 312)
  }
  first.trials[0]!.trialId = 'changed'
  assert.notEqual(getToolGroupEvaluationManifest().trials[0]!.trialId, 'changed')
  assert.equal(first.mode, 'PLAN_ONLY')
  assert.equal(first.realHandlerExecution, 'NOT_RUN')
})

test('partitions are disjoint and complete while preserving each stable identity', () => {
  const expected = selectToolGroupTrials()
  const partitions = Array.from({ length: 20 }, (_, index) =>
    selectToolGroupTrials({ partition: { index, count: 20 } }))
  const ids = partitions.flat().map(row => row.trialId)
  assert.equal(ids.length, 936)
  assert.equal(new Set(ids).size, 936)
  assert.deepEqual([...ids].sort(), expected.map(row => row.trialId).sort())
  assert.throws(() => selectToolGroupTrials({ partition: { index: 20, count: 20 } }), /partition/)
})

test('altered bank, selectors, extra content and trial identity fail before inference', async () => {
  const selected = selector()
  for (const invalid of [{ ...selected, bankHash: 'stale' }, { ...selected, trialId: 'other' },
    { ...selected, repeat: 3 }, { ...selected, prompt: 'arbitrary content' },
    { ...selected, modelPreset: 'another-model' }]) {
    assert.throws(() => validateToolGroupTrialSelector(invalid as ToolGroupTrialSelector))
  }
  await assert.rejects(runToolGroupEvaluationBatch({ selectors: [selected, selected] }), /duplicate/)
})

test('default batch plans one trial and does not touch even supplied adapters or journals', async () => {
  const fail = async (): Promise<never> => { throw new Error('must not be called') }
  const planned = await runToolGroupEvaluationBatch({ adapter: { execute: fail },
    journal: { claim: fail, complete: fail, markUnknown: fail } })
  assert.equal(planned.mode, 'PLAN_ONLY')
  assert.equal(planned.planned.length, 1)
  assert.equal(planned.remaining, 935)
  assert.equal(planned.uncompletedPlanned, 1)
  assert.deepEqual(planned.completed, [])
  await assert.rejects(runToolGroupEvaluationBatch({ execute: true }), /authorized adapter/)
})

test('inference waits for its start receipt and uses a stable request identity', async () => {
  const selected = selector()
  const events: ToolGroupInferenceEvent[] = []
  const ids: string[] = []
  for (let repeat = 0; repeat < 2; repeat += 1) {
    const evaluated = await evaluateToolGroupTrial({ selector: selected, executionId,
      recordEvent: async event => { events.push(event) },
      infer: async request => {
        const start = events.at(-1)
        assert.equal(start?.type, 'inference_started')
        assert.equal(start?.requestId, request.requestId)
        ids.push(request.requestId!)
        return answer(selected)
      } })
    assert.equal(evaluated.configuredService, 'alibaba')
    assert.equal(evaluated.taskExecution, 'NOT_RUN')
  }
  assert.equal(ids[0], ids[1])
  assert.equal(events.filter(event => event.type === 'inference_finished').length, 2)
})

test('a failed event journal prevents inference and never becomes a provider failure result', async () => {
  let calls = 0
  await assert.rejects(evaluateToolGroupTrial({ selector: selector(), executionId,
    recordEvent: async () => { throw new Error('journal unavailable') },
    infer: async () => { calls += 1; return answer(selector()) } }), /journal unavailable/)
  assert.equal(calls, 0)
})

test('provider failures retain sanitized failed invocation receipts and stop the batch without retry', async () => {
  const selected = selector()
  const events: ToolGroupInferenceEvent[] = []
  const invocation: InvocationRecord = { invocationId: 'failed-invocation', requestId: 'failed-request',
    provider: 'openai-compatible', model: 'qwen3.8-27b', operationType: 'chat', usage: {}, latencyMs: 1,
    metadata: { credential: 'never-retain-this' } }
  const failed = await evaluateToolGroupTrial({ selector: selected, executionId,
    recordEvent: async event => { events.push(event) },
    infer: async () => { throw Object.assign(new Error('never-retain-provider-body'),
      { statusCode: 400, providerCode: 'invalid_request', invocation }) } })
  assert.equal(failed.stop, 'provider_error')
  assert.equal(failed.invocations[0]?.invocationId, 'failed-invocation')
  assert.equal(JSON.stringify([events, failed]).includes('never-retain'), false)
  const journal = new Journal()
  let calls = 0
  const batch = { selectors: selectToolGroupTrials({ modelPreset: selected.modelPreset,
    caseId: selected.caseId, variantId: selected.variantId }), limit: 2,
    execute: true, journal, adapter: { execute: async (row: ToolGroupTrialSelector) => {
      calls += 1
      return { ...failed, selector: row }
    } } }
  const first = await runToolGroupEvaluationBatch(batch)
  const resumed = await runToolGroupEvaluationBatch(batch)
  assert.equal(calls, 1)
  assert.equal(first.held?.reason, 'provider_error')
  assert.equal(first.uncompletedPlanned, 1)
  assert.equal(resumed.completed[0]?.replayed, true)
  assert.equal(resumed.held?.reason, 'provider_error')
})

test('a completed batch is replayed from its journal without another provider request', async () => {
  const selected = selector()
  const journal = new Journal()
  let calls = 0
  const batch = { selectors: [selected], execute: true, journal,
    adapter: { execute: async (row: ToolGroupTrialSelector) => {
      assert.equal(journal.entries.get(row.trialId)?.status, 'unknown')
      calls += 1
      return result(row)
    } } }
  assert.equal((await runToolGroupEvaluationBatch(batch)).completed[0]?.replayed, false)
  assert.equal((await runToolGroupEvaluationBatch(batch)).completed[0]?.replayed, true)
  assert.equal(calls, 1)
})

test('uncertain adapter acceptance stays fenced on resume and never advances to another trial', async () => {
  const journal = new Journal()
  let calls = 0
  const batch = { selectors: selectToolGroupTrials().slice(0, 2), limit: 2, execute: true, journal,
    adapter: { execute: async (): Promise<ToolGroupTrialResult> => { calls += 1; throw new Error('transport lost') } } }
  assert.equal((await runToolGroupEvaluationBatch(batch)).held?.reason, 'adapter_error')
  assert.equal((await runToolGroupEvaluationBatch(batch)).held?.reason, 'unknown_acceptance')
  assert.equal(calls, 1)
  assert.deepEqual(journal.unknownReasons, ['adapter_error'])
})

test('mismatched returned trial receipts are fenced rather than accepted as another trial', async () => {
  const selected = selector()
  const journal = new Journal()
  const wrong = await result(selectToolGroupTrials()[0]!)
  const batch = await runToolGroupEvaluationBatch({ selectors: [selected], execute: true, journal,
    adapter: { execute: async () => wrong } })
  assert.equal(batch.held?.reason, 'receipt_mismatch')
  assert.deepEqual(batch.completed, [])
})

test('the same fixed selector uses separate provider request identities for different scoped claims', async () => {
  const selected = selector()
  const ids: string[] = []
  const events: ToolGroupInferenceEvent[] = []
  const executions = [executionId, '00000000-0000-4000-8000-000000000002']
  for (const claimId of executions) {
    const evaluated = await evaluateToolGroupTrial({ selector: selected, executionId: claimId,
      recordEvent: async event => { events.push(event) }, infer: async request => {
        ids.push(request.requestId!)
        return answer(selected)
      } })
    assert.equal(evaluated.executionId, claimId)
  }
  assert.notEqual(ids[0], ids[1])
  const recordedClaims = events.filter(event => event.type === 'inference_started').map(event => event.executionId)
  assert.deepEqual(recordedClaims, executions)
  await assert.rejects(evaluateToolGroupTrial({ selector: selected, executionId: 'client-selected',
    recordEvent: async () => {}, infer: async () => { throw new Error('must not dispatch') } }), /execution UUID/)
})

test('one fixed trial cannot request more than eight turns or 16,384 output tokens', async () => {
  const selected = selector()
  let calls = 0
  let tokens = 0
  const evaluated = await evaluateToolGroupTrial({ selector: selected, executionId, recordEvent: async () => {},
    infer: async request => {
      calls += 1
      tokens += request.maxOutputTokens ?? 0
      assert.equal(request.reasoningEffort, 'medium')
      return { ...answer(selected), toolCalls: [{ toolCallId: `catalog-${calls}`, toolName: 'tool_catalog',
        arguments: { action: 'search', query: 'fixture search without a selected operation' } }] }
    } })
  assert.equal(calls, 8)
  assert.equal(tokens, 16_384)
  assert.equal(evaluated.stop, 'turn_limit')
  assert.equal(evaluated.requestedSettings.maxTotalOutputTokens, tokens)
})

test('concurrent owners observe an unresolved claim without duplicate dispatch', async () => {
  const selected = selector()
  const journal = new Journal()
  let release: (() => void) | undefined
  const ready = new Promise<void>(resolve => { release = resolve })
  let started: (() => void) | undefined
  const accepted = new Promise<void>(resolve => { started = resolve })
  let calls = 0
  const input = { selectors: [selected], execute: true, journal,
    adapter: { execute: async () => { calls += 1; started!(); await ready; return result(selected) } } }
  const first = runToolGroupEvaluationBatch(input)
  await accepted
  const second = await runToolGroupEvaluationBatch(input)
  assert.equal(second.held?.reason, 'unknown_acceptance')
  release!()
  assert.equal((await first).completed.length, 1)
  assert.equal(calls, 1)
})
