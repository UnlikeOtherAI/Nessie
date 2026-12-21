import { bindDevSnapshots } from '../lib/dev-snapshots'
import { createReadQueryCache, purgeLegacyReadSnapshots } from '../lib/read-query-cache'
import { isCurrentTeamContent, readTeamContentContext, scopedContentStorageKey } from '../lib/team-content-context'
import { createAdminQueryClient } from './QueryProvider'
import { deniedReadFamilies, projectCachedRead, retainCachedRead, retireDeniedRead } from './read-cache-policy'
import { executorKeys } from '../facades/executors/keys'

/** One generation owns its cache, including every outstanding optimistic mutation. */
export const createTeamQueryState = () => {
  try { purgeLegacyReadSnapshots(window.localStorage) } catch { /* Storage may be blocked. */ }
  const context = readTeamContentContext()
  const client = createAdminQueryClient(() => isCurrentTeamContent(context))
  client.setQueryDefaults(executorKeys.navigation, { gcTime: Infinity })
  const cache = createReadQueryCache({
    queryClient: client,
    project: projectCachedRead,
    deniedFamilies: deniedReadFamilies,
    retireDenied: key => retireDeniedRead(client, key),
    retain: retainCachedRead,
    storage: () => ({
      getItem: (key) => {
        const scoped = scopedContentStorageKey(key, context)
        return scoped ? window.localStorage.getItem(scoped) : null
      },
      setItem: (key, value) => {
        const scoped = scopedContentStorageKey(key, context)
        if (scoped && isCurrentTeamContent(context)) window.localStorage.setItem(scoped, value)
      },
      removeItem: (key) => {
        const scoped = scopedContentStorageKey(key, context)
        if (scoped) window.localStorage.removeItem(scoped)
      },
    }),
  })
  const dev = bindDevSnapshots(client, context)
  return { client, context, cache: {
    ...cache,
    activate(scope: string) { dev.activate(scope); cache.activate(scope) },
    clear() { dev.clear(); cache.clear() },
    flush() { dev.flush(); cache.flush() },
    stop() { dev.flush(); cache.stop() },
  } }
}
