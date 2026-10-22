import { useApiClient } from '../../providers/ApiClientProvider'
import { refreshClientsDirectory } from './directory'
import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { subscribeAgentActivity } from '../agents/activity-socket'
import { readTeamContentContext } from '../../lib/team-content-context'
import { commsContactListKeys } from '../comms-contact-lists/keys'
import { connectedMailKeys } from '../mail/keys'
import { commsContactKeys } from '../comms-contacts/keys'
import { commsCrmKeys } from '../comms-crm/keys'
import { customerCommsKeys } from './keys'

/** Inbox and open conversation share the tab's existing authenticated activity socket. */
export const useCommsRealtime = () => {
  const { me, token } = useAuthSession()
  const content = useTeamContentContext()
  const cache = useQueryClient()
  const api = useApiClient()
  const organizationId = me?.context.organizationId
  const userId = me?.user.id
  const teamId = me?.context.teamId
  useEffect(() => {
    if (!token || !organizationId || !teamId || !content.key) return
    const currentContentKey = content.key
    const currentGeneration = content.generation
    const subscription = subscribeAgentActivity(token, { scope: {
      organizationId, userId, channelIds: [], dashboardIds: [],
    }, onState: () => undefined, onMessage: (message) => {
      const live = readTeamContentContext()
      if (live.key !== currentContentKey || live.generation !== currentGeneration) return
      if (message.type === 'subscribed') {
        // Reconnect bootstraps recover metadata hints missed while offline.
        // Per-item hints below never invalidate either collection.
        void cache.invalidateQueries({ queryKey: commsContactListKeys.all })
        void cache.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
      }
      if (message.type === 'event' && message.event === 'directory.updated') {
        void refreshClientsDirectory(cache, api, message.data).catch(() => undefined)
        return
      }
      if (message.type === 'subscribed' || (message.type === 'event' && message.event === 'comms.updated')) {
        void cache.invalidateQueries({ queryKey: customerCommsKeys.all })
      }
      if (message.type === 'subscribed' || (message.type === 'event' &&
        (message.event === 'comms.updated' || message.event === 'comms.contacts.updated'))) {
        void cache.invalidateQueries({ queryKey: commsContactKeys.all })
      }
      if (message.type === 'subscribed' || (message.type === 'event' &&
        message.event === 'comms.contacts.updated')) {
        void cache.invalidateQueries({ queryKey: commsCrmKeys.all })
      }
    } })
    return () => subscription.unsubscribe()
  }, [token, organizationId, userId, teamId, content.generation, content.key, cache, api])
}
