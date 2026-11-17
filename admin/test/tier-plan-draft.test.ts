import assert from 'node:assert/strict'
import test from 'node:test'

import { hostingRegionOf, type ModelTierPlan, type ModelTierPlanChoice } from '@nessie/schemas'

import {
  filterCatalogue,
  modelId,
  modelUses,
  pageOf,
} from '../src/components/features/model-tiers/tier-plan-catalogue.js'
import {
  assignedCounts,
  deepChoices,
  draftFromPlan,
  planDraftProblem,
  planFromDraft,
  samePlanDraft,
  withStandard,
  withTier,
} from '../src/components/features/model-tiers/tier-plan-draft.js'

const bedrock = (tier: ModelTierPlan['ladders']['eu'][number]['tier'], model: string) =>
  ({ deepEffort: 'xhigh' as const, effort: 'high' as const, model, provider: 'bedrock-eu', tier })
const plan: ModelTierPlan = {
  creditsPerUsd: 1300,
  ladders: {
    eu: [
      bedrock('low', 'claude-haiku-5-5'), bedrock('medium', 'claude-haiku-5-5'), bedrock('high', 'mistral-small-2603'),
      bedrock('xhigh', 'mistral-large-4-0'), bedrock('max', 'mistral-large-4-0'),
      // Deep is not offered on Ultra.
      { effort: 'max', model: 'mistral-large-4-0', provider: 'bedrock-eu', tier: 'ultra' },
    ],
    global: [],
    us: [{ effort: 'high', model: 'gpt-5', provider: 'openai-us', tier: 'max' }],
  },
  referenceCredits: 1000,
}

test('a plan is edited as six levels per place and saves back as what it was', () => {
  const draft = draftFromPlan(plan)
  assert.equal(draft.ladders.eu.length, 6)
  assert.equal(draft.ladders.us.length, 6)
  assert.deepEqual(draft.ladders.us.map((tier) => tier.pair?.model ?? null), [null, null, null, null, 'gpt-5', null])
  assert.deepEqual(draft.ladders.global.map((tier) => tier.pair), [null, null, null, null, null, null])
  assert.deepEqual(assignedCounts(draft), { eu: 6, global: 0, us: 1 })
  assert.deepEqual(draft.ladders.eu.map((tier) => tier.deepEffort), ['xhigh', 'xhigh', 'xhigh', 'xhigh', 'xhigh', null])
  assert.equal(draft.referenceCredits, '1000')
  assert.equal(draft.creditsPerUsd, '1300')
  assert.deepEqual(planFromDraft(draft), plan, 'only a level with a model is on a ladder')
})

test('one level of one place is changed without touching another', () => {
  const draft = draftFromPlan(plan)
  const next = withTier(draft, 'global', 'low', {
    deepEffort: null, effort: 'none', pair: { model: 'deepseek-v4-flash', provider: 'deepseek' },
  })
  assert.deepEqual(planFromDraft(next).ladders.global,
    [{ effort: 'none', model: 'deepseek-v4-flash', provider: 'deepseek', tier: 'low' }])
  assert.deepEqual(planFromDraft(next).ladders.eu, plan.ladders.eu)
  assert.equal(samePlanDraft(draft, next), false)
  // Taking the model off again is the plan it was: the effort of a level with no model is not saved.
  const removed = withTier(next, 'global', 'low', { deepEffort: 'max', effort: 'max', pair: null })
  assert.equal(samePlanDraft(draft, removed), true)
})

test('Deep stays above Standard, and is not offered at the top', () => {
  const tier = { deepEffort: 'xhigh' as const, effort: 'high' as const, pair: { model: 'm', provider: 'p' } }
  assert.deepEqual(deepChoices('high'), ['xhigh', 'max'])
  assert.deepEqual(deepChoices('max'), [])
  assert.deepEqual(withStandard(tier, 'medium'), { ...tier, effort: 'medium' }, 'Deep is still above it')
  assert.deepEqual(withStandard(tier, 'xhigh'), { ...tier, deepEffort: 'max', effort: 'xhigh' })
  assert.deepEqual(withStandard(tier, 'max'), { ...tier, deepEffort: null, effort: 'max' })
  assert.deepEqual(withStandard({ ...tier, deepEffort: null }, 'low'), { ...tier, deepEffort: null, effort: 'low' })
  const saved = planFromDraft(withTier(draftFromPlan(plan), 'us', 'max', { ...tier, effort: 'high' }))
  assert.deepEqual(saved.ladders.us, [{ deepEffort: 'xhigh', effort: 'high', model: 'm', provider: 'p', tier: 'max' }])
})

test('the two numbers are held until they are numbers the server takes', () => {
  const draft = draftFromPlan(plan)
  assert.equal(planDraftProblem(draft), null)
  assert.equal(planDraftProblem({ ...draft, referenceCredits: '12' }), 'reference')
  assert.equal(planDraftProblem({ ...draft, referenceCredits: 'lots' }), 'reference')
  assert.equal(planDraftProblem({ ...draft, creditsPerUsd: '0' }), 'rate')
  assert.equal(planDraftProblem({ ...draft, creditsPerUsd: '13.5' }), 'rate')
  // Blank means this installation does not charge credits.
  assert.equal(planDraftProblem({ ...draft, creditsPerUsd: ' ' }), null)
  assert.equal(planFromDraft({ ...draft, creditsPerUsd: '' }).creditsPerUsd, null)
})

const choice = (
  provider: string, providerDisplayName: string, model: string, displayName: string,
): ModelTierPlanChoice => ({
  displayName, hostingRegion: hostingRegionOf(provider), model, provider, providerDisplayName,
})
const choices = [
  choice('bedrock-eu', 'Amazon Bedrock', 'mistral-large-4-0', 'Mistral Large 4'),
  choice('bedrock-eu', 'Amazon Bedrock', 'mistral-small-2603', 'Mistral Small 4'),
  choice('openai-us', 'OpenAI', 'gpt-5', 'GPT-5'),
  choice('deepseek', 'DeepSeek', 'deepseek-v4-flash', 'DeepSeek V4 Flash'),
]

test('a model says which levels it answers for, in every place', () => {
  const draft = draftFromPlan(plan)
  assert.deepEqual(modelUses(draft, choices[0]!), [
    { residency: 'eu', tier: 'xhigh' }, { residency: 'eu', tier: 'max' }, { residency: 'eu', tier: 'ultra' },
  ])
  assert.deepEqual(modelUses(draft, choices[2]!), [{ residency: 'us', tier: 'max' }])
  assert.deepEqual(modelUses(draft, choices[3]!), [], 'a model no level uses says nothing')
  assert.equal(modelId(choices[2]!), 'openai-us/gpt-5')
})

test('a search matches a model by its name, its id or its provider, every term', () => {
  assert.deepEqual(filterCatalogue(choices, 'mistral small').map((entry) => entry.model), ['mistral-small-2603'])
  assert.deepEqual(filterCatalogue(choices, 'OPENAI').map((entry) => entry.model), ['gpt-5'])
  assert.deepEqual(filterCatalogue(choices, 'bedrock large').map((entry) => entry.model), ['mistral-large-4-0'])
  assert.deepEqual(filterCatalogue(choices, 'v4-flash').map((entry) => entry.model), ['deepseek-v4-flash'])
  assert.equal(filterCatalogue(choices, '  ').length, choices.length)
  assert.deepEqual(filterCatalogue(choices, 'nothing like this'), [])
})

test('a list held in the browser is paged, and never past its last page', () => {
  const rows = Array.from({ length: 7 }, (_, index) => index)
  assert.deepEqual(pageOf(rows, 0, 3), { end: 3, page: 0, pageCount: 3, rows: [0, 1, 2], start: 1, total: 7 })
  assert.deepEqual(pageOf(rows, 2, 3), { end: 7, page: 2, pageCount: 3, rows: [6], start: 7, total: 7 })
  // A page the search has since emptied falls back to the last one there is.
  assert.equal(pageOf(rows, 9, 3).page, 2)
  assert.deepEqual(pageOf([], 4, 25), { end: 0, page: 0, pageCount: 1, rows: [], start: 0, total: 0 })
})
