import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'

import { subscribeAgentActivity } from '../../../facades/agents/activity-socket'
import {
  heardOf, isSessionPage, sessionNotice, type SessionHeard,
} from '../../../facades/executors/session-notices'
import { devTaskPath } from '../../../navigation/dev-session-path'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useToasts } from '../../../providers/ToastProvider'
import { EXECUTOR_CODING_AGENT_LABELS } from '../executors/executor-presentation'

/** The bridge's work, given who is signed in: also what the Dev fixture mounts over a stub socket. */
export const DevSessionNotifier = ({ focusModeEnabled, organizationId, token, userId }: {
  focusModeEnabled: boolean; organizationId: string | undefined; token: string | null; userId: string | undefined
}) => {
  const { t } = useTranslation('dev')
  const { pushToast } = useToasts()
  const { pathname } = useLocation()
  const navigate = useOpenRoute()
  const queryClient = useQueryClient()
  const apiClient = useApiClient()
  const heard = useRef(new Map<string, SessionHeard>())
  // The subscription outlives renders; it reads where the person is now.
  const current = useRef({ focusModeEnabled, navigate, pathname, pushToast, t })
  current.current = { focusModeEnabled, navigate, pathname, pushToast, t }

  useEffect(() => {
    if (!token || !organizationId || !userId) return
    heard.current.clear()
    return subscribeAgentActivity(token, {
      scope: { channelIds: [], dashboardIds: [], executorInventory: true, organizationId, userId },
      onState: () => undefined,
      onMessage: (message) => {
        if (message.type !== 'event' || message.event !== 'executor.session.changed') return
        const change = message.data
        const key = `${change.executorId}:${change.sessionId}`
        const notice = sessionNotice(heard.current.get(key), change)
        heard.current.set(key, heardOf(change))
        if (!notice || current.current.focusModeEnabled
          || isSessionPage(current.current.pathname, change.executorId, change.sessionId)) return
        void import('../../../facades/executors/dev-tasks')
          .then(({ findDevTask }) => findDevTask(queryClient, apiClient, change.executorId, change.sessionId))
          .then((task) => {
            if (!task || task.shared) return
            const { navigate: open, pushToast: push, t: say } = current.current
            push({
              actionLabel: say('notice.open'),
              body: say('notice.body', { computer: task.computer, title: task.title }),
              onOpen: () => { void open(devTaskPath(task.computerId, task.id)) },
              title: say(`notice.${notice}`, { program: EXECUTOR_CODING_AGENT_LABELS[task.agent] }),
            })
          // A session this reader can no longer read says nothing, which is
          // what a toast about it would have to say too.
          }, () => undefined)
      },
    }).unsubscribe
  }, [apiClient, organizationId, queryClient, token, userId])

  return null
}
