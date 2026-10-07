import assert from 'node:assert/strict'
import test from 'node:test'

import { ProviderInvocationError } from '@nessie/runtime'
import { callInferenceWithRetry } from './inference-retry.js'

test('a missing Ledger billing binding surfaces after one inference attempt without spending retries', async () => {
  let calls = 0
  const budget = { remaining: 6, total: 6 }
  const result = await callInferenceWithRetry([{ role: 'user', content: 'hello' }], async () => {
    calls += 1
    throw new Error('deepseek chat request failed with HTTP 503: Ledger reservation runtime key is unavailable for nessie')
  }, budget, 1000)
  assert.equal(calls, 1)
  assert.equal(budget.remaining, 6)
  assert.equal(result.finishReason, 'error')
  assert.match(result.outputText ?? '', /service administrator to repair/)
  assert.deepEqual(result.invocations, [])
})

test('Ledger credit exhaustion is thrown to failed-run terminalization, not returned as output', async () => {
  const refusal = new ProviderInvocationError(
    'openai-compatible chat request failed with HTTP 402',
    {
      finishReason: 'error',
      invocationId: 'invocation-402',
      latencyMs: 1,
      model: 'ledger-model',
      operationType: 'chat',
      provider: 'openai-compatible',
      requestId: 'request-402',
      usage: {},
    },
    undefined,
    { creditRefusal: 'ledger', providerCode: 'budget_exceeded', statusCode: 402 },
  )

  await assert.rejects(
    callInferenceWithRetry(
      [{ content: 'hello', role: 'user' }],
      async () => {
        throw refusal
      },
      { remaining: 6, total: 6 },
      1_000,
    ),
    (error) => error === refusal,
  )
})


test('an unknown root liability preserves the primary failure without retry or synthetic completion', async () => {
  const failure = Object.assign(new Error('provider rejected the actual request'),
    { statusCode: 400, rootInferenceUsageUnknown: true })
  let calls = 0
  await assert.rejects(callInferenceWithRetry([{ role: 'user', content: 'hello' }], async () => {
    calls += 1
    throw failure
  }, { remaining: 6, total: 6 }, 1000), error => error === failure)
  assert.equal(calls, 1)
})
