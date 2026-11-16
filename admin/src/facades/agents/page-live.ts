import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { runInAdmittedTeamContent } from '../../lib/team-content-context'
import { agentKeys } from './keys'
import { fetchAgentPageLive } from './page-cache'

/** Availability has no change event. One visible-tab fallback also repairs missed status events. */
export const useAgentPageLive = (agentId: string | undefined, enabled: boolean) => {
  const api = useApiClient(), cache = useQueryClient(), content = useTeamContentContext()
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
  useEffect(() => {
    const changed = () => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', changed)
    return () => document.removeEventListener('visibilitychange', changed)
  }, [])
  const active = enabled && visible
  useEffect(() => {
    if (!active || !agentId || content.key === null) return
    let queued = false
    return cache.getQueryCache().subscribe(event => {
      if (event.type !== 'updated' || event.action.type !== 'invalidate'
        || event.query.queryKey[0] !== 'agents' || event.query.queryKey[1] !== agentId
        || !['status', 'availability'].includes(String(event.query.queryKey[2])) || queued) return
      queued = true
      queueMicrotask(() => {
        queued = false
        void cache.invalidateQueries({ queryKey: agentKeys.live(agentId, content.generation), exact: true },
          { cancelRefetch: false })
      })
    })
  }, [agentId, cache, content.generation, content.key, active])
  return useQuery({ queryKey: agentKeys.live(agentId, content.generation),
    enabled: active && Boolean(agentId) && content.key !== null,
    queryFn: () => runInAdmittedTeamContent(content, () =>
      fetchAgentPageLive(api, cache, agentId ?? '', content.generation)),
    staleTime: 30_000, refetchInterval: 30_000, refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  })
}
