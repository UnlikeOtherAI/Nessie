import assert from 'node:assert/strict'
import test from 'node:test'

import {
  filterModelOptions,
  findModelOption,
  modelOptionKey,
  modelOptionLabel,
  modelOptionSubtitle,
  modelSelectionUpdate,
  orderModelOptionsForPicker,
  readTypedQuery,
} from '../src/components/features/agents/designer/model-options.js'
import { pickerRows } from '../src/components/features/agents/designer/model-picker-rows.js'

/** Echoes the key and its values, so a test sees which words and names a label asked for. */
const t = (key: string, values: Record<string, unknown> = {}): string =>
  [key, ...Object.entries(values).map(([name, value]) => `${name}=${String(value)}`)].join(' ')

const option = (
  overrides: Partial<Parameters<typeof modelOptionLabel>[0]>,
): Parameters<typeof modelOptionLabel>[0] => ({
  displayName: 'GPT-5 mini',
  model: 'gpt-5-mini',
  provider: 'openai',
  providerDisplayName: 'OpenAI',
  ...overrides,
})

test('a query matches on display name, model id, provider or description', () => {
  const options = [
    option({}),
    option({ displayName: 'Kimi K2', model: 'kimi-k2', provider: 'kimi', providerDisplayName: 'Kimi' }),
  ]

  assert.deepEqual(filterModelOptions(options, 'kimi').map((o) => o.model), ['kimi-k2'])
  assert.deepEqual(filterModelOptions(options, 'openai').map((o) => o.model), ['gpt-5-mini'])
  assert.deepEqual(filterModelOptions(options, 'gpt-5').map((o) => o.model), ['gpt-5-mini'])
})

test('every term must match, in any order', () => {
  const options = [
    option({}),
    option({ displayName: 'GPT-5', model: 'gpt-5' }),
  ]

  assert.deepEqual(filterModelOptions(options, 'mini openai').map((o) => o.model), ['gpt-5-mini'])
  assert.deepEqual(filterModelOptions(options, 'openai mini').map((o) => o.model), ['gpt-5-mini'])
  assert.deepEqual(filterModelOptions(options, 'openai kimi'), [])
})

test('a blank query keeps the catalogue order untouched', () => {
  const options = [option({}), option({ displayName: 'GPT-5', model: 'gpt-5' })]

  assert.deepEqual(filterModelOptions(options, '   '), options)
})

test('the subtitle carries the model id and description, falling back to the provider', () => {
  assert.equal(
    modelOptionSubtitle(option({ description: 'Fast chat model.' }), t),
    'gpt-5-mini — Fast chat model.',
  )
  assert.equal(modelOptionSubtitle(option({}), t), 'gpt-5-mini')
  assert.equal(
    modelOptionSubtitle(option({ displayName: 'gpt-5-mini' }), t),
    'OpenAI',
  )
})

test('a model resolves only when its provider matches too', () => {
  const options = [
    option({}),
    option({ displayName: 'Kimi K2', model: 'kimi-k2', provider: 'kimi', providerDisplayName: 'Kimi' }),
  ]

  assert.equal(findModelOption(options, 'kimi-k2', 'kimi'), options[1])
  // The Design Assistant naming a real model against the wrong provider is
  // still an unsaveable pair, so it resolves to nothing.
  assert.equal(findModelOption(options, 'kimi-k2', 'openai'), undefined)
  assert.equal(findModelOption(options, 'gpt-6', 'openai'), undefined)
  assert.equal(findModelOption([], 'gpt-5-mini', 'openai'), undefined)
})

test('two accounts at one provider are told apart by the subscription pointer', () => {
  // Both rows are (provider, model)-identical: one Kimi plan linked twice is
  // exactly the case the pair cannot express, and the pointer is the only
  // thing that distinguishes the row the person clicked.
  const work = option({
    accountLabel: 'work',
    displayName: 'Kimi for Coding',
    model: 'kimi-for-coding',
    modelSubscriptionId: '11111111-1111-4111-8111-111111111111',
    provider: 'subscription/kimi',
    providerDisplayName: 'Kimi for Coding',
    source: 'subscription',
  })
  const personal = option({
    ...work,
    accountLabel: 'personal',
    modelSubscriptionId: '22222222-2222-4222-8222-222222222222',
  })
  const options = [work, personal]

  assert.equal(
    findModelOption(options, 'kimi-for-coding', 'subscription/kimi', personal.modelSubscriptionId),
    personal,
  )
  assert.equal(
    findModelOption(options, 'kimi-for-coding', 'subscription/kimi', work.modelSubscriptionId),
    work,
  )
  // No pointer — the Design Assistant names a model, never an account — keeps
  // the long-standing behaviour of taking the first match.
  assert.equal(findModelOption(options, 'kimi-for-coding', 'subscription/kimi'), work)
  // An explicit account pointer never silently changes to another person's account.
  assert.equal(
    findModelOption(options, 'kimi-for-coding', 'subscription/kimi', 'deadbeef'),
    undefined,
  )
})

test('two own hosts with the same Ollama tag remain distinct selections', () => {
  const laptop = option({
    displayName: 'qwen3:8b',
    localInferenceHostId: '11111111-1111-4111-8111-111111111111',
    localManifestDigest: 'a'.repeat(64),
    model: 'qwen3:8b',
    provider: 'local/ollama',
    providerDisplayName: 'Local Ollama',
    source: 'local',
  })
  const desktop = option({
    ...laptop,
    localInferenceHostId: '22222222-2222-4222-8222-222222222222',
    localManifestDigest: 'b'.repeat(64),
  })
  const options = [laptop, desktop]

  assert.notEqual(modelOptionKey(laptop), modelOptionKey(desktop))
  assert.equal(
    findModelOption(options, 'qwen3:8b', 'local/ollama', undefined, desktop.localInferenceHostId, desktop.localManifestDigest),
    desktop,
  )
  assert.deepEqual(orderModelOptionsForPicker([option({}), desktop, laptop]), [desktop, laptop, option({})])
  assert.equal(findModelOption([laptop], laptop.model, laptop.provider,
    undefined, desktop.localInferenceHostId, desktop.localManifestDigest), undefined)
  assert.equal(findModelOption([laptop], laptop.model, laptop.provider,
    undefined, laptop.localInferenceHostId, desktop.localManifestDigest), undefined)
})

test('a personal ChatGPT selection leads its own plans and saves only its exact computer binding', () => {
  const personal = option({ source: 'personal_plan', provider: 'executor/chatgpt', providerDisplayName: 'ChatGPT',
    displayName: 'GPT-6.1 Sol', model: 'chatgpt:opaque-profile:gpt-6.1-sol',
    localInferenceHostId: '11111111-1111-4111-8111-111111111111', localManifestDigest: 'a'.repeat(64),
    inferenceSource: { kind: 'chatgpt', processing: 'openai_cloud', billingSource: 'personal_plan',
      profileId: '22222222-2222-4222-8222-222222222222', accountGeneration: 1, consentRevision: 1 } })
  const ledger = option({})
  assert.deepEqual(orderModelOptionsForPicker([ledger, personal]), [personal, ledger])
  assert.equal(modelOptionLabel(personal, t), 'GPT-6.1 Sol')
  assert.equal(modelOptionSubtitle(personal, t), 'ChatGPT')
  assert.deepEqual(modelSelectionUpdate(personal, 'new-personal-binding', 'old-binding'), {
    localInferenceBindingId: 'new-personal-binding',
  })
  assert.deepEqual(modelSelectionUpdate(personal, 'same-binding', 'same-binding'), {})
})

test('the field label repeats the model id only when it differs from the name', () => {
  assert.equal(modelOptionLabel(option({}), t), 'GPT-5 mini (gpt-5-mini)')
  assert.equal(modelOptionLabel(option({ displayName: 'gpt-5-mini' }), t), 'gpt-5-mini')
})

test('the picker leads with a person’s own subscriptions, order otherwise intact', () => {
  const ledgerFirst = option({})
  const ledgerSecond = option({ displayName: 'GPT-5', model: 'gpt-5' })
  const subFirst = option({
    displayName: 'GPT-5 Codex',
    model: 'gpt-5-codex',
    provider: 'subscription/openai_codex',
    providerDisplayName: 'ChatGPT Codex',
    source: 'subscription',
  })
  const subSecond = option({
    displayName: 'Grok 4',
    model: 'grok-4',
    provider: 'subscription/xai_grok',
    providerDisplayName: 'Grok (SuperGrok)',
    source: 'subscription',
  })

  assert.deepEqual(
    orderModelOptionsForPicker([ledgerFirst, subFirst, ledgerSecond, subSecond]),
    [subFirst, subSecond, ledgerFirst, ledgerSecond],
  )
  // An option from before personal subscriptions existed carries no source at
  // all, and is Ledger's.
  assert.deepEqual(
    orderModelOptionsForPicker([ledgerFirst, ledgerSecond]),
    [ledgerFirst, ledgerSecond],
  )
  assert.deepEqual(orderModelOptionsForPicker([]), [])
})

test('a search typed over the selected model reads as the search alone', () => {
  const shown = 'GPT-5 mini (gpt-5-mini)'

  // The common case: the caret sits at the end of the name already in the field.
  assert.equal(readTypedQuery(shown, `${shown}g`), 'g')
  assert.equal(readTypedQuery(shown, `${shown}grok`), 'grok')
  // A keystroke landing where the person clicked, mid-name.
  assert.equal(readTypedQuery(shown, 'GPT-5 mxini (gpt-5-mini)'), 'x')
  // Deleting is "clear this and show me everything", not a search for the rest.
  assert.equal(readTypedQuery(shown, shown.slice(0, -1)), '')
  assert.equal(readTypedQuery(shown, ''), '')
  // Nothing selected yet: the field holds the search and nothing else.
  assert.equal(readTypedQuery('', 'grok'), 'grok')
})

test('an effort edit preserves the active local binding without trying to activate it again', () => {
  const local = option({ source: 'local', provider: 'local/ollama', model: 'qwen' })
  const update = { effort: 'low', ...modelSelectionUpdate(local, 'active-binding', 'active-binding') }
  assert.deepEqual(update, { effort: 'low' })
})

test('a newly prepared local selection submits its exact binding for activation', () => {
  const local = option({ source: 'local', provider: 'local/ollama', model: 'qwen' })
  assert.deepEqual(modelSelectionUpdate(local, 'new-binding', 'active-binding'), {
    localInferenceBindingId: 'new-binding',
  })
  assert.deepEqual(modelSelectionUpdate(local, 'first-binding', undefined), {
    localInferenceBindingId: 'first-binding',
  })
})

test('switching away from local preserves the selected personal plan or explicitly selects team funding', () => {
  assert.deepEqual(modelSelectionUpdate(option({ modelSubscriptionId: 'plan-2' }), 'old-binding', 'old-binding'), {
    model: 'gpt-5-mini', provider: 'openai', modelSubscriptionId: 'plan-2',
  })
  assert.deepEqual(modelSelectionUpdate(option({}), 'old-binding', 'old-binding'), {
    model: 'gpt-5-mini', provider: 'openai', modelSubscriptionId: null,
  })
})

test('Claude Code on a computer is named for the engine and the computer, and says where prompts go', () => {
  const cli = option({ displayName: 'Claude Code', model: 'cli:claude-code', provider: 'local/ollama',
    providerDisplayName: 'Claude Code', source: 'local', localCliEngine: 'claude-code', localComputerLabel: 'Mac mini',
    localInferenceHostId: '00000000-0000-4000-8000-000000000001', localManifestDigest: 'a'.repeat(64) })
  assert.equal(modelOptionLabel(cli, t), 'cliEngine.onComputer engine=Claude Code computer=Mac mini')
  assert.equal(modelOptionSubtitle(cli, t), 'cliEngine.detail company=Anthropic')
  // The raw model id never reaches the person.
  assert.doesNotMatch(modelOptionLabel(cli, t), /cli:claude-code/)
  const signedOut = { ...cli, selectionDisabled: true }
  assert.equal(modelOptionSubtitle(signedOut, t), 'cliEngine.signedOut program=claude')
  // A signed-out engine stays among the person's own computers, not under "Current model".
  const rows = pickerRows([option({}), signedOut], null, null)
  assert.deepEqual(rows.map((row) => [row.lane, row.option.model]), [['local', 'cli:claude-code'], ['ledger', 'gpt-5-mini']])
})
