import type { TestContext } from 'node:test'

import { inferenceTransport } from '@nessie/runtime'

/**
 * A provider's inference request travels on its own transport
 * (`inferenceTransport`, `@nessie/runtime`), not on `globalThis.fetch`. A test
 * that stands a fake provider in for `globalThis.fetch` routes that transport
 * to it for the test: `beforeEach(inferenceOnGlobalFetch)`.
 */
export const inferenceOnGlobalFetch = (t: TestContext): void => {
  t.mock.method(inferenceTransport, 'fetch', (url: string, init: RequestInit) => globalThis.fetch(url, init))
}
