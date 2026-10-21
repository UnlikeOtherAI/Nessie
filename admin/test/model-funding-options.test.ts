import assert from 'node:assert/strict'
import test from 'node:test'
import {
  isSharedDefaultChoice, modelFundingOptions,
} from '../src/components/features/agents/designer/model-funding-options.js'

const sharedDefault = { model: 'meta/muse-spark-1.3-contributor', provider: 'openrouter',
  displayName: 'meta/muse-spark-1.3-contributor', providerDisplayName: 'openrouter', source: 'ledger' as const }
const current = { model: 'kimi-for-coding', provider: 'subscription/kimi', displayName: 'Kimi for Coding',
  providerDisplayName: 'Kimi', source: 'subscription' as const, selectionDisabled: true }
const builtIn = { model: undefined, provider: undefined, systemManaged: true }
const funding = { current, sharedDefault, version: null, canRevoke: true, options: [] }

test('an obsolete personal model cannot hide the inherited built-in reset choice', () => {
  const options = modelFundingOptions([current], builtIn, funding)
  assert.equal(options.length, 2)
  assert.deepEqual(options[1], { ...sharedDefault, selectionDisabled: false })
})

test('the built-in default remains displayed after revocation without needing a matching catalog row', () => {
  assert.deepEqual(modelFundingOptions([], builtIn, { ...funding, current: null, canRevoke: false }), [
    { ...sharedDefault, selectionDisabled: false },
  ])
})

test('a reader cannot revoke another supplier, and a shared agent gains no cloud model choices', () => {
  const options = modelFundingOptions([sharedDefault, current], builtIn, { ...funding, canRevoke: false })
  assert.equal(options.at(-1)?.selectionDisabled, true)
  const shared = { ...builtIn, model: sharedDefault.model, provider: sharedDefault.provider, systemManaged: false }
  const glm = { ...sharedDefault, model: 'glm-5.2', provider: 'alibaba' }
  assert.deepEqual(modelFundingOptions([sharedDefault, glm], shared, funding),
    [{ ...sharedDefault, selectionDisabled: true }])
})

test('a built-in offers personal plans, the person’s own computers and every Ledger model the team allows', () => {
  const glm = { model: 'glm-5.2', provider: 'alibaba', displayName: 'Glm 5.2',
    providerDisplayName: 'Alibaba Cloud Model Studio', source: 'ledger' as const }
  const local = { model: 'gemma4:26b', provider: 'local/ollama', displayName: 'gemma4:26b',
    providerDisplayName: 'Ollama', source: 'local' as const }
  const plan = { ...current, selectionDisabled: false, modelSubscriptionId: '11111111-1111-4111-8111-111111111111' }
  const options = modelFundingOptions([local, glm, plan], builtIn, { ...funding, current: null, canRevoke: false })
  assert.deepEqual(options.map((option) => option.model),
    ['kimi-for-coding', 'gemma4:26b', 'glm-5.2', sharedDefault.model])
})

test('the shared model is listed once when the team also allows it, and choosing it clears the private choice', () => {
  const ledgerShared = { ...sharedDefault, displayName: 'Muse Spark' }
  const options = modelFundingOptions([ledgerShared], builtIn, { ...funding, current: null })
  assert.deepEqual(options, [{ ...ledgerShared, selectionDisabled: false }])
  assert.equal(isSharedDefaultChoice(ledgerShared, funding), true)
  assert.equal(isSharedDefaultChoice({ ...ledgerShared, model: 'glm-5.2' }, funding), false)
  assert.equal(isSharedDefaultChoice({ ...ledgerShared, modelSubscriptionId: 'plan' }, funding), false)
})

test('a built-in can use the owner’s ChatGPT computer binding without treating it as a shared reset', () => {
  const chatgpt = { model: 'chatgpt:opaque-profile:gpt-6.1-sol', provider: 'executor/chatgpt',
    displayName: 'GPT-6.1 Sol', providerDisplayName: 'ChatGPT', source: 'personal_plan' as const,
    localInferenceHostId: '11111111-1111-4111-8111-111111111111', localManifestDigest: 'a'.repeat(64) }
  const options = modelFundingOptions([chatgpt], builtIn, funding)
  assert.equal(options[0], chatgpt)
  assert.equal(isSharedDefaultChoice(chatgpt, { ...funding, sharedDefault: chatgpt }), false)
})
