import type { SuiteContext, TestContext } from 'node:test'

import { inferenceTransport } from '@nessie/runtime'

type Wire = (url: string, init: RequestInit) => Promise<Response>

/**
 * A provider's inference request travels on its own transport
 * (`inferenceTransport`, `@nessie/runtime`), not on `globalThis.fetch`. A test
 * that stands a fake provider in for the wire routes that transport to it for
 * each test: `beforeEach(routeInferenceTo(() => globalThis.fetch))`. The wire
 * is read at every request, so a fake installed inside a test is the one used.
 */
export const routeInferenceTo = (wire: () => Wire) => (context: TestContext | SuiteContext): void => {
  if (!('mock' in context)) throw new Error('routeInferenceTo runs before each test, not a suite')
  context.mock.method(inferenceTransport, 'fetch', (url: string, init: RequestInit) => wire()(url, init))
}
