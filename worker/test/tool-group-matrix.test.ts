import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { InferenceResult, InvocationRecord } from '@nessie/runtime'
import { evaluateToolGroupTrial, getToolGroupEvaluationManifest, runToolGroupEvaluationBatch,
  selectToolGroupTrials, TOOL_GROUP_MODEL_PRESETS, validateToolGroupTrialSelector,
  type ToolGroupInferenceEvent, type ToolGroupMatrixClaim, type ToolGroupMatrixJournal,
  type ToolGroupTrialResult, type ToolGroupTrialSelector, type ToolGroupEvaluationResult,
  type ToolGroupTransportErrorResult } from '../src/tool-groups.js'
import { fingerprintToolGroupFixtureSetup,
  getToolGroupFixtureSetup } from '../src/evaluation/tool-groups/fixture-setup.js'
import { toolGroupEvaluationBankHash } from '../src/evaluation/tool-groups/manifest.js'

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
  async complete(input: { claimId: string; result: ToolGroupEvaluationResult }) {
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
  assert.deepEqual(first.fixtureSetup, getToolGroupFixtureSetup())
  first.fixtureSetup.content.workbook.id = 'changed'
  assert.notEqual(getToolGroupEvaluationManifest().fixtureSetup.content.workbook.id, 'changed')
})

test('fixture content, version and fingerprint are part of the fixed bank identity', () => {
  const manifest = getToolGroupEvaluationManifest()
  const fixtureSetup = manifest.fixtureSetup
  assert.equal(fixtureSetup.hash, fingerprintToolGroupFixtureSetup(fixtureSetup))
  assert.equal(toolGroupEvaluationBankHash(manifest), manifest.bankHash)
  const changedContent = { ...fixtureSetup.content,
    workbook: { ...fixtureSetup.content.workbook, id: 'dfd91ecb-4b7b-4b60-a161-cfcd70e03c64' } }
  assert.notEqual(fingerprintToolGroupFixtureSetup({ ...fixtureSetup, content: changedContent }), fixtureSetup.hash)
  for (const changed of [{ ...fixtureSetup, content: changedContent },
    { ...fixtureSetup, version: fixtureSetup.version + 1 }, { ...fixtureSetup, hash: 'different-fingerprint' }]) {
    assert.notEqual(toolGroupEvaluationBankHash({ ...manifest, fixtureSetup: changed }), manifest.bankHash)
  }
})

test('the fixed matrix CLI retains fixture content and identity without executing inference', () => {
  const output = execFileSync(process.execPath, ['--import', 'tsx',
    fileURLToPath(new URL('../test-harness/tool-group-evaluation/matrix.ts', import.meta.url)),
    '--case', 'builtin-spreadsheets', '--variant', 'cs-natural', '--model', 'qwen3.8-27b'],
  { encoding: 'utf8' })
  const plan = JSON.parse(output)
  const manifest = getToolGroupEvaluationManifest()
  assert.equal(plan.mode, 'PLAN_ONLY')
  assert.equal(plan.bankHash, manifest.bankHash)
  assert.deepEqual(plan.fixtureSetup, manifest.fixtureSetup)
  assert.equal(plan.planned.length, 1)
  assert.equal(plan.planned[0].bankHash, manifest.bankHash)
  assert.equal(plan.realHandlerExecution, 'NOT_RUN')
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
    assert.deepEqual(evaluated.fixtureSetup, getToolGroupEvaluationManifest().fixtureSetup)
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

test('a receipt with changed fixture setup is held rather than attached to the fixed trial', async () => {
  const selected = selector()
  const changed = await result(selected)
  changed.fixtureSetup.content.customerRecord.id = 'another-fictional-record'
  const journal = new Journal()
  const batch = await runToolGroupEvaluationBatch({ selectors: [selected], execute: true, journal,
    adapter: { execute: async () => changed } })
  assert.equal(batch.held?.reason, 'receipt_mismatch')
  assert.deepEqual(batch.completed, [])
  assert.deepEqual(journal.unknownReasons, ['receipt_mismatch'])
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

test('a minimal local transport failure is retained and fences both the batch and resume', async () => {
  const selected = selector()
  const failed: ToolGroupTransportErrorResult = { selector: selected, executionId, stop: 'transport_error',
    transportFailure: { stage: 'authority', code: 'EVALUATION_AUTHORITY_UNSETTLED' } }
  const journal = new Journal()
  let calls = 0
  const input = { selectors: selectToolGroupTrials({ modelPreset: selected.modelPreset,
    caseId: selected.caseId, variantId: selected.variantId }), limit: 2, execute: true, journal,
    adapter: { execute: async () => { calls += 1; return failed } } }
  const first = await runToolGroupEvaluationBatch(input)
  const resumed = await runToolGroupEvaluationBatch(input)
  assert.equal(calls, 1)
  assert.equal(first.held?.reason, 'transport_error')
  assert.deepEqual(first.held?.transportFailure, failed.transportFailure)
  assert.equal(first.completed[0]?.stop, 'transport_error')
  assert.equal(first.uncompletedPlanned, 1)
  assert.equal(resumed.held?.reason, 'transport_error')
  assert.equal(resumed.completed[0]?.replayed, true)
  const saved = journal.entries.get(selected.trialId)
  assert.equal(saved?.status, 'completed')
  assert.equal(saved?.status === 'completed' && Object.hasOwn(saved.result, 'caseId'), false)
})

test('unknown metering retains a selected operation as diagnostic while fencing resume', async () => {
  const selected = selector()
  let turn = 0
  const evaluated = await evaluateToolGroupTrial({ selector: selected, executionId, recordEvent: async () => {},
    infer: async () => ({ ...answer(selected), toolCalls: [++turn === 1
      ? { toolCallId: 'load', toolName: 'tool_catalog', arguments: { action: 'load', operationIds: ['todo_start'] } }
      : { toolCallId: 'selected', toolName: 'todo_start', arguments: {} }] }) })
  assert.equal(evaluated.targetOperationSelected, true)
  const uncertain: ToolGroupEvaluationResult = { ...evaluated,
    usageUncertainty: { stage: 'usage', code: 'EVALUATION_USAGE_UNSETTLED' } }
  const journal = new Journal()
  let calls = 0
  const input = { selectors: [selected], execute: true, journal,
    adapter: { execute: async () => { calls += 1; return uncertain } } }
  const first = await runToolGroupEvaluationBatch(input)
  assert.equal(first.completed[0]?.stop, 'operation_selected')
  assert.equal(first.held?.reason, 'transport_error')
  assert.equal(first.held?.transportFailure?.stage, 'usage')
  assert.equal((await runToolGroupEvaluationBatch(input)).held?.reason, 'transport_error')
  assert.equal(calls, 1)
})

test('an unknown terminal stop cannot advance the batch or redispatch when resumed', async () => {
  const selected = selector()
  const evaluated = await result(selected)
  const unknown = { ...evaluated, stop: 'future_unreviewed_stop' } as unknown as ToolGroupEvaluationResult
  const journal = new Journal()
  let calls = 0
  const input = { selectors: selectToolGroupTrials({ modelPreset: selected.modelPreset,
    caseId: selected.caseId, variantId: selected.variantId }), limit: 2, execute: true, journal,
    adapter: { execute: async () => { calls += 1; return unknown } } }
  const first = await runToolGroupEvaluationBatch(input)
  assert.equal(first.held?.reason, 'unknown_stop')
  assert.equal(first.completed.length, 0)
  assert.equal(first.uncompletedPlanned, 2)
  assert.deepEqual(journal.unknownReasons, ['unknown_stop'])
  assert.equal((await runToolGroupEvaluationBatch(input)).held?.reason, 'unknown_acceptance')
  assert.equal(calls, 1)
})
