import assert from 'node:assert/strict'
import test from 'node:test'

import { createLocalInferenceDaemonApi, LocalInferenceApiError } from '../src/local-inference-api.js'
import { localInferenceFailure } from '../src/local-inference-failure.js'
import { HOST_ID } from './fixtures/local-inference-host.js'

test('an interrupted response body is ambiguous transport, not malformed JSON', async () => {
  const api = createLocalInferenceDaemonApi({ apiBaseUrl: 'https://nessie.test', fetchImpl: async () => {
    return new Response(new ReadableStream({ start(controller) {
      controller.error(new TypeError('private-url?token=secret', { cause: { code: 'UND_ERR_BODY_TIMEOUT' } }))
    } }))
  } })
  await assert.rejects(api.issueChallenge({ hostId: HOST_ID }), (error: unknown) => (
    error instanceof LocalInferenceApiError
    && error.code === 'LOCAL_INFERENCE_API_UNREACHABLE' && error.transportCode === 'UND_ERR_BODY_TIMEOUT'))
})

test('malformed JSON and a response without data fail closed', async () => {
  for (const body of ['not-json', JSON.stringify({ result: {} })]) {
    const api = createLocalInferenceDaemonApi({ apiBaseUrl: 'https://nessie.test', fetchImpl: async () => new Response(body) })
    await assert.rejects(api.issueChallenge({ hostId: HOST_ID }), (error: unknown) => (
      error instanceof LocalInferenceApiError
      && error.code === 'LOCAL_INFERENCE_API_INVALID'))
  }
})

test('the request timeout also bounds reading its response body', async () => {
  const api = createLocalInferenceDaemonApi({ apiBaseUrl: 'https://nessie.test', requestTimeoutMs: 10,
    fetchImpl: async (_url, input) => new Response(new ReadableStream({ start(controller) {
      input.signal?.addEventListener('abort', () => { controller.error(new DOMException('Aborted', 'AbortError')) })
    } })),
  })
  await assert.rejects(api.issueChallenge({ hostId: HOST_ID }), (error: unknown) => (
    error instanceof LocalInferenceApiError
    && error.code === 'LOCAL_INFERENCE_API_TIMEOUT'))
})

test('safe failure summaries omit unrecognized codes and all exception messages', () => {
  const failure = localInferenceFailure(new LocalInferenceApiError('token=secret', 503, 'private-url'))
  assert.deepEqual(failure, { category: 'relay', code: 'local_inference_delivery_failed', status: 503 })
  assert.deepEqual(localInferenceFailure(new Error('prompt and keys')), { category: 'host', code: 'local_inference_host_failed' })
})
