import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useOptionalAuthSession } from '../../providers/AuthSessionProvider'
import { subscribeAgentActivity } from '../agents/activity-socket'
import { refreshKnowledgeDirectory } from './directory-realtime'

/** Standalone document windows have no admin shell, but share its one activity transport. */
export const useKnowledgeDirectoryRealtime = (): void => {
  const cache = useQueryClient()
  const api = useApiClient()
  const session = useOptionalAuthSession()
  const me = session?.me
  const token = session?.token
  const organizationId = me?.context.organizationId
  const userId = me?.user.id
  useEffect(() => {
    if (!token || !organizationId) return
    const subscription = subscribeAgentActivity(token, {
      scope: { organizationId, userId, channelIds: [], dashboardIds: [] },
      onState: () => undefined,
      onMessage: message => {
        if (message.type !== 'event' || message.event !== 'directory.updated') return
        if (message.data.kind !== 'knowledge-page' && message.data.kind !== 'knowledge-space') return
        void refreshKnowledgeDirectory(cache, api, message.data).catch(() => undefined)
      },
    })
    return () => subscription.unsubscribe()
  }, [api, cache, organizationId, token, userId])
}
