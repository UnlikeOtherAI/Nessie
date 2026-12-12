import assert from 'node:assert/strict'
import test from 'node:test'

import { ContextManifestError } from '@deep/agent'
import { ProviderInvocationError, type InferenceResult } from '@nessie/runtime'
import { callInferenceWithRetry } from './inference-retry.js'

const noOverflow = async (): Promise<void> => { throw new Error('no overflow expected') }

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
    }, budget, noOverflow), error => error === failure)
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
  }, budget, noOverflow), error => error === refusal)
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
      noOverflow,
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
  }, { remaining: 6, total: 6 }, noOverflow), error => error === failure)
  assert.equal(calls, 1)
})

import { LocalInferenceDispatchError } from './execute/local-inference-dispatch.js'
test('provider and local failures keep their original error for key-only terminalization', async () => {
  for (const failure of [new Error('provider request failed with HTTP 403'),
    new LocalInferenceDispatchError('endpoint_protocol_error')]) {
    await assert.rejects(callInferenceWithRetry([{ content: 'hello', role: 'user' }],
      async () => { throw failure }, { remaining: 6, total: 6 }, noOverflow), error => error === failure)
  }
})

const answered = { invocations: [], model: 'test', outputText: 'done', provider: 'openai', requestId: 'r',
  toolCalls: [] } as unknown as InferenceResult

test('a provider overflow condenses through the caller and asks again, never trimming silently', async () => {
  const messages = [{ role: 'user' as const, content: 'x'.repeat(4_000) }, { role: 'user' as const, content: 'tail' }]
  let calls = 0
  let condensed = 0
  const result = await callInferenceWithRetry(messages, async () => {
    calls += 1
    if (calls === 1) throw new Error('This model maximum context length is 128000 tokens; reduce the length')
    return answered
  }, { remaining: 6, total: 6 }, async () => { condensed += 1 })
  assert.equal(result, answered)
  assert.equal(condensed, 1, 'the caller saved the log and plan and condensed with its note')
  assert.equal(messages.length, 2, 'the transcript was not trimmed here')
})

test('the pre-dispatch capacity check is an overflow: condense, then retry', async () => {
  let calls = 0
  let condensed = 0
  await callInferenceWithRetry([{ role: 'user', content: 'hello' }], async () => {
    calls += 1
    if (calls === 1) throw new ContextManifestError('capacity', 'Admitted context exceeds the selected model input allowance')
    return answered
  }, { remaining: 6, total: 6 }, async () => { condensed += 1 })
  assert.equal(condensed, 1)
  assert.equal(calls, 2)
})

test('credit exhaustion is rethrown, never condensed and retried as an overflow', async () => {
  const refusal = new ProviderInvocationError('openai-compatible chat request failed with HTTP 402: context too long', {
    finishReason: 'error', invocationId: 'i', latencyMs: 1, model: 'm', operationType: 'chat',
    provider: 'openai-compatible', requestId: 'r', usage: {},
  }, undefined, { creditRefusal: 'ledger', providerCode: 'budget_exceeded', statusCode: 402 })
  await assert.rejects(callInferenceWithRetry([{ role: 'user', content: 'hello' }],
    async () => { throw refusal }, { remaining: 6, total: 6 }, noOverflow), error => error === refusal)
})

test('a request that still does not fit after two condensations stops at the real window', async () => {
  let condensed = 0
  await assert.rejects(callInferenceWithRetry([{ role: 'user', content: 'hello' }], async () => {
    throw new Error('context length exceeded: maximum context')
  }, { remaining: 6, total: 6 }, async () => { condensed += 1 }), /Context overflow/)
  assert.equal(condensed, 2)
})
