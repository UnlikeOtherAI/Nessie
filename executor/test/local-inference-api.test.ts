import assert from 'node:assert/strict'
import test from 'node:test'

import { signLocalInferenceEnvelope } from '@nessie/local-inference-host'

import { createLocalInferenceDaemonApi, LocalInferenceApiError } from '../src/local-inference-api.js'
import { localInferenceFailure } from '../src/local-inference-failure.js'
import { HOST_ID, ORG_ID, ATTEMPT_ID, machineKeys } from './fixtures/local-inference-host.js'

const request = () => {
  const frame = { attemptId: ATTEMPT_ID, data: 'e30', dispatchFence: 1, sequence: 1 }
  return { frame, envelope: signLocalInferenceEnvelope({
    body: frame, machinePrivateKey: machineKeys().privateKey,
    header: { connectionEpoch: '1', hostId: HOST_ID, organizationId: ORG_ID,
      protocolVersion: 1, purpose: 'frames', sentAt: new Date().toISOString(), sequence: 1 },
  }) }
}

test('an interrupted response body is ambiguous transport, not malformed JSON', async () => {
  const api = createLocalInferenceDaemonApi({ apiBaseUrl: 'https://nessie.test', fetchImpl: async () => {
    return new Response(new ReadableStream({ start(controller) {
      controller.error(new TypeError('private-url?token=secret', { cause: { code: 'UND_ERR_BODY_TIMEOUT' } }))
    } }))
  } })
  await assert.rejects(api.submitFrame(request()), (error: unknown) => error instanceof LocalInferenceApiError
    && error.code === 'LOCAL_INFERENCE_API_UNREACHABLE' && error.transportCode === 'UND_ERR_BODY_TIMEOUT')
})

test('malformed JSON and a response without an explicit ACK fail closed', async () => {
  for (const body of ['not-json', JSON.stringify({ data: {} }), JSON.stringify({ data: { acknowledged: false } })]) {
    const api = createLocalInferenceDaemonApi({ apiBaseUrl: 'https://nessie.test', fetchImpl: async () => new Response(body) })
    await assert.rejects(api.submitFrame(request()), (error: unknown) => error instanceof LocalInferenceApiError
      && error.code === 'LOCAL_INFERENCE_API_INVALID')
  }
})

test('the frame request timeout also bounds reading its response body', async () => {
  const api = createLocalInferenceDaemonApi({ apiBaseUrl: 'https://nessie.test', requestTimeoutMs: 10,
    fetchImpl: async (_url, input) => new Response(new ReadableStream({ start(controller) {
      input.signal?.addEventListener('abort', () => { controller.error(new DOMException('Aborted', 'AbortError')) })
    } })),
  })
  await assert.rejects(api.submitFrame(request()), (error: unknown) => error instanceof LocalInferenceApiError
    && error.code === 'LOCAL_INFERENCE_API_TIMEOUT')
})

test('attempt cancellation aborts an in-flight frame request without calling it a timeout', async () => {
  const controller = new AbortController()
  const api = createLocalInferenceDaemonApi({ apiBaseUrl: 'https://nessie.test', fetchImpl: async (_url, input) => {
    return new Promise<Response>((_resolve, reject) => {
      input.signal?.addEventListener('abort', () => { reject(new DOMException('Aborted', 'AbortError')) })
      controller.abort()
    })
  } })
  await assert.rejects(api.submitFrame(request(), controller.signal), (error: unknown) => (
    error instanceof LocalInferenceApiError
    && error.code === 'LOCAL_INFERENCE_API_CANCELLED'))
})

test('safe failure summaries omit unrecognized codes and all exception messages', () => {
  const failure = localInferenceFailure(new LocalInferenceApiError('token=secret', 503, 'private-url'))
  assert.deepEqual(failure, { category: 'relay', code: 'local_inference_delivery_failed', status: 503 })
  assert.deepEqual(localInferenceFailure(new Error('prompt and keys')), { category: 'host', code: 'local_inference_host_failed' })
})
