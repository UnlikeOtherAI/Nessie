import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { ProviderHttpError, ProviderInvocationError, attributionFromActorContext, completeLedgerAttribution,
  type LedgerInvocation } from '@nessie/runtime'
import { getToolGroupEvaluationManifest, TOOL_GROUP_MODEL_PRESETS } from '@nessie/worker/tool-groups'
import { ToolGroupEvaluationSelectorSchema, ToolGroupModelPresetSchema } from '@nessie/schemas'

import { getToolGroupEvaluationResult, runToolGroupEvaluation } from '../src/services/tool-group-evaluation.js'
import { evaluationFixture } from './tool-group-evaluation-fixture.js'

test('fixed bank presets and strict public selector agree; arbitrary payloads cannot reach inference', async () => {
  assert.deepEqual([...ToolGroupModelPresetSchema.options].sort(), Object.keys(TOOL_GROUP_MODEL_PRESETS).sort())
  const f = evaluationFixture()
  for (const extension of [{ messages: [] }, { tools: [] }, { apiKey: 'x' }, { url: 'https://other.example' },
    { executionId: randomUUID() }, { teamId: randomUUID() }]) {
    assert.equal(ToolGroupEvaluationSelectorSchema.safeParse({ ...f.selector(), ...extension }).success, false)
    await assert.rejects(runToolGroupEvaluation(f.deps, f.actor, { ...f.selector(), ...extension }))
  }
  for (const selector of [{ ...f.selector(), bankHash: 'a'.repeat(64) },
    { ...f.selector(), caseId: 'unpublished' }, { ...f.selector(), trialId: randomUUID() },
    { ...f.selector(), modelPreset: 'deepseek-v4-pro' }, { ...f.selector(), repeat: 3 }]) {
    await assert.rejects(runToolGroupEvaluation(f.deps, f.actor, selector))
  }
  assert.equal(f.calls.length, 0)
  assert.equal(f.rows.length, 0)
})

for (const preset of Object.keys(TOOL_GROUP_MODEL_PRESETS) as Array<keyof typeof TOOL_GROUP_MODEL_PRESETS>) {
  test(`one ${preset} claim uses its exact dialect/service/model and signed selected-team usage`, async () => {
    const f = evaluationFixture()
    const result = await runToolGroupEvaluation(f.deps, f.actor, f.selector(preset))
    assert.equal(result.state, 'completed')
    assert.equal(f.calls.length, 1)
    assert.deepEqual({ provider: f.configs[0]!.provider, serviceId: f.configs[0]!.serviceId,
      modelName: f.configs[0]!.modelName }, TOOL_GROUP_MODEL_PRESETS[preset])
    assert.deepEqual(Object.keys(f.configs[0]!).sort(), ['apiKey', 'baseUrl', 'modelName', 'provider', 'serviceId'],
      'only one compiled route and its deployment transport reach the direct inference service')
    assert.equal(f.calls[0]!.maxOutputTokens, 2048)
    assert.equal(f.calls[0]!.reasoningEffort, 'medium')
    assert.deepEqual(f.calls[0]!.requestHeaders, { 'x-fixture-signed': 'yes' })
    assert.ok(f.signed.length >= 2)
    const logicalUsage = completeLedgerAttribution(attributionFromActorContext(f.actor, {
      systemComponent: 'tool-group-evaluation',
    }))
    for (const usage of [...f.signed, ...f.usage]) {
      assert.equal(usage.userId, f.actor.actor.actorId)
      assert.equal(usage.teamId, f.actor.tenant.teamId)
      assert.equal(usage.organizationId, f.actor.tenant.organizationId)
      assert.equal(usage.runId, logicalUsage.runId, 'normal system attribution does not create a worker Run row')
      assert.equal(usage.agentId, logicalUsage.agentId)
      assert.deepEqual(usage.uoaIdentity, f.actor.actionContext.uoaIdentity)
    }
    assert.equal(result.usageEventIds.length, 1)
    assert.equal(result.invocationIds.length, 1)
    assert.equal(f.persistedInvocations[0]!.provider, TOOL_GROUP_MODEL_PRESETS[preset].serviceId)
    assert.equal(f.persistedInvocations[0]!.metadata!.connectorProvider, TOOL_GROUP_MODEL_PRESETS[preset].provider)
    assert.equal(result.sourceRevision, 'fixture-compiled-revision')
    assert.equal((result.result as { executionId: string }).executionId, f.rows[0]!.id)
    assert.equal((result.journal[0] as { executionId: string }).executionId, f.rows[0]!.id)
    assert.ok(!JSON.stringify(result).includes('fixture-key'))
    assert.equal(f.closed, 1)
  })
}

test('a lost final response is read back without another model, signer or budget request', async () => {
  const f = evaluationFixture()
  const first = await runToolGroupEvaluation(f.deps, f.actor, f.selector())
  const signed = f.signed.length
  const replay = await runToolGroupEvaluation({ ...f.deps, ledgerIdentity: null,
    budget: async () => { throw new Error('A receipt must not depend on a new budget check') } }, f.actor, f.selector())
  assert.deepEqual(replay, first)
  assert.deepEqual(await getToolGroupEvaluationResult({ ...f.deps, ledgerIdentity: null },
    f.actor, first.selector.trialId), first)
  assert.equal(f.calls.length, 1)
  assert.equal(f.signed.length, signed)
})

test('parallel callers cannot take a started claim; it stays busy/unknown without redispatch', async () => {
  const f = evaluationFixture()
  let started!: () => void, release!: () => void
  const reached = new Promise<void>(resolve => { started = resolve })
  const held = new Promise<void>(resolve => { release = resolve })
  f.beforeAnswer(async () => { started(); await held })
  const first = runToolGroupEvaluation(f.deps, f.actor, f.selector())
  await reached
  const concurrent = await runToolGroupEvaluation(f.deps, f.actor, f.selector())
  assert.equal(concurrent.state, 'running_or_unknown')
  assert.equal(f.calls.length, 1)
  release()
  await first
  assert.equal(f.rows.length, 1)
})

test('other humans, teams and organizations cannot read or reuse a private receipt', async () => {
  const f = evaluationFixture()
  await runToolGroupEvaluation(f.deps, f.actor, f.selector())
  const otherUser = structuredClone(f.actor)
  otherUser.actor.actorId = randomUUID()
  otherUser.actionContext.effectiveUserId = otherUser.actor.actorId
  await assert.rejects(getToolGroupEvaluationResult(f.deps, otherUser, f.selector().trialId), { code: 'EVALUATION_NOT_FOUND' })
  await assert.rejects(runToolGroupEvaluation(f.deps, otherUser, f.selector()), { code: 'EVALUATION_NOT_FOUND' })
  for (const key of ['organizationId', 'teamId'] as const) {
    const other = structuredClone(f.actor)
    other.tenant[key] = randomUUID() as never
    await assert.rejects(getToolGroupEvaluationResult(f.deps, other, f.selector().trialId), { code: 'EVALUATION_TEAM_REQUIRED' })
  }
  f.rows[0]!.modelPreset = 'deepseek-flash'
  await assert.rejects(runToolGroupEvaluation(f.deps, f.actor, f.selector()), { code: 'EVALUATION_SELECTOR_CONFLICT' })
  assert.equal(f.calls.length, 1)
})

test('fresh membership, session, signer, Ledger destination, model choice and budget refuse before a claim/spend', async () => {
  for (const mode of ['revoked', 'unavailable', 'signer', 'destination', 'model', 'budget', 'member', 'team', 'identity'] as const) {
    const f = evaluationFixture()
    if (mode === 'revoked') f.revoke()
    if (mode === 'unavailable') f.unavailable()
    if (mode === 'signer') f.deps.ledgerIdentity = null
    if (mode === 'destination') f.deps.config.baseUrl = 'https://provider.example/v1'
    if (mode === 'model') f.deps.validateModel = async () => { throw new Error('Model disabled') }
    if (mode === 'budget') f.deps.budget = async () => ({ action: 'block', reason: 'Fixture refusal' })
    if (mode === 'member') f.actor.actor.roles = ['member']
    if (mode === 'team') delete f.actor.tenant.teamId
    if (mode === 'identity') delete f.actor.actionContext.uoaIdentity
    await assert.rejects(runToolGroupEvaluation(f.deps, f.actor, f.selector()), mode)
    assert.equal(f.rows.length, 0, mode)
    assert.equal(f.calls.length, 0, mode)
  }
})

test('a journal failure fences inference and remains unknown on replay', async () => {
  const f = evaluationFixture()
  f.failJournal()
  const result = await runToolGroupEvaluation(f.deps, f.actor, f.selector())
  assert.equal(result.state, 'unknown')
  assert.equal((result.result as { transportFailure: { stage: string } }).transportFailure.stage, 'journal')
  assert.equal(f.calls.length, 0)
  assert.equal((await runToolGroupEvaluation(f.deps, f.actor, f.selector())).state, 'unknown')
  assert.equal(f.configs.length, 1)
})

test('session revocation between catalog turns prevents a second paid call', async () => {
  const f = evaluationFixture()
  f.toolCalls([{ toolCallId: 'fixture-catalog', toolName: 'tool_catalog', arguments: { action: 'list' } }])
  f.beforeAnswer(async () => { f.revoke() })
  const result = await runToolGroupEvaluation(f.deps, f.actor, f.selector())
  assert.equal(result.state, 'failed')
  assert.equal(result.failureCode, 'EVALUATION_SESSION_REQUIRED')
  assert.equal((result.result as { failureStage: string }).failureStage, 'authority')
  assert.equal((result.result as { stop: string }).stop, 'transport_error')
  assert.equal((result.result as { providerFailure: unknown }).providerFailure, null)
  assert.equal(f.calls.length, 1)
  const finishes = result.journal.filter(event => (event as { type: string }).type === 'inference_finished')
  assert.equal(finishes.length, 2, 'the second turn records an authority refusal without a provider invocation')
})

test('a provider refusal gets one call, no fallback and a persisted final result', async () => {
  const f = evaluationFixture()
  f.providerError(new ProviderHttpError('Fixture refusal', { statusCode: 429 }))
  const result = await runToolGroupEvaluation(f.deps, f.actor, f.selector())
  assert.equal(result.state, 'unknown', 'the provider refusal did not include a usage receipt')
  assert.equal((result.result as { stop: string }).stop, 'provider_error')
  assert.equal(f.calls.length, 1)
  assert.equal(f.configs.length, 1)
  assert.deepEqual(await runToolGroupEvaluation(f.deps, f.actor, f.selector()), result)
  assert.equal(f.calls.length, 1)
})

for (const incomplete of [{}, { inputTokens: 80 }, { outputTokens: 3 }, { totalTokens: 83 }] as LedgerInvocation['usage'][]) {
  test(`successful inference with incomplete usage ${JSON.stringify(incomplete)} retains rows and fences the next call`, async () => {
    const f = evaluationFixture()
    f.responseUsage(incomplete)
    f.toolCalls([{ toolCallId: 'fixture-catalog', toolName: 'tool_catalog', arguments: { action: 'list' } }])
    const result = await runToolGroupEvaluation(f.deps, f.actor, f.selector())
    assert.equal(result.state, 'unknown')
    assert.equal(result.meteringStatus, 'unknown')
    assert.equal(result.invocationIds.length, 1)
    assert.equal(result.usageEventIds.length, 1, 'a canonical ledger row exists without proving settled usage')
    assert.equal((result.result as { usageUncertainty: { code: string } }).usageUncertainty.code,
      'EVALUATION_USAGE_INCOMPLETE')
    assert.equal(f.calls.length, 1)
  })
}

for (const preset of ['qwen3.8-27b', 'anthropic/claude-haiku-5.5'] as const) {
  test(`${preset} HTTP 400 retains its typed provider refusal alongside unknown metering and exact service pricing`, async () => {
    const f = evaluationFixture()
    f.beforeAnswer(async () => {
      f.providerError(new ProviderInvocationError('Fixture HTTP 400', {
        invocationId: randomUUID(), requestId: f.calls[0]!.requestId!, provider: 'openai-compatible',
        model: preset, operationType: 'chat', usage: {}, latencyMs: 1,
      }, undefined, { statusCode: 400, providerCode: 'FixtureInvalidParameter' }))
    })
    const result = await runToolGroupEvaluation(f.deps, f.actor, f.selector(preset))
    assert.equal(result.state, 'unknown')
    const outcome = result.result as { stop: string; providerFailure: { statusCode: number; providerCode: string };
      usageUncertainty: { stage: string }; transportFailure: unknown }
    assert.equal(outcome.stop, 'provider_error')
    assert.equal(outcome.providerFailure.statusCode, 400)
    assert.equal(outcome.providerFailure.providerCode, 'FixtureInvalidParameter')
    assert.equal(outcome.transportFailure, null)
    assert.equal(outcome.usageUncertainty.stage, 'usage')
    assert.equal(result.failureCode, 'FixtureInvalidParameter')
    assert.equal(f.persistedInvocations[0]!.provider, TOOL_GROUP_MODEL_PRESETS[preset].serviceId)
    assert.equal(result.usageEventIds.length, 1)
    assert.equal(f.calls.length, 1)
  })
}

test('an interrupted stream retains its partial receipt, original failure and unknown acceptance without retry', async () => {
  const f = evaluationFixture()
  f.partialStream()
  f.beforeAnswer(async () => {
    f.providerError(new ProviderInvocationError('Fixture interrupted stream', {
      invocationId: randomUUID(), requestId: f.calls[0]!.requestId!, provider: 'openai-compatible',
      model: 'qwen3.8-27b', operationType: 'chat', usage: { inputTokens: 80 }, latencyMs: 1,
    }, undefined, { statusCode: 502, providerCode: 'FixtureStreamInterrupted' }))
  })
  const result = await runToolGroupEvaluation(f.deps, f.actor, f.selector())
  assert.equal(result.state, 'unknown')
  assert.equal(result.meteringStatus, 'unknown')
  assert.equal(result.invocationIds.length, 1)
  assert.equal(result.usageEventIds.length, 1)
  assert.equal((result.result as { providerFailure: { providerCode: string } }).providerFailure.providerCode,
    'FixtureStreamInterrupted')
  assert.equal(f.calls.length, 1)
})

test('capability resolution failures are local transport failures, with no main inference or provider rejection', async () => {
  const f = evaluationFixture()
  f.failCapabilities()
  const result = await runToolGroupEvaluation(f.deps, f.actor, f.selector())
  assert.equal(result.state, 'failed')
  assert.equal(result.failureCode, 'EVALUATION_CAPABILITIES_UNAVAILABLE')
  const outcome = result.result as { stop: string; failureStage: string; providerFailure: unknown }
  assert.equal(outcome.stop, 'transport_error')
  assert.equal(outcome.failureStage, 'capabilities')
  assert.equal(outcome.providerFailure, null)
  assert.equal(f.calls.length, 0)
})

test('a budget refusal after one catalog call retains its local stage and never reaches the provider again', async () => {
  const f = evaluationFixture()
  f.toolCalls([{ toolCallId: 'fixture-catalog', toolName: 'tool_catalog', arguments: { action: 'list' } }])
  let checks = 0
  f.deps.budget = async () => ++checks < 3 ? { action: 'allow' } : { action: 'block', reason: 'Fixture admission refusal' }
  const result = await runToolGroupEvaluation(f.deps, f.actor, f.selector())
  assert.equal(result.state, 'failed')
  assert.equal(result.failureCode, 'EVALUATION_BUDGET_BLOCKED')
  const outcome = result.result as { failureStage: string; providerFailure: unknown; stop: string }
  assert.equal(outcome.failureStage, 'budget')
  assert.equal(outcome.stop, 'transport_error')
  assert.equal(outcome.providerFailure, null)
  assert.equal(f.calls.length, 1)
})

test('failed usage persistence is honest and fences further paid work', async () => {
  const f = evaluationFixture()
  f.failUsage()
  const result = await runToolGroupEvaluation(f.deps, f.actor, f.selector())
  assert.equal(result.state, 'unknown')
  assert.equal(result.meteringStatus, 'unknown')
  assert.equal(result.invocationIds.length, 1)
  assert.deepEqual(result.usageEventIds, [])
  await runToolGroupEvaluation(f.deps, f.actor, f.selector())
  assert.equal(f.calls.length, 1)
})

test('the fixed output request ceiling is explicit, finite and part of the bank identity', () => {
  const manifest = getToolGroupEvaluationManifest()
  assert.equal(manifest.settings.maxTurns * manifest.settings.maxOutputTokens, 16384)
  assert.equal(manifest.settings.maxTotalOutputTokens, 16384)
})
