import assert from 'node:assert/strict'
import test from 'node:test'

import {
  choosableModelOptions,
  filterPickerRows,
  pickerRowDetail,
  pickerRows,
  pickerValueLabel,
} from '../src/components/features/agents/designer/model-picker-rows.js'
import {
  draftFromSettings,
  draftProblem,
  draftValue,
  draftWrite,
  sameDraft,
} from '../src/components/features/model-tiers/model-tiers-draft.js'
import type { ModelTier, ModelTiersSettings } from '../src/facades/inference-models/model-tiers.js'
import type { AgentModelOption } from '../src/lib/api-client.js'

// The default names come from the catalogue; a stand-in that echoes the key
// keeps the assertions about which name is used, not how it is spelt.
const t = (key: string): string => key

const option = (overrides: Partial<AgentModelOption>): AgentModelOption => ({
  displayName: 'GPT-5 mini',
  model: 'gpt-5-mini',
  provider: 'openai',
  providerDisplayName: 'OpenAI',
  source: 'ledger',
  ...overrides,
})

const mini = option({})
const opus = option({ displayName: 'Claude Opus 5', model: 'claude-opus-5', provider: 'anthropic', providerDisplayName: 'Anthropic' })
const kimi = option({ displayName: 'Kimi K2', model: 'kimi-k2', provider: 'kimi', providerDisplayName: 'Kimi' })
const plan = option({
  displayName: 'GPT-5',
  model: 'gpt-5',
  modelSubscriptionId: '11111111-1111-4111-8111-111111111111',
  provider: 'openai-subscription',
  providerDisplayName: 'ChatGPT',
  source: 'subscription',
})

const tiers: ModelTier[] = [
  { label: null, level: 5, model: 'claude-opus-5', provider: 'anthropic' },
  { label: 'Everyday', level: 1, model: 'gpt-5-mini', provider: 'openai' },
]

test('without choices the picker lists every model, the person\'s own plan first', () => {
  const rows = pickerRows([mini, opus, plan], null, null)
  assert.deepEqual(rows.map((row) => [row.lane, row.option.model]), [
    ['subscription', 'gpt-5'],
    ['ledger', 'gpt-5-mini'],
    ['ledger', 'claude-opus-5'],
  ])
})

test('own plans lead the simple choices, whose Ledger order remains cheapest first', () => {
  const rows = pickerRows([opus, kimi, mini, plan], tiers, null)
  assert.deepEqual(rows.map((row) => [row.lane, row.option.model]), [
    ['subscription', 'gpt-5'],
    ['tier', 'gpt-5-mini'],
    ['tier', 'claude-opus-5'],
  ])
})

test('a choice whose model is not offered — switched off or withdrawn — is left out', () => {
  const rows = pickerRows([opus], tiers, null)
  assert.deepEqual(rows.map((row) => row.option.model), ['claude-opus-5'])
})

test('an agent already on a model outside the choices keeps it in the list', () => {
  const rows = pickerRows([opus, kimi, mini], tiers, kimi)
  assert.deepEqual(rows.map((row) => [row.lane, row.option.model]), [
    ['tier', 'gpt-5-mini'],
    ['tier', 'claude-opus-5'],
    ['current', 'kimi-k2'],
  ])
})

test('a choice is named by the administrator, else by its level, and always says its model', () => {
  const [everyday, premium] = pickerRows([opus, mini], tiers, null)
  assert.equal(pickerValueLabel(mini, tiers, t), 'Everyday')
  assert.equal(pickerValueLabel(opus, tiers, t), 'levels.5.name')
  assert.equal(pickerValueLabel(kimi, tiers, t), 'Kimi K2 (kimi-k2)')
  assert.ok(everyday && premium)
  assert.equal(pickerRowDetail(everyday, t), 'GPT-5 mini · OpenAI')
  assert.equal(pickerRowDetail(premium, t), 'Claude Opus 5 · Anthropic')
})

test('a search matches a choice by its own name as well as its model', () => {
  const rows = pickerRows([opus, mini], tiers, null)
  assert.deepEqual(filterPickerRows(rows, 'everyday', t).map((row) => row.option.model), ['gpt-5-mini'])
  assert.deepEqual(filterPickerRows(rows, 'opus', t).map((row) => row.option.model), ['claude-opus-5'])
  assert.deepEqual(filterPickerRows(rows, '  ', t), rows)
})

test('the Design Assistant is shown only what the picker offers', () => {
  assert.deepEqual(choosableModelOptions([opus, kimi, mini, plan], tiers).map((o) => o.model),
    ['gpt-5', 'gpt-5-mini', 'claude-opus-5'])
  assert.deepEqual(choosableModelOptions([opus, kimi], null).map((o) => o.model), ['claude-opus-5', 'kimi-k2'])
})

const settings = (overrides: Partial<ModelTiersSettings>): ModelTiersSettings => ({
  // What a scope would use with no row of its own: nothing above, unless a case says.
  above: { setAtScope: null, value: null },
  catalogueError: null,
  choices: [],
  own: { locked: false, value: null },
  resolved: { lockedAtScope: null, setAtScope: null, value: null },
  scope: 'organization',
  teamId: null,
  ...overrides,
})

const orgValue = { enabled: true, tiers: [{ label: null, level: 2, model: 'gpt-5-mini', provider: 'openai' }] }

test('an organisation drafts its own ladder, five levels whether set or not', () => {
  const draft = draftFromSettings(settings({ own: { locked: true, value: orgValue } }))
  assert.equal(draft.source, 'own')
  assert.equal(draft.locked, true)
  assert.equal(draft.levels.length, 5)
  assert.deepEqual(draft.levels[1], { label: '', pair: { model: 'gpt-5-mini', provider: 'openai' } })
  assert.deepEqual(draftValue(draft), orgValue)
  assert.deepEqual(draftWrite(draft, 'organization', undefined), { locked: true, scope: 'organization', value: orgValue })
})

test('a team that inherits starts its own ladder from the organisation\'s and clears its row to inherit', () => {
  const inherited = settings({
    resolved: { lockedAtScope: null, setAtScope: 'organization', value: orgValue },
    scope: 'team',
    teamId: '22222222-2222-4222-8222-222222222222',
  })
  const draft = draftFromSettings(inherited)
  assert.equal(draft.source, 'inherit')
  assert.deepEqual(draftWrite(draft, 'team', 'team-1'), { scope: 'team', teamId: 'team-1', value: null })
  const own = { ...draft, source: 'own' as const }
  assert.deepEqual(draftWrite(own, 'team', 'team-1'), { scope: 'team', teamId: 'team-1', value: orgValue })
  assert.equal(sameDraft(own, draft), false)
})

test('a blank name is the level\'s default, and turning choices on needs one model', () => {
  const draft = draftFromSettings(settings({}))
  const named = { ...draft, levels: draft.levels.map((level, index) => index === 0 ? { ...level, label: '  ' } : level) }
  assert.equal(sameDraft(named, draft), true)
  assert.equal(draftProblem({ ...draft, enabled: true }), 'needsOne')
  assert.equal(draftProblem(draft), null)
  const withModel = {
    ...draft,
    enabled: true,
    levels: draft.levels.map((level, index) => index === 2
      ? { label: ' Deep work ', pair: { model: 'claude-opus-5', provider: 'anthropic' } }
      : level),
  }
  assert.equal(draftProblem(withModel), null)
  assert.deepEqual(draftValue(withModel).tiers, [
    { label: 'Deep work', level: 3, model: 'claude-opus-5', provider: 'anthropic' },
  ])
})

 test('another supplier current selection is visible but never choosable', () => {
  const foreign = { ...plan, selectionDisabled: true }
  assert.deepEqual(choosableModelOptions([mini, foreign], null), [mini])
  assert.deepEqual(choosableModelOptions([mini, foreign], tiers), [mini])
  assert.equal(pickerRows([mini, foreign], null, foreign).at(-1)?.lane, 'current')
})

const writing = {
  id: '22222222-2222-4222-8222-222222222222', label: 'Writing and production',
  guidance: 'Write the finished piece.', model: 'claude-opus-5', provider: 'anthropic',
}
const switchedOff = { ...writing, id: '33333333-3333-4333-8333-333333333333', label: 'Kimi drafts', model: 'kimi-k2', provider: 'kimi' }

test('purpose profiles get their own section after a person\'s own models, only when their model is offered', () => {
  const rows = pickerRows([mini, opus, plan], null, null, [writing, switchedOff])
  assert.deepEqual(rows.map((row) => [row.lane, row.profile?.label ?? row.option.model]), [
    ['subscription', 'gpt-5'],
    ['profile', 'Writing and production'],
    ['ledger', 'gpt-5-mini'],
    ['ledger', 'claude-opus-5'],
  ])
  // With simple choices on, profiles still lead the organisation's choices.
  assert.deepEqual(pickerRows([mini, opus], tiers, null, [writing]).map((row) => row.lane), ['profile', 'tier', 'tier'])
})

test('a profile row reads as its name, its model and its note, and is found by any of them', () => {
  const [row] = pickerRows([opus], null, null, [writing])
  assert.equal(pickerRowDetail(row!, t), 'Claude Opus 5 · Anthropic — Write the finished piece.')
  assert.equal(filterPickerRows([row!], 'writing', t).length, 1)
  assert.equal(filterPickerRows([row!], 'finished', t).length, 1)
  // An agent stores its model: the one profile on it names the field, two sharing it do not.
  assert.equal(pickerValueLabel(opus, null, t, [writing]), 'Writing and production')
  assert.equal(pickerValueLabel(opus, null, t, [writing, { ...writing, id: 'x', label: 'Other' }]), 'Claude Opus 5 (claude-opus-5)')
  // A profile's model stays choosable when simple choices would otherwise hide it.
  assert.deepEqual(choosableModelOptions([kimi, mini], tiers, [{ ...switchedOff }]).map((option) => option.model), ['kimi-k2', 'gpt-5-mini'])
})
