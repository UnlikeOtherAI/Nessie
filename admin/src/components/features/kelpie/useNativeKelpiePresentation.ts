import { useEffect } from 'react'
import { z } from 'zod'
import { KelpiePresentationSchema } from '@nessie/schemas'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { subscribeAgentActivity } from '../../../facades/agents/activity-socket'
import { isCurrentTeamContent, readTeamContentContext } from '../../../lib/team-content-context'
import { requestConnectNativeKelpie } from '../../../lib/native-kelpie'

const Pending = z.object({ requests: z.array(KelpiePresentationSchema).max(4) }).strict()

/** Only the sending document, still in the bound conversation, handles the request. */
export const useNativeKelpiePresentation = (threadId: string | undefined, clientId: string | null): void => {
  const api = useApiClient()
  const { me, token } = useAuthSession()
  const organizationId = me?.context.organizationId
  const teamId = me?.context.teamId
  const userId = me?.user.id
  useEffect(() => {
    if (!threadId || !clientId || !token || !organizationId || !teamId || !userId) return
    const context = readTeamContentContext()
    let active = true
    let busy = false
    const completed = new Set<string>()
    const current = () => active && isCurrentTeamContent(context)
    const query = new URLSearchParams({ threadId, clientId }).toString()
    const refresh = async () => {
      if (!current() || busy || document.visibilityState === 'hidden') return
      busy = true
      try {
        const pending = await api.get('/api/v1/integrations/kelpie/presentations?' + query, Pending)
        for (const request of pending.requests) {
          if (!current() || request.clientId !== clientId || request.threadId !== threadId
            || Date.parse(request.expiresAt) <= Date.now() || completed.has(request.id)) continue
          let installationId: string | null = null
          try { installationId = await requestConnectNativeKelpie() } catch {
            // Report failure to the waiting assistant.
          }
          if (!current()) return
          const body = installationId ? { clientId, status: 'ready', installationId } : { clientId, status: 'failed' }
          while (current() && Date.now() < Date.parse(request.expiresAt)) {
            const result = await api.post<{ acknowledged: boolean }>(
              '/api/v1/integrations/kelpie/presentations/' + request.id + '?' + query, body)
            if (result.acknowledged) { completed.add(request.id); break }
            if (!installationId) break
            // Gateway hello follows native authorization; this never repeats a page action.
            await new Promise(resolve => setTimeout(resolve, 500))
          }
        }
      } finally { busy = false }
    }
    const reconcile = () => { void refresh().catch(() => undefined) }
    const subscription = subscribeAgentActivity(token, {
      scope: { organizationId, userId, channelIds: [], dashboardIds: [] }, onState: () => undefined,
      onMessage: message => {
        if (message.type === 'subscribed' || message.type === 'event' && message.event === 'kelpie.presentation'
          && message.data.clientId === clientId && message.data.threadId === threadId) reconcile()
      },
    })
    window.addEventListener('online', reconcile)
    document.addEventListener('visibilitychange', reconcile)
    reconcile()
    return () => {
      active = false
      subscription.unsubscribe()
      window.removeEventListener('online', reconcile)
      document.removeEventListener('visibilitychange', reconcile)
    }
  }, [api, clientId, organizationId, teamId, threadId, token, userId])
}
