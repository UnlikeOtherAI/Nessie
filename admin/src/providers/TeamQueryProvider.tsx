import { DirectoryRealtimeBridge } from '../bridges/DirectoryRealtimeBridge'
import { useEffect, useMemo, type PropsWithChildren } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { getBaseUrl } from '../lib/api-client'
import { isCurrentTeamContent } from '../lib/team-content-context'
import { useAuthSession } from './AuthSessionProvider'
import { createTeamQueryState } from './team-query-state'
import { readCacheScope } from './read-cache-policy'

/** Mounted once per generation. Late optimistic rollbacks keep their retired client. */
export const TeamQueryProvider = ({ children }: PropsWithChildren) => {
  const { me } = useAuthSession()
  const state = useMemo(createTeamQueryState, [])
  // Authority comes from the freshly admitted /me, never from the disk snapshot.
  if (me && isCurrentTeamContent(state.context)) {
    state.cache.activate(readCacheScope(getBaseUrl() || window.location.origin, me))
  }
  useEffect(() => {
    const { cache, client, context } = state
    const retire = () => { cache.clear(); void client.cancelQueries(); client.clear() }
    context.signal.addEventListener('abort', retire, { once: true })
    cache.start()
    window.addEventListener('pagehide', cache.flush)
    return () => {
      context.signal.removeEventListener('abort', retire)
      window.removeEventListener('pagehide', cache.flush)
      cache.stop()
      void client.cancelQueries()
      // StrictMode replays this effect after render-time hydration. Discarding
      // data here loses the restored reads without another activation/render.
      // A real entitlement retirement clears the client through `retire` above.
    }
  }, [state])
  return <QueryClientProvider client={state.client}><DirectoryRealtimeBridge />{children}</QueryClientProvider>
}
