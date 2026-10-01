import { createReadQueryCache } from '../lib/read-query-cache'
import { isCurrentTeamContent, readTeamContentContext, scopedReadContentStorageKey } from '../lib/team-content-context'
import { createAdminQueryClient } from './QueryProvider'
import { projectCachedRead } from './read-cache-policy'

/** One generation owns its cache, including every outstanding optimistic mutation. */
export const createTeamQueryState = () => {
  const context = readTeamContentContext()
  const client = createAdminQueryClient(() => isCurrentTeamContent(context))
  const cache = createReadQueryCache({
    queryClient: client,
    project: projectCachedRead,
    storage: () => ({
      getItem: (key) => {
        const scoped = scopedReadContentStorageKey(key, context)
        return scoped ? window.localStorage.getItem(scoped) : null
      },
      setItem: (key, value) => {
        const scoped = scopedReadContentStorageKey(key, context)
        if (scoped && isCurrentTeamContent(context)) window.localStorage.setItem(scoped, value)
      },
      removeItem: (key) => {
        const scoped = scopedReadContentStorageKey(key, context)
        if (scoped) window.localStorage.removeItem(scoped)
      },
    }),
  })
  return { cache, client, context }
}
