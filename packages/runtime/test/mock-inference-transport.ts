import type { TestContext } from 'node:test'

import { inferenceTransport } from '../src/inference/inference-transport.js'

/**
 * A provider's inference request to a fixed host travels on its own transport
 * (`inferenceTransport`), not on `globalThis.fetch`. A test that stands a fake
 * provider in for `globalThis.fetch` routes that transport to it:
 * `beforeEach(mockInferenceTransport)`.
 */
export const mockInferenceTransport = (t: TestContext): void => {
  t.mock.method(inferenceTransport, 'fetch', (url: string, init: RequestInit) => globalThis.fetch(url, init))
}
