import { authKeys } from '../facades/auth/keys'
import { organizationKeys, themeSettingsKeys } from '../facades/organization/keys'
import { useSessionQueryClient } from '../providers/session-query-client'
import type { WsEventMap } from '@nessie/schemas'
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
  const sessionCache = useSessionQueryClient()
  const api = useApiClient()
  const { me, token, refreshSession } = useAuthSession()
  const organizationId = me?.context.organizationId
  const userId = me?.user.id
  const teamId = me?.context.teamId
  const connected = useRef(false)
  useEffect(() => {
    if (!token || !organizationId || !userId) return
    const context = readTeamContentContext()
    // These queries belong to the session above the current team's content cache.
    const refreshAppearance = (source?: WsEventMap['appearance.updated']['source']) => {
      if (!isCurrentTeamContent(context)) return
      if (!source || source === 'preferences') void sessionCache.invalidateQueries({ queryKey: authKeys.me, exact: true })
      if (!source || source === 'organization') void sessionCache.invalidateQueries({ queryKey: organizationKeys.current, exact: true })
      if (source !== 'preferences') void sessionCache.invalidateQueries({
        queryKey: themeSettingsKeys.scope(userId, organizationId, teamId), exact: true,
      })
    }
    let missedEvents = false
    const reconcile = () => {
      if (!isCurrentTeamContent(context)) return
      void refreshReferenceLists(cache, context.generation)
      void reconcileChannelDocuments(cache)
    }
    const recover = () => { reconcile(); refreshAppearance() }
    const stopForeground = subscribeToAppForeground(recover)
    window.addEventListener('online', recover)
    const subscription = subscribeAgentActivity(token, {
      scope: { organizationId, userId, channelIds: [], dashboardIds: [] },
      onState: state => {
        if (state === 'disconnected') missedEvents = true
        if (state === 'connected' && missedEvents) {
          missedEvents = false
          refreshAppearance()
        }
      },
      onMessage: (message) => {
        if (!isCurrentTeamContent(context)) return
        if (message.type === 'subscribed') {
          if (connected.current) reconcile()
          connected.current = true
          return
        }
        if (message.type === 'event' && message.event === 'appearance.updated') {
          refreshAppearance(message.data.source)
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
      window.removeEventListener('online', recover)
      subscription.unsubscribe()
    }
  }, [api, cache, sessionCache, organizationId, refreshSession, token, userId, teamId])
  return null
}
