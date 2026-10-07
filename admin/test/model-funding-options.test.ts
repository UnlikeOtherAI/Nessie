import assert from 'node:assert/strict'
import test from 'node:test'
import { modelFundingOptions } from '../src/components/features/agents/designer/model-funding-options.js'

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

test('a reader cannot revoke another supplier or gain unrelated cloud model choices', () => {
  const options = modelFundingOptions([sharedDefault, current], builtIn, { ...funding, canRevoke: false })
  assert.equal(options.at(-1)?.selectionDisabled, true)
  const shared = { ...builtIn, model: sharedDefault.model, provider: sharedDefault.provider, systemManaged: false }
  assert.equal(modelFundingOptions([sharedDefault], shared, funding)[0]?.selectionDisabled, true)
})
