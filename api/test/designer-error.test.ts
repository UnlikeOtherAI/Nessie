import assert from 'node:assert/strict'
import test from 'node:test'

import { ProviderHttpError } from '@nessie/runtime'
import { designerErrorCodeFor } from '../src/services/designer.js'

test('designer SSE preserves the classified Ledger credit refusal as a typed code', () => {
  const refusal = new ProviderHttpError(
    'openai-compatible chat request failed with HTTP 402',
    { creditRefusal: 'ledger', providerCode: 'budget_exceeded', statusCode: 402 },
  )

  assert.equal(designerErrorCodeFor(refusal), 'CREDITS_EXHAUSTED')
})

test('designer does not treat an unrelated provider HTTP 402 as a credit exhaustion', () => {
  const refusal = new ProviderHttpError(
    'provider account cannot run this model',
    { providerCode: 'model_access_denied', statusCode: 402 },
  )

  assert.equal(designerErrorCodeFor(refusal), 'UNAVAILABLE')
})
