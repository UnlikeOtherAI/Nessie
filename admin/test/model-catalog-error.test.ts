import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError } from '@nessie/client-core'

import { modelCatalogErrorWords } from '../src/components/features/agents/page/model-catalog-error.js'

// The model field under an agent's Settings and New agent: the model
// service's own refusals never reach a person as its infrastructure's name.

test('an unconfigured model service reads as what an administrator does about it', () => {
  const words = modelCatalogErrorWords(new ApiClientError(
    'Agent model selection requires a configured Ledger model URL.',
    'LEDGER_MODEL_CATALOG_UNCONFIGURED',
    503,
  ))
  assert.equal(words, 'AI models are not set up on this Nessie yet. An administrator connects them.')
  assert.doesNotMatch(words, /Ledger|URL/u)
})

test('a model service that cannot be reached or read says so in words', () => {
  for (const code of ['LEDGER_MODEL_CATALOG_REQUEST_FAILED', 'LEDGER_MODEL_CATALOG_INVALID_RESPONSE']) {
    assert.doesNotMatch(modelCatalogErrorWords(new ApiClientError('Ledger said no', code, 503)), /Ledger/u, code)
  }
})

test('any other failure keeps the ordinary form error', () => {
  assert.equal(modelCatalogErrorWords(undefined), 'AI models could not be loaded.')
  assert.equal(
    modelCatalogErrorWords(new ApiClientError('toString', 'toString', 500)),
    modelCatalogErrorWords(new ApiClientError('toString', 'SOMETHING_ELSE', 500)),
    'an inherited name is not a known refusal',
  )
})
