import assert from 'node:assert/strict'
import test from 'node:test'
import { createInferenceService } from '../src/inference/service.js'
import { beforeEach as beforeInferenceTest } from 'node:test'
import { mockInferenceTransport } from './mock-inference-transport.js'

// Provider requests travel on the inference transport; this file stands its
// fake provider in for `globalThis.fetch`.
beforeInferenceTest(mockInferenceTransport)

for (const streaming of [false, true]) {
  test(`inference service forwards cancellation to the ${streaming ? 'streamed' : 'nonstreamed'} provider call`, async () => {
    const originalFetch = globalThis.fetch
    const reached = Promise.withResolvers<AbortSignal | null | undefined>()
    const wire = Promise.withResolvers<Response>()
    const controller = new AbortController()
    globalThis.fetch = async (_url, init) => {
      reached.resolve(init?.signal)
      init?.signal?.addEventListener('abort', () => wire.reject(new DOMException('Aborted', 'AbortError')))
      return wire.promise
    }
    const service = createInferenceService({ provider: 'openai', apiKey: 'fixture', modelName: 'fixture' })
    const request = { messages: [{ role: 'user' as const, content: 'hello' }], signal: controller.signal }
    const pending = streaming ? service.stream!(request).next() : service.run(request)
    const rejected = assert.rejects(pending, /aborted/i)
    try {
      assert.equal(await reached.promise, controller.signal)
      controller.abort()
      await rejected
    } finally {
      wire.reject(new DOMException('Aborted', 'AbortError'))
      await rejected
      service.close()
      globalThis.fetch = originalFetch
    }
  })
}
