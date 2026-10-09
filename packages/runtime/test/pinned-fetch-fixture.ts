import { after, before, mock } from 'node:test'
import undici from 'undici'

/** Keep existing scripted wire responses on both HTTP clients, test-only. */
export const mirrorGlobalFetchForPinnedRequests = (): void => {
  const originalGlobalFetch = globalThis.fetch
  let restore: (() => void) | undefined
  before(() => {
    const fixture = mock.method(undici, 'fetch', async (input, init) => {
      if (globalThis.fetch === originalGlobalFetch) {
        throw new Error('A pinned wire fixture requires an explicit scripted fetch response')
      }
      return globalThis.fetch(input as string | URL, init as RequestInit)
    })
    restore = () => fixture.mock.restore()
  })
  after(() => restore?.())
}
