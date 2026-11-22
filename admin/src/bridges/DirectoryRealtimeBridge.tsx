import { refreshPersonDirectory } from '../facades/users/directory-realtime'
import { userKeys } from '../facades/users/keys'
import type { UserRecord } from '../lib/api-client'
import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useApiClient } from '../providers/ApiClientProvider'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { subscribeAgentActivity } from '../facades/agents/activity-socket'
import { refreshAgentRecord } from '../facades/agents/record-realtime'
import { refreshReferenceLists } from '../facades/channels/reference-list-realtime'
import { refreshDirectoryRecord } from '../facades/navigation-directory/refresh'
import { refreshClientsDirectory } from '../facades/comms/directory'
import { refreshKnowledgeDirectory } from '../facades/knowledge/directory-realtime'
import { reconcileChannelDocuments } from '../facades/navigation-directory/recovery'
import { subscribeToAppForeground } from '../lib/native-app-foreground'
import { isCurrentTeamContent, readTeamContentContext } from '../lib/team-content-context'

/** One directory subscriber for every admitted team cache, including document windows. */
export const DirectoryRealtimeBridge = () => {
  const cache = useQueryClient()
  const api = useApiClient()
  const { me, token, refreshSession } = useAuthSession()
  const organizationId = me?.context.organizationId
  const userId = me?.user.id
  const teamId = me?.context.teamId
  const connected = useRef(false)
  useEffect(() => {
    if (!token || !organizationId || !userId) return
    const context = readTeamContentContext()
    const reconcile = () => {
      if (!isCurrentTeamContent(context)) return
      void refreshReferenceLists(cache, context.generation)
      void reconcileChannelDocuments(cache)
    }
    const stopForeground = subscribeToAppForeground(reconcile)
    window.addEventListener('online', reconcile)
    const subscription = subscribeAgentActivity(token, {
      scope: { organizationId, userId, channelIds: [], dashboardIds: [] },
      onState: () => undefined,
      onMessage: (message) => {
        if (!isCurrentTeamContent(context)) return
        if (message.type === 'subscribed') {
          if (connected.current) reconcile()
          connected.current = true
          return
        }
        void refreshReferenceLists(cache, context.generation, message)
        if (message.type !== 'event' || message.event !== 'directory.updated') return
        const event = message.data
        if (event.kind === 'person') {
          const currentPerson = cache.getQueryData<UserRecord[]>(userKeys.all)?.find((row) =>
            row.uoaSub === event.id || row.id === event.id)
          void refreshPersonDirectory(cache, api, event, teamId).then((person) => {
            if (person?.id === userId || currentPerson?.id === userId) return refreshSession()
          }).catch(() => undefined)
          return
        }
        const refresh = event.kind === 'agent' ? refreshAgentRecord(cache, api, event.id, event)
          : event.kind === 'channel' || event.kind === 'project' ? refreshDirectoryRecord(cache, api, event)
            : event.kind === 'knowledge-page' || event.kind === 'knowledge-space'
              ? refreshKnowledgeDirectory(cache, api, event) : refreshClientsDirectory(cache, api, event)
        void refresh.catch(() => undefined)
      },
    })
    return () => {
      stopForeground()
      window.removeEventListener('online', reconcile)
      subscription.unsubscribe()
    }
  }, [api, cache, organizationId, refreshSession, token, userId, teamId])
  return null
}
