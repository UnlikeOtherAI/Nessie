import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useApiClient } from '../providers/ApiClientProvider'
import { useTeamContentContext } from '../providers/useTeamContentContext'
import { isCurrentTeamContent } from '../lib/team-content-context'
import { createSessionSiteAgentCapabilities } from '../lib/session-site-agent'
import { createExecutorSessionTransport, type ExecutorSessionToolView } from '../facades/executors/session-transport'
import { executorKeys } from '../facades/executors/keys'
import { useSiteAgentCapabilities } from './useSiteAgentCapabilities'

/** Both Dev and computer-detail routes mount this registration on their one shared session screen. */
export const useSessionSiteAgent = (
  root: RefObject<HTMLElement | null>, executorId: string, sessionId: string, view: ExecutorSessionToolView | undefined,
) => {
  const api = useApiClient()
  const context = useTeamContentContext()
  const queryClient = useQueryClient()
  const latest = useRef(view)
  useLayoutEffect(() => { latest.current = view })
  const page = useMemo(() => {
    const lifetime = { active: false }
    const capabilities = createSessionSiteAgentCapabilities({
      executorId, sessionId,
      current: () => latest.current,
      active: () => lifetime.active && Boolean(root.current?.isConnected)
        && context.key !== null && isCurrentTeamContent(context),
      blocked: (body) => {
        const control = body.kind === 'answer'
          ? [...root.current?.querySelectorAll('[data-session-request-id]') ?? []]
            .find((element) => element.getAttribute('data-session-request-id') === body.answer?.requestId)
          : root.current?.querySelector('[data-session-composer]')
        return control?.getAttribute('data-session-action-blocked') !== 'false'
      },
      transport: createExecutorSessionTransport(api, executorId, sessionId),
      changed: () => {
        if (!isCurrentTeamContent(context)) return
        void queryClient.invalidateQueries({ queryKey: executorKeys.sessionView(executorId, sessionId) })
        void queryClient.invalidateQueries({ queryKey: executorKeys.devTasks() })
      },
    })
    return { lifetime, capabilities }
  }, [api, context, executorId, queryClient, root, sessionId])
  useLayoutEffect(() => {
    page.lifetime.active = true
    return () => { page.lifetime.active = false }
  }, [page])
  useSiteAgentCapabilities(root, view ? page.capabilities.definitions(view) : [],
    `${context.generation}:${executorId}:${sessionId}`)
}
