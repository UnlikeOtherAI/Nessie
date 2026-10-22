import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useApiClient } from '../providers/ApiClientProvider'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { subscribeAgentActivity } from '../facades/agents/activity-socket'
import { refreshAgentRecord } from '../facades/agents/record-realtime'
import { refreshDirectoryRecord } from '../facades/navigation-directory/refresh'
import { refreshClientsDirectory } from '../facades/comms/directory'
import { refreshKnowledgeDirectory } from '../facades/knowledge/directory-realtime'

/** One directory subscriber for every admitted team cache, including document windows. */
export const DirectoryRealtimeBridge = () => {
  const cache = useQueryClient()
  const api = useApiClient()
  const { me, token } = useAuthSession()
  const organizationId = me?.context.organizationId
  const userId = me?.user.id
  useEffect(() => {
    if (!token || !organizationId || !userId) return
    const subscription = subscribeAgentActivity(token, {
      scope: { organizationId, userId, channelIds: [], dashboardIds: [] },
      onState: () => undefined,
      onMessage: (message) => {
        if (message.type !== 'event' || message.event !== 'directory.updated') return
        const event = message.data
        const refresh = event.kind === 'agent' ? refreshAgentRecord(cache, api, event.id, event)
          : event.kind === 'channel' || event.kind === 'project' ? refreshDirectoryRecord(cache, api, event)
            : event.kind === 'knowledge-page' || event.kind === 'knowledge-space'
              ? refreshKnowledgeDirectory(cache, api, event) : refreshClientsDirectory(cache, api, event)
        void refresh.catch(() => undefined)
      },
    })
    return () => subscription.unsubscribe()
  }, [api, cache, organizationId, token, userId])
  return null
}
