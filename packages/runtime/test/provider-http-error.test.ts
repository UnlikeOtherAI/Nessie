import assert from 'node:assert/strict'
import test from 'node:test'

import { createOpenAiLikeConnector } from '../src/inference/connectors/openai.js'
import { providerHttpError, retryAfterMsFromHeader } from '../src/inference/connectors/connector-invocations.js'
import {
  isCreditsExhaustedError,
  ProviderHttpError,
  ProviderInvocationError,
  providerFailureDetails,
} from '../src/inference/types.js'
import { beforeEach as beforeInferenceTest } from 'node:test'
import { mockInferenceTransport } from './mock-inference-transport.js'

// Provider requests travel on the inference transport; this file stands its
// fake provider in for `globalThis.fetch`.
beforeInferenceTest(mockInferenceTransport)

test('an OpenAI-compatible Ledger 402 budget_exceeded response survives as typed invocation data', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response(
    JSON.stringify({ error: { code: 'budget_exceeded', message: 'balance empty' } }),
    { status: 402 },
  )) as typeof fetch

  try {
    const connector = createOpenAiLikeConnector('openai-compatible', {
      apiKey: 'ledger-key',
      baseUrl: 'https://ledger.unlikeotherai.com/v1/openai',
      provider: 'openai-compatible',
    })
    await assert.rejects(
      connector.invoke({
        messages: [{ content: 'hello', role: 'user' }],
        model: 'ledger-model',
        requestId: 'request-402',
      }),
      (error: unknown) => {
        assert.ok(error instanceof ProviderInvocationError)
        assert.equal(error.statusCode, 402)
        assert.equal(error.providerCode, 'budget_exceeded')
        assert.equal(error.creditRefusal, 'ledger')
        assert.equal(isCreditsExhaustedError(error), true)
        assert.match(error.message, /balance empty/)
        return true
      },
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('a direct provider 402 is typed but is not labeled as team-credit exhaustion', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response(
    JSON.stringify({ error: { message: 'provider account needs payment' } }),
    { status: 402 },
  )) as typeof fetch

  try {
    const connector = createOpenAiLikeConnector('openai', {
      apiKey: 'provider-key',
      baseUrl: 'https://api.openai.com/v1',
      provider: 'openai',
    })
    await assert.rejects(
      connector.invoke({
        messages: [{ content: 'hello', role: 'user' }],
        model: 'provider-model',
        requestId: 'request-provider-402',
      }),
      (error: unknown) => {
        assert.ok(error instanceof ProviderInvocationError)
        assert.equal(error.statusCode, 402)
        assert.equal(error.creditRefusal, undefined)
        assert.equal(isCreditsExhaustedError(error), false)
        assert.match(error.message, /provider account needs payment/)
        return true
      },
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('Ledger no-key 503 retains its code without becoming a team-credit refusal', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response(
    JSON.stringify({ error: { code: 'ledger_upstream_key_unavailable', message: 'No usable upstream key configured' } }),
    { status: 503 },
  )) as typeof fetch

  try {
    const connector = createOpenAiLikeConnector('openai-compatible', {
      apiKey: 'ledger-key',
      baseUrl: 'https://ledger.unlikeotherai.com/v1/deepseek',
      provider: 'openai-compatible',
    })
    await assert.rejects(connector.invoke({
      messages: [{ content: 'hello', role: 'user' }],
      model: 'deepseek-v4-flash',
      requestId: 'request-no-key',
    }), (error: unknown) => {
      assert.ok(error instanceof ProviderInvocationError)
      assert.equal(error.statusCode, 503)
      assert.equal(error.providerCode, 'ledger_upstream_key_unavailable')
      assert.equal(error.creditRefusal, undefined)
      assert.equal(isCreditsExhaustedError(error), false)
      return true
    })
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('providerHttpError prefers a structured message and redacts credential-shaped values', async () => {
  const response = new Response(
    JSON.stringify({
      error: {
        message: 'Invalid model: gpt-5-codex. Authorization: Bearer sk-live1234567890abcdef',
      },
    }),
    { status: 400 },
  )
  const error = await providerHttpError({ operation: 'chat', provider: 'codex-subscription', response })
  assert.ok(error instanceof ProviderHttpError)
  assert.equal(error.statusCode, 400)
  assert.match(error.message, /Invalid model: gpt-5-codex/)
  assert.doesNotMatch(error.message, /sk-live1234567890abcdef/)
  assert.match(error.message, /\[redacted\]/)
})

test('providerHttpError falls back to a redacted raw body snippet', async () => {
  const response = new Response('invalid request: api_key=super-secret-key-12345', { status: 400 })
  const error = await providerHttpError({ operation: 'chat', provider: 'openai', response })
  assert.ok(error instanceof ProviderHttpError)
  assert.match(error.message, /invalid request/)
  assert.doesNotMatch(error.message, /super-secret-key-12345/)
  assert.match(error.message, /\[redacted\]/)
})

test('a provider\'s Retry-After travels with its error, as seconds or a date', async () => {
  const busy = await providerHttpError({ operation: 'chat', provider: 'deepseek',
    response: new Response('slow down', { status: 429, headers: { 'Retry-After': '120' } }) })
  assert.equal(busy.retryAfterMs, 120_000)
  assert.equal(providerFailureDetails(busy)?.retryAfterMs, 120_000)
  const plain = await providerHttpError({ operation: 'chat', provider: 'deepseek',
    response: new Response('bad request', { status: 500 }) })
  assert.equal(plain.retryAfterMs, undefined)
  assert.equal('retryAfterMs' in (providerFailureDetails(plain) ?? {}), false)
  const now = Date.parse('2026-12-08T12:00:00Z')
  assert.equal(retryAfterMsFromHeader('Tue, 08 Dec 2026 12:05:00 GMT', now), 300_000)
  assert.equal(retryAfterMsFromHeader('later', now), undefined)
})
