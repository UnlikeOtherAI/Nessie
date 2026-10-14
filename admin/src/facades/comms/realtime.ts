import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { subscribeAgentActivity } from '../agents/activity-socket'
import { customerCommsKeys } from './keys'

/** Inbox and open conversation share the tab's existing authenticated activity socket. */
export const useCommsRealtime = () => {
  const { me, token } = useAuthSession()
  const content = useTeamContentContext()
  const cache = useQueryClient()
  const organizationId = me?.context.organizationId
  const userId = me?.user.id
  useEffect(() => {
    if (!token || !organizationId || !content.key) return
    const subscription = subscribeAgentActivity(token, { scope: {
      organizationId, userId, channelIds: [], dashboardIds: [],
    }, onState: () => undefined, onMessage: (message) => {
      if (message.type === 'subscribed' || (message.type === 'event' && message.event === 'comms.updated')) {
        void cache.invalidateQueries({ queryKey: customerCommsKeys.all })
      }
    } })
    return () => subscription.unsubscribe()
  }, [token, organizationId, userId, content.generation, content.key, cache])
}
