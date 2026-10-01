import { createBrowserbaseClient } from '@nessie/browser-cloud'
import { createOriginalBrowserTeardownService, safeFetch,
  type EncryptionKeyRing, type OriginalBrowserTeardownOptions, type WorkerDispatchRuntime } from '@nessie/runtime'

type NetworkOptions = Readonly<{
  fetchImpl?: typeof safeFetch
  directoryDeps?: OriginalBrowserTeardownOptions['directoryDeps']
}>

/** Each provider HTTP await keeps the same native original intent and key. */
export const createApiOriginalBrowserTeardown = (
  runtime: WorkerDispatchRuntime, keyRing: EncryptionKeyRing, options: NetworkOptions = {},
) => createOriginalBrowserTeardownService(runtime, { keyRing, directoryDeps: options.directoryDeps,
    prepareProviderStop: ({ apiKey, projectId, sessionId, recheck }) => {
      const client = createBrowserbaseClient({ apiKey, projectId }, { fetchImpl: async (url, init, fetchOptions) => {
        await recheck()
        const result = await (options.fetchImpl ?? safeFetch)(url, init, fetchOptions)
        await recheck()
        return result
      } })
      return () => client.endSession(sessionId)
    },
  })
