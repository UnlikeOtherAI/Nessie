import assert from 'node:assert/strict'
import test from 'node:test'

import type { ModelTierOffer } from '@nessie/schemas'

import {
  fundingModelIdentity,
  isSharedDefaultChoice,
  modelFundingOptions,
} from '../src/components/features/agents/designer/model-funding-options.js'
import { findModelOption, modelSelectionUpdate } from '../src/components/features/agents/designer/model-options.js'
import {
  choosableModelOptions,
  filterPickerRows,
  pickerRowDetail,
  pickerRowTitle,
  pickerRows,
  pickerValueLabel,
} from '../src/components/features/agents/designer/model-picker-rows.js'
import {
  agentModelIdentity,
  offerForTier,
  tierOfOption,
  tierOptions,
  TIER_OPTION_PROVIDER,
} from '../src/components/features/model-tiers/tier-options.js'
import type { AgentModelOption } from '../src/lib/api-client.js'

// The names come from the catalogue; a stand-in that echoes the key keeps the
// assertions about which name is used, not how it is spelt.
const t = (key: string): string => key

const offer = (tier: ModelTierOffer['tier'], model: string, displayName: string): ModelTierOffer => ({
  displayName, effort: 'medium', estimate: null, model, provider: 'mistral', providerDisplayName: 'Mistral', tier,
})
const offers = [
  offer('low', 'ministral-8b-2512', 'Ministral 3 8B'),
  offer('medium', 'mistral-small-2603', 'Mistral Small 4'),
  // One model serves two levels at different efforts.
  { ...offer('high', 'mistral-small-2603', 'Mistral Small 4'), effort: 'high' as const },
  offer('max', 'mistral-large-4-0', 'Mistral Large 4'),
]
const plan: AgentModelOption = {
  displayName: 'GPT-5',
  model: 'gpt-5',
  modelSubscriptionId: '11111111-1111-4111-8111-111111111111',
  provider: 'openai-subscription',
  providerDisplayName: 'ChatGPT',
  source: 'subscription',
}
const local: AgentModelOption = {
  displayName: 'Qwen 3',
  localInferenceHostId: '22222222-2222-4222-8222-222222222222',
  localManifestDigest: 'a'.repeat(64),
  model: 'qwen3',
  provider: 'local/ollama',
  providerDisplayName: 'Studio Mac',
  source: 'local',
}

test('a level is an option of its own: named for the level, running on the model behind it', () => {
  const options = tierOptions(offers, t)
  assert.deepEqual(options.map((option) => [option.provider, option.model]), [
    [TIER_OPTION_PROVIDER, 'low'], [TIER_OPTION_PROVIDER, 'medium'], [TIER_OPTION_PROVIDER, 'high'],
    [TIER_OPTION_PROVIDER, 'max'],
  ])
  const high = options[2]!
  assert.equal(high.displayName, 'tiers.high.name')
  assert.equal(high.description, 'tiers.high.description')
  assert.equal(high.providerDisplayName, 'Mistral Small 4 · Mistral')
  assert.equal(high.source, 'ledger', 'a level spends the organisation\'s credits')
  assert.equal(tierOfOption(high), 'high')
  assert.equal(tierOfOption(plan), null, 'a person\'s own model is no level')
  assert.equal(tierOfOption({ model: 'gpt-5', provider: 'openai' }), null)
})

test('an agent keeps its level when the installation takes it off, running on the nearest one below', () => {
  // Extra high is not offered; a run would use High.
  assert.equal(offerForTier(offers, 'xhigh')?.tier, 'high')
  assert.equal(offerForTier(offers, 'ultra')?.tier, 'max')
  assert.equal(offerForTier([], 'medium'), null)

  const kept = tierOptions(offers, t, 'xhigh')
  assert.deepEqual(kept.map((option) => option.model), ['low', 'medium', 'high', 'xhigh', 'max'])
  const xhigh = kept.find((option) => option.model === 'xhigh')!
  assert.equal(xhigh.displayName, 'tiers.xhigh.name', 'it keeps its own name')
  assert.equal(xhigh.providerDisplayName, 'Mistral Small 4 · Mistral', 'and says what it runs on now')
  // A level that is offered is listed once.
  assert.equal(tierOptions(offers, t, 'high').length, offers.length)
  // With nothing offered there is nothing to run on, so nothing is listed.
  assert.deepEqual(tierOptions([], t, 'high'), [])
})

test('an agent is read as its own model, else as its level', () => {
  assert.deepEqual(agentModelIdentity({ model: 'gpt-5', provider: 'openai-subscription' }),
    { model: 'gpt-5', provider: 'openai-subscription' })
  assert.deepEqual(agentModelIdentity({ modelTier: 'max' }), { model: 'max', provider: TIER_OPTION_PROVIDER })
  assert.deepEqual(agentModelIdentity({}), { model: 'medium', provider: TIER_OPTION_PROVIDER },
    'an agent with neither runs on the default level')
  const options = [plan, ...tierOptions(offers, t)]
  const identity = agentModelIdentity({ modelTier: 'max' })
  assert.equal(tierOfOption(findModelOption(options, identity.model, identity.provider)), 'max')
})

test('the picker lists a person\'s own models first, then the levels, lowest first', () => {
  const rows = pickerRows([...tierOptions(offers, t), plan, local])
  assert.deepEqual(rows.map((row) => row.lane), ['subscription', 'local', 'tier', 'tier', 'tier', 'tier'])
  assert.deepEqual(rows.filter((row) => row.lane === 'tier').map((row) => row.tier), ['low', 'medium', 'high', 'max'])
  const high = rows.find((row) => row.tier === 'high')!
  assert.equal(pickerRowTitle(high), 'tiers.high.name')
  assert.equal(pickerRowDetail(high), 'Mistral Small 4 · Mistral', 'a level never hides the model it runs on')
  assert.equal(pickerValueLabel(high.option), 'tiers.high.name')
  assert.equal(pickerValueLabel(plan), 'GPT-5 (gpt-5)')
})

test('an assignment that cannot be chosen is shown last and never offered', () => {
  const fixed = { ...plan, selectionDisabled: true }
  const options = [...tierOptions(offers, t), fixed]
  assert.equal(pickerRows(options).at(-1)?.lane, 'current')
  assert.equal(choosableModelOptions(options).includes(fixed), false)
  assert.equal(choosableModelOptions(options).length, offers.length)
})

test('a model named directly is the operator\'s list, in its own lane', () => {
  const named: AgentModelOption = {
    displayName: 'GPT-5', model: 'gpt-5', provider: 'openai', providerDisplayName: 'OpenAI', source: 'ledger',
  }
  assert.deepEqual(pickerRows([named]).map((row) => [row.lane, row.tier]), [['ledger', null]])
})

test('a search finds a level by its name, its purpose or the model it runs on', () => {
  const rows = pickerRows([...tierOptions(offers, t), plan])
  assert.deepEqual(filterPickerRows(rows, 'large').map((row) => row.tier), ['max'])
  assert.deepEqual(filterPickerRows(rows, 'tiers.low').map((row) => row.tier), ['low'])
  assert.deepEqual(filterPickerRows(rows, 'chatgpt').map((row) => row.lane), ['subscription'])
  assert.equal(filterPickerRows(rows, '').length, rows.length)
})

test('choosing a level saves the level alone; a named model clears any linked plan', () => {
  const [low] = tierOptions(offers, t)
  assert.deepEqual(modelSelectionUpdate(low!, null, null), { modelTier: 'low' })
  assert.deepEqual(modelSelectionUpdate(plan, null, null), {
    model: 'gpt-5', modelSubscriptionId: plan.modelSubscriptionId, provider: 'openai-subscription',
  })
  // An existing local selection is not a new activation.
  assert.deepEqual(modelSelectionUpdate(local, 'binding-1', 'binding-1'), {})
  assert.deepEqual(modelSelectionUpdate(local, 'binding-2', 'binding-1'), { localInferenceBindingId: 'binding-2' })
})

test('a built-in offers a person their own models and the levels, with its shared level as the way back', () => {
  const options = [plan, local, ...tierOptions(offers, t)]
  const builtIn = { modelTier: 'medium' as const, systemManaged: true }
  const none = { canRevoke: false, current: null, options: [], sharedDefault: null, sharedTier: 'medium' as const, version: null }
  assert.deepEqual(fundingModelIdentity(builtIn, none), { model: 'medium', provider: TIER_OPTION_PROVIDER })
  const offered = modelFundingOptions(options, builtIn, none)
  assert.deepEqual(offered.map((option) => option.model), ['gpt-5', 'qwen3', 'low', 'medium', 'high', 'max'])
  assert.equal(offered.every((option) => !option.selectionDisabled), true)
  const shared = offered.find((option) => option.model === 'medium')!
  assert.equal(isSharedDefaultChoice(shared, builtIn, none), true)
  assert.equal(isSharedDefaultChoice(offered.find((option) => option.model === 'max')!, builtIn, none), false)

  // A private level is what the picker shows, and the shared level takes it back.
  const privateTier = { ...none, canRevoke: true, currentTier: 'max' as const, version: '33333333-3333-4333-8333-333333333333' }
  assert.deepEqual(fundingModelIdentity(builtIn, privateTier), { model: 'max', provider: TIER_OPTION_PROVIDER })
  // A private choice that may not be withdrawn leaves the shared level unpressable.
  const held = { ...privateTier, canRevoke: false }
  assert.equal(modelFundingOptions(options, builtIn, held).find((option) => option.model === 'medium')?.selectionDisabled, true)
})

test('an agent somebody may fund but not configure offers their plans beside its fixed level', () => {
  const options = [plan, ...tierOptions(offers, t)]
  const offered = modelFundingOptions(options, { modelTier: 'high', systemManaged: false }, undefined)
  assert.deepEqual(offered.map((option) => [option.model, option.selectionDisabled ?? false]),
    [['gpt-5', false], ['high', true]])
})
