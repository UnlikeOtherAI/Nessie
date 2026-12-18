import { useEffect, useRef } from 'react'
import { subscribeAgentActivity } from '../facades/agents/activity-socket'
import { stillWhereSent } from '../facades/messages/sent-from-window'
import { isCurrentTeamContent, readTeamContentContext } from '../lib/team-content-context'
import { matchSurface } from '../navigation/surfaces'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useAuthSession } from '../providers/AuthSessionProvider'

/**
 * Follows an agent to the page the person asked it to open (`nessie_open_page`).
 * The person's other windows and devices hear the same event and stay put.
 */
export const PageOpenBridge = () => {
  const { me, token } = useAuthSession()
  const organizationId = me?.context.organizationId
  const userId = me?.user.id
  const openRoute = useOpenRoute()
  const open = useRef(openRoute)
  useEffect(() => { open.current = openRoute }, [openRoute])
  useEffect(() => {
    if (!token || !organizationId || !userId) return
    const context = readTeamContentContext()
    const subscription = subscribeAgentActivity(token, {
      scope: { organizationId, userId, channelIds: [], dashboardIds: [] },
      onState: () => undefined,
      onMessage: (message) => {
        if (message.type !== 'event' || message.event !== 'page.open' || !isCurrentTeamContent(context)) return
        if (document.visibilityState === 'hidden' || !stillWhereSent(message.data)) return
        if (matchSurface(message.data.path)) void open.current(message.data.path)
      },
    })
    return () => { subscription.unsubscribe() }
  }, [organizationId, token, userId])
  return null
}
