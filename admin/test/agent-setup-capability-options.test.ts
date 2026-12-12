import assert from 'node:assert/strict'
import test from 'node:test'

import type { ModelTierOffer } from '@nessie/schemas'

import {
  capabilityOptions,
  hasAnyEstimate,
  selectedCapability,
} from '../src/components/features/agents/setup/capability-options.js'
import { tierOptions } from '../src/components/features/model-tiers/tier-options.js'
import type { AgentModelOption } from '../src/lib/api-client.js'

/**
 * Simple setup's level cards as pure decisions
 * (docs/plans/2026-10-05-agent-setup-modes.md → "The level cards"): which
 * levels are offered, which card the form's model is, and when the estimate
 * footnote is owed. How an estimate reads is `model-tiers-estimate-copy`'s.
 */

const t = (key: string): string => key

const offer = (
  tier: ModelTierOffer['tier'], model: string, estimate: ModelTierOffer['estimate'] = null,
): ModelTierOffer => ({
  displayName: model, effort: 'medium', estimate, model, provider: 'openai', providerDisplayName: 'OpenAI', tier,
})

// The server answers in ladder order: lowest first.
const offers: ModelTierOffer[] = [
  offer('low', 'gpt-5-nano', { replies: 2500, tasks: 120 }),
  offer('medium', 'gpt-5-mini'),
  offer('high', 'gpt-5-mini', { replies: 150, tasks: 9 }),
]
const options = tierOptions(offers, t)

// A person's own plan on a model a level also runs on: never that level.
const planNano: AgentModelOption = {
  displayName: 'GPT-5 nano (ChatGPT Plus)',
  model: 'gpt-5-nano',
  modelSubscriptionId: '11111111-1111-4111-8111-111111111111',
  provider: 'openai',
  providerDisplayName: 'ChatGPT',
  source: 'subscription',
}

test('the cards are the levels the team is offered, lowest first, each selecting its own option', () => {
  const choices = capabilityOptions(offers, [planNano, ...options])
  assert.deepEqual(choices.map((choice) => choice.offer.tier), ['low', 'medium', 'high'])
  // Choosing a card selects the picker's own option for the level.
  assert.equal(choices[0]?.option, options[0])
  assert.equal(choices[2]?.option, options[2])
})

test('a level the form does not carry, or may not choose, is no card', () => {
  assert.deepEqual(capabilityOptions(offers, [options[0]!, options[2]!]).map((choice) => choice.offer.tier), ['low', 'high'])
  assert.deepEqual(capabilityOptions(offers, []), [])
  assert.deepEqual(capabilityOptions([], options), [])
  const fixed = options.map((option) => ({ ...option, selectionDisabled: true }))
  assert.deepEqual(capabilityOptions(offers, fixed), [])
})

test('a level is never matched to a person\'s plan on the same model', () => {
  assert.deepEqual(capabilityOptions(offers, [planNano]), [])
})

test('the form\'s selection is the card for its level, and a person\'s own model is no card', () => {
  const choices = capabilityOptions(offers, options)
  assert.equal(selectedCapability(choices, options[1]!)?.offer.tier, 'medium')
  // Two levels on one model are still two cards.
  assert.equal(selectedCapability(choices, options[2]!)?.offer.tier, 'high')
  assert.equal(selectedCapability(choices, null), null)
  assert.equal(selectedCapability(choices, planNano), null, 'the Custom card\'s case')
})

test('the footnote is owed only when some card prints an estimate', () => {
  assert.equal(hasAnyEstimate(capabilityOptions(offers, options)), true)
  // Only the level without an estimate is offered here.
  assert.equal(hasAnyEstimate(capabilityOptions(offers, [options[1]!])), false)
  const blank = [offer('low', 'gpt-5-nano', { replies: null, tasks: null })]
  assert.equal(hasAnyEstimate(capabilityOptions(blank, tierOptions(blank, t))), false)
  assert.equal(hasAnyEstimate([]), false)
})
