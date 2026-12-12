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
import { capabilityOptions } from '../src/components/features/agents/setup/capability-options.js'
import { thinkingHint, thinkingView } from '../src/components/features/model-tiers/thinking-options.js'
import {
  agentModelIdentity,
  isRestrictedTierOption,
  keptLevelNotice,
  offerForTier,
  onlyAdminLevels,
  presetTier,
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
  const none = { canRevoke: false, current: null, options: [], sharedTier: 'medium' as const, version: null }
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

// The words the access and thinking lines use, from a stand-in that names its key and its values.
const tWith = (key: string, options: Record<string, unknown> = {}): string =>
  [key, ...Object.entries(options).map(([name, value]) => `${name}=${String(value)}`)].join(' ')

test('a level only admins can choose is listed, disabled, with the reason where the model would be', () => {
  const restricted = offers.map((entry) => ({ ...entry, selectable: entry.tier !== 'max' }))
  const options = tierOptions(restricted, tWith)
  const max = options.find((option) => option.model === 'max')!
  assert.equal(max.selectionDisabled, true)
  assert.equal(isRestrictedTierOption(max), true)
  assert.equal(max.providerDisplayName, 'levelAccess.adminsOnly level=tiers.max.name')
  // It stays in its place among the levels, and is never offered to choose.
  const rows = pickerRows([plan, ...options])
  assert.deepEqual(rows.map((row) => row.tier ?? row.lane), ['subscription', 'low', 'medium', 'high', 'max'])
  assert.equal(choosableModelOptions([plan, ...options]).some((option) => option.model === 'max'), false)
  // The agent already on it keeps it choosable: an unchanged selection always passes.
  const kept = tierOptions(restricted, tWith, 'max').find((option) => option.model === 'max')!
  assert.equal(kept.selectionDisabled, undefined)
  assert.equal(keptLevelNotice(restricted, 'max', 'max', tWith), 'levelAccess.keeps level=tiers.max.name')
  assert.equal(keptLevelNotice(restricted, 'max', 'high', tWith), null, 'a level just chosen is not kept')
  // A card for it cannot be chosen and says why.
  const cards = capabilityOptions(restricted, options)
  assert.equal(cards.find((card) => card.offer.tier === 'max')?.restricted, 'levelAccess.adminsOnly level=tiers.max.name')
  assert.equal(cards.find((card) => card.offer.tier === 'low')?.restricted, null)
})

test('a level set to No one is not listed, and an agent on it runs on the nearest level', () => {
  // The read leaves out a No one level: Max is missing here.
  const withoutMax = offers.filter((entry) => entry.tier !== 'max')
  assert.equal(tierOptions(withoutMax, tWith).some((option) => option.model === 'max'), false)
  assert.equal(keptLevelNotice(withoutMax, 'max', 'max', tWith),
    'levelAccess.noLonger fallback=tiers.high.name level=tiers.max.name')
  const cards = capabilityOptions(withoutMax, tierOptions(withoutMax, tWith, 'max'))
  assert.equal(cards.find((card) => card.offer.tier === 'max')?.offer.displayName, 'Mistral Small 4',
    'the kept card runs on what a run would use')
})

test('a new agent starts on Medium, or the nearest level its creator may choose', () => {
  assert.equal(presetTier(offers), 'medium')
  assert.equal(presetTier(offers.map((entry) => ({ ...entry, selectable: entry.tier !== 'medium' }))), 'low')
  assert.equal(presetTier(offers.map((entry) => ({ ...entry, selectable: entry.tier === 'max' }))), 'max')
  assert.equal(presetTier(offers.map((entry) => ({ ...entry, selectable: false }))), null)
  assert.equal(onlyAdminLevels(offers.map((entry) => ({ ...entry, selectable: false }))), true)
  assert.equal(onlyAdminLevels(offers), false)
  assert.equal(onlyAdminLevels([]), false, 'no level at all is a different notice')
})

test('Thinking offers Quick one step down, Deep where it is set, and says what each does', () => {
  const ultra = { effort: 'xhigh' as const, tier: 'ultra' as const }
  const view = thinkingView(ultra, 'standard')
  assert.deepEqual(view.options.map((option) => [option.value, option.disabled]),
    [['quick', false], ['standard', false], ['deep', true]])
  assert.equal(thinkingHint(ultra, view, tWith, tWith),
    'thinking.standard.hint level=tiers.ultra.name thinking.deep.notOffered level=tiers.ultra.name')
  // Quick is never "thinking off": a level already at Low has none.
  const low = { deepEffort: 'medium' as const, effort: 'low' as const, tier: 'low' as const }
  assert.equal(thinkingView(low, 'standard').options[0]?.disabled, true)
  // Deep at the model's highest setting warns how long a task can take.
  const medium = { deepEffort: 'max' as const, effort: 'xhigh' as const, tier: 'medium' as const }
  assert.equal(thinkingHint(medium, thinkingView(medium, 'deep'), tWith, tWith),
    'thinking.deep.hint thinking.deep.hintLong')
  // A choice the level no longer offers falls back to Standard and says so.
  const fell = thinkingView(ultra, 'deep')
  assert.equal(fell.value, 'standard')
  assert.equal(fell.fellBack, 'deep')
  assert.equal(thinkingHint(ultra, fell, tWith, tWith),
    'thinking.fellBack choice=thinking.deep.name level=tiers.ultra.name thinking.standard.hint level=tiers.ultra.name')
})
