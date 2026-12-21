import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { subscribeAgentActivity } from '../agents/activity-socket'
import type { RealtimeConnectionState } from '../agents/realtime-snapshot'
import { dashboardKeys } from './keys'

/**
 * The shell already applies every event from the shared socket, including
 * dashboard.updated. Contribute only the mounted scope and recover any missed
 * updates on acknowledgement. A second shell listener processes every agent,
 * task and message twice, even on screens with no dashboard.
 */
export const useDashboardSubscription = (dashboardIds: string[]): RealtimeConnectionState => {
  const cache = useQueryClient()
  const { me, token } = useAuthSession()
  const organizationId = me?.context.organizationId
  const content = useTeamContentContext()
  const [state, setState] = useState<RealtimeConnectionState>('disconnected')

  useEffect(() => {
    if (!token || !organizationId || !content.key || !dashboardIds.length) {
      setState('disconnected')
      return
    }
    const subscription = subscribeAgentActivity(token, {
      scope: { channelIds: [], dashboardIds, organizationId },
      onState: setState,
      onMessage: (message) => {
        if (message.type !== 'subscribed' || content.signal.aborted) return
        for (const id of dashboardIds) {
          void cache.invalidateQueries({ queryKey: dashboardKeys.detail(id) })
        }
        void cache.invalidateQueries({ queryKey: dashboardKeys.widgetDataAll })
      },
    })
    return () => subscription.unsubscribe()
  }, [cache, content, dashboardIds, organizationId, token])

  return state
}
