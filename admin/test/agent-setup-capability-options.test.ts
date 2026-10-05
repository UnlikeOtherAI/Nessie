import assert from 'node:assert/strict'
import test from 'node:test'

import {
  capabilityOptions,
  estimateShape,
  hasAnyEstimate,
  selectedCapability,
} from '../src/components/features/agents/setup/capability-options.js'
import type { EffectiveModelTier } from '../src/facades/inference-models/model-tiers.js'
import type { AgentModelOption } from '../src/lib/api-client.js'

/**
 * Simple setup's level cards as pure decisions
 * (docs/plans/2026-10-05-agent-setup-modes.md → "The level cards"): which
 * levels are offered, which card the form's model is, and which sentence an
 * estimate makes.
 */

const option = (overrides: Partial<AgentModelOption>): AgentModelOption => ({
  displayName: 'GPT-5 mini',
  model: 'gpt-5-mini',
  provider: 'openai',
  providerDisplayName: 'OpenAI',
  source: 'ledger',
  ...overrides,
})

const nano = option({ displayName: 'GPT-5 nano', model: 'gpt-5-nano' })
const mini = option({})
const sonnet = option({
  displayName: 'Claude Sonnet 5',
  model: 'claude-sonnet-5',
  provider: 'anthropic',
  providerDisplayName: 'Anthropic',
})
// A person's own plan on the same model name as a level: never that level.
const planNano = option({
  displayName: 'GPT-5 nano (ChatGPT Plus)',
  model: 'gpt-5-nano',
  modelSubscriptionId: '11111111-1111-4111-8111-111111111111',
  provider: 'openai',
  source: 'subscription',
})
// A model on this person's computer that shares a level's pair.
const localMini = option({
  localInferenceHostId: '22222222-2222-4222-8222-222222222222',
  source: 'local',
})

const tier = (level: number, model: string, provider: string, estimate: EffectiveModelTier['estimate'] = null) =>
  ({ estimate, label: null, level, model, provider }) as EffectiveModelTier

// Out of order on purpose: the cards are always cheapest first.
const ladder: EffectiveModelTier[] = [
  tier(3, 'claude-sonnet-5', 'anthropic', { replies: 150, tasks: 9 }),
  tier(1, 'gpt-5-nano', 'openai', { replies: 2500, tasks: 120 }),
  tier(2, 'gpt-5-mini', 'openai', null),
]

test('the cards are the ladder\'s levels whose model is offered here, cheapest first', () => {
  const choices = capabilityOptions(ladder, [sonnet, mini, nano])
  assert.deepEqual(choices.map((choice) => choice.tier.level), [1, 2, 3])
  // Choosing a card selects the picker's own option, not a copy of the tier.
  assert.equal(choices[0]?.option, nano)
  assert.equal(choices[2]?.option, sonnet)
})

test('a level whose model was switched off or withdrawn is not offered', () => {
  assert.deepEqual(capabilityOptions(ladder, [sonnet, nano]).map((choice) => choice.tier.level), [1, 3])
  assert.deepEqual(capabilityOptions(ladder, []), [])
  assert.deepEqual(capabilityOptions([], [sonnet, mini, nano]), [])
})

test('a level is never matched to a person\'s plan, a local model or a row they may not choose', () => {
  assert.deepEqual(capabilityOptions(ladder, [planNano, localMini]), [])
  const foreign = option({ ...nano, selectionDisabled: true })
  assert.deepEqual(capabilityOptions(ladder, [foreign]).map((choice) => choice.tier.level), [])
  // The organisation's own option still wins when both are listed.
  const choices = capabilityOptions(ladder, [planNano, nano, localMini, mini])
  assert.deepEqual(choices.map((choice) => [choice.tier.level, choice.option.source]), [[1, 'ledger'], [2, 'ledger']])
})

test('an option without a source is the organisation\'s own model', () => {
  const unsourced: AgentModelOption = { ...mini, source: undefined }
  assert.deepEqual(capabilityOptions(ladder, [unsourced]).map((choice) => choice.tier.level), [2])
})

test('the form\'s model is the card with its pair, and anything else is no card', () => {
  const choices = capabilityOptions(ladder, [sonnet, mini, nano])
  assert.equal(selectedCapability(choices, option({ ...mini }))?.tier.level, 2)
  assert.equal(selectedCapability(choices, null), null)
  // A model that is no level: the Custom card's case.
  assert.equal(selectedCapability(choices, option({ model: 'kimi-k2', provider: 'kimi' })), null)
  // A plan on a level's model name is still not that level.
  assert.equal(selectedCapability(choices, planNano), null)
  assert.equal(selectedCapability(choices, localMini), null)
})

test('an estimate reads as both figures, the one it has, or no line at all', () => {
  assert.equal(estimateShape({ replies: 400, tasks: 30 }), 'both')
  assert.equal(estimateShape({ replies: 400, tasks: null }), 'replies')
  assert.equal(estimateShape({ replies: null, tasks: 30 }), 'tasks')
  assert.equal(estimateShape({ replies: null, tasks: null }), null)
  assert.equal(estimateShape(null), null)
})

test('the footnote is owed only when some card prints an estimate', () => {
  assert.equal(hasAnyEstimate(capabilityOptions(ladder, [sonnet, mini, nano])), true)
  // Only the level without an estimate is offered here.
  assert.equal(hasAnyEstimate(capabilityOptions(ladder, [mini])), false)
  const blank = [tier(1, 'gpt-5-nano', 'openai', { replies: null, tasks: null })]
  assert.equal(hasAnyEstimate(capabilityOptions(blank, [nano])), false)
  assert.equal(hasAnyEstimate([]), false)
})
