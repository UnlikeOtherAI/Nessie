import assert from 'node:assert/strict'
import test from 'node:test'

import { AgentModelSelectionError } from '../src/agent-model-selection-error.js'
import { assertExactlyOneModelChoice, planAgentModelWrite, type AgentModelColumns } from '../src/agent-model-write.js'

const ORGANISATION: AgentModelColumns = {
  localInferenceBindingId: null, model: null, modelSubscriptionId: null, modelTier: 'medium', provider: null,
}
const SUBSCRIPTION: AgentModelColumns = {
  localInferenceBindingId: null, model: 'kimi-for-coding', modelSubscriptionId: 'sub-1', modelTier: 'high',
  provider: 'subscription/kimi',
}
const LOCAL: AgentModelColumns = {
  localInferenceBindingId: 'binding-1', model: 'qwen3.8', modelSubscriptionId: null, modelTier: 'low',
  provider: 'local/ollama',
}

const plan = (existing: AgentModelColumns, patch: Parameters<typeof planAgentModelWrite>[0]['patch'],
  transfersOwnership = false) => planAgentModelWrite({ existing, localBinding: null, patch, transfersOwnership })

test('removing a team computer model ends the grant and leaves no implicit paid replacement', () => {
  const write = planAgentModelWrite({ existing: LOCAL, patch: {}, detach: true,
    localBinding: null, transfersOwnership: false })
  assert.deepEqual(write.next, { ...LOCAL, localInferenceBindingId: null, model: null })
  assert.equal(write.fundingChanged, true)
  assert.equal(write.endsLocalBinding, true)
})

const refusedWith = (code: string) => (error: unknown) => error instanceof AgentModelSelectionError && error.code === code

test('a tier moves any agent onto the organisation lane, clearing every personal pointer', () => {
  for (const existing of [SUBSCRIPTION, LOCAL]) {
    const write = plan(existing, { modelTier: 'xhigh' })
    assert.deepEqual(write.next, { ...ORGANISATION, modelTier: 'xhigh' })
    assert.equal(write.fundingChanged, true)
    assert.equal(write.endsLocalBinding, existing === LOCAL)
  }
})

test('a personal pair is written as before and keeps the stored tier', () => {
  const write = plan(ORGANISATION, { model: 'kimi-for-coding', modelSubscriptionId: 'sub-1', provider: 'subscription/kimi' })
  assert.deepEqual(write.next, { ...SUBSCRIPTION, modelTier: 'medium' })
  assert.equal(plan(SUBSCRIPTION, {}).fundingChanged, false, 'an unrelated edit changes no funding')
})

test('a stale organisation-paid pair is nulled by any write; a named one is refused', () => {
  const stale = { ...ORGANISATION, model: 'deepseek-flash', provider: 'deepseek' }
  assert.deepEqual(plan(stale, {}).next, ORGANISATION)
  assert.throws(() => plan(ORGANISATION, { model: 'deepseek-flash', provider: 'deepseek' }),
    refusedWith('AGENT_MODEL_TIER_REQUIRED'))
  assert.throws(() => plan(ORGANISATION, { model: 'kimi-for-coding', modelTier: 'low', provider: 'subscription/kimi' }),
    refusedWith('AGENT_MODEL_SELECTION_CONFLICT'))
})

test('a transfer off a personal subscription lands on the organisation lane at the stored tier', () => {
  assert.deepEqual(plan(SUBSCRIPTION, {}, true).next, { ...ORGANISATION, modelTier: 'high' })
})

test('an install names exactly one model: a tier, or a whole pair of its own', () => {
  assertExactlyOneModelChoice({ modelTier: 'low' })
  assertExactlyOneModelChoice({ model: 'kimi-for-coding', provider: 'subscription/kimi', modelSubscriptionId: 'sub-1' })
  for (const choice of [{}, { model: 'kimi-for-coding' }, { modelSubscriptionId: 'sub-1', modelTier: 'low' as const }]) {
    assert.throws(() => assertExactlyOneModelChoice(choice), refusedWith('AGENT_MODEL_SELECTION_CONFLICT'))
  }
})
