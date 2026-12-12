import type { TestContext } from 'node:test'
import undici, { type RequestInit as UndiciRequestInit } from 'undici'

/** Keep route/provider fixtures at the HTTP boundary, after URL policy runs. */
export const mockPinnedFetch = (t: TestContext): void => {
  t.mock.method(undici, 'fetch', (url: URL, init: UndiciRequestInit) =>
    globalThis.fetch(url, init as RequestInit) as unknown as ReturnType<typeof undici.fetch>)
}
