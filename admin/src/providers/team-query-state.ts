import {
  createReadQueryCache, purgeAllReadCacheKeys, purgeLegacyReadCacheKeys, purgeLegacyReadSnapshots, READ_CACHE_KEY,
} from '../lib/read-query-cache'
import { isCurrentTeamContent, readTeamContentContext, scopedContentStorageKey } from '../lib/team-content-context'
import { createAdminQueryClient } from './QueryProvider'
import { deniedReadFamilies, projectCachedRead } from './read-cache-policy'

/** One generation owns its cache, including every outstanding optimistic mutation. */
export const createTeamQueryState = () => {
  try { purgeLegacyReadSnapshots(window.localStorage) } catch { /* Storage may be blocked. */ }
  const context = readTeamContentContext()
  const client = createAdminQueryClient(() => isCurrentTeamContent(context))
  const cache = createReadQueryCache({
    queryClient: client,
    project: projectCachedRead,
    purgeLegacy: () => purgeLegacyReadCacheKeys(window.localStorage),
    purgeAll: (preserveCurrentScope) => purgeAllReadCacheKeys(
      window.localStorage,
      preserveCurrentScope ? scopedContentStorageKey(READ_CACHE_KEY, context) ?? undefined : undefined,
    ),
    deniedFamilies: deniedReadFamilies,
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
  return { cache, client, context }
}
