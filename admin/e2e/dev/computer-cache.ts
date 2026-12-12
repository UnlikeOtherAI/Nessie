import type { QueryClient } from '@tanstack/react-query'
import { createReadQueryCache } from '../../src/lib/read-query-cache'
import { deniedReadFamilies, projectCachedRead, retainCachedRead } from '../../src/providers/read-cache-policy'
import { executorKeys } from '../../src/facades/executors/keys'

let release: (() => void) | undefined

/** Opt-in fixture uses the product cache engine and projection policy before mounting. */
export const installComputerCache = (client: QueryClient, params: URLSearchParams): void => {
  if (!params.has('cache')) return
  client.setQueryDefaults(executorKeys.navigation, { gcTime: Infinity })
  const cache = createReadQueryCache({
    queryClient: client, project: projectCachedRead, retain: retainCachedRead, deniedFamilies: deniedReadFamilies,
    storage: () => ({
      getItem: (key) => localStorage.getItem(`dev-fixture:${key}`),
      setItem: (key, value) => localStorage.setItem(`dev-fixture:${key}`, value),
      removeItem: (key) => localStorage.removeItem(`dev-fixture:${key}`),
    }),
  })
  cache.activate(params.get('cacheScope') ?? 'fixture-person-team-a')
  cache.start()
  window.addEventListener('pagehide', cache.stop)
  Object.assign(window, {
    computerReadHeld: () => Boolean(release),
    releaseComputerRead: () => { release?.(); release = undefined },
    flushComputerCache: cache.flush,
  })
}

/** A deterministic held HTTP response proves names render before the live read settles. */
export const computerCacheResponse = (response: Response, hold: boolean): Promise<Response> =>
  hold ? new Promise((resolve) => { release = () => resolve(response) }) : Promise.resolve(response)
