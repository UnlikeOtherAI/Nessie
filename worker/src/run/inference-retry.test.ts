import assert from 'node:assert/strict'
import test from 'node:test'

import { ProviderInvocationError } from '@nessie/runtime'
import { callInferenceWithRetry } from './inference-retry.js'

test('known Ledger billing refusals fail after one inference attempt without spending retries', async () => {
  for (const detail of [
    'Ledger reservation runtime key is unavailable for nessie',
    'DeepSeek paid dispatch requires current verified tariff and bounded text-chat evidence',
    'UOA requires a provable prepaid cost bound',
  ]) {
    let calls = 0
    const budget = { remaining: 6, total: 6 }
    const failure = new Error(`deepseek chat request failed with HTTP 503: ${detail}`)
    await assert.rejects(callInferenceWithRetry([{ role: 'user', content: 'hello' }], async () => {
      calls += 1
      throw failure
    }, budget, 1000), error => error === failure)
    assert.equal(calls, 1)
    assert.equal(budget.remaining, 6)
  }
})

test('typed Ledger no-key 503 fails before retry without spending retry budget', async () => {
  const refusal = new ProviderInvocationError(
    'openai-compatible chat request failed with HTTP 503',
    {
      invocationId: 'invocation-no-key', latencyMs: 1, model: 'deepseek-v4-flash',
      operationType: 'chat', provider: 'openai-compatible', requestId: 'request-no-key', usage: {},
    },
    undefined,
    { providerCode: 'ledger_upstream_key_unavailable', statusCode: 503 },
  )
  let calls = 0
  const budget = { remaining: 6, total: 6 }
  await assert.rejects(callInferenceWithRetry([{ role: 'user', content: 'hello' }], async () => {
    calls += 1
    throw refusal
  }, budget, 1000), error => error === refusal)
  assert.equal(calls, 1)
  assert.equal(budget.remaining, 6)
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


test('an accepted personal attempt with an unknown outcome is not sent to the computer again', async () => {
  // Without the mark this overloaded failure would be retried after a backoff.
  const failure = Object.assign(new Error('service unavailable while the computer answered'),
    { rootInferenceUsageUnknown: true })
  let calls = 0
  await assert.rejects(callInferenceWithRetry([{ role: 'user', content: 'hello' }], async () => {
    calls += 1
    throw failure
  }, { remaining: 6, total: 6 }, 1000), error => error === failure)
  assert.equal(calls, 1)
})

import { LocalInferenceDispatchError } from './execute/local-inference-dispatch.js'
test('provider and local failures keep their original error for key-only terminalization', async () => {
  for (const failure of [new Error('provider request failed with HTTP 403'),
    new LocalInferenceDispatchError('endpoint_protocol_error')]) {
    await assert.rejects(callInferenceWithRetry([{ content: 'hello', role: 'user' }],
      async () => { throw failure }, { remaining: 6, total: 6 }, 1000), error => error === failure)
  }
})
