import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { useCallback, useEffect, useRef } from 'react'
import type { NavigateOptions, To } from 'react-router-dom'
import type { UserAlertRecord as SharedUserAlertRecord } from '@nessie/schemas'
import { buildChannelMessagePath } from '@nessie/schemas'
import type { SseFrame } from '../../lib/sse'
import { alertKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useEventStream } from '../realtime/event-stream'
import { triggerUrl } from './trigger-url'
import { DEEP_CRM_APP_PATH } from '../integrations/deep-crm-hooks'
import { devTaskPath } from '../../lib/dev-work'

// The server-enforced shape (`UserAlertRecordSchema`, parsed on every
// response in `api/src/routes/alerts.ts`) rather than a hand-copied type —
// a field the server adds (like `callId`) reaches this client automatically
// instead of silently drifting out of the hand-written copy.
export type UserAlertRecord = SharedUserAlertRecord

export type AttentionSummary = {
  assignedWork: AttentionSummarySection
  knowledge: AttentionSummarySection
  unreadCount: number
}

type AttentionSummarySection = {
  projects: Record<string, number>
  total: number
  versions?: Record<string, string>
}

/**
 * A page of alerts. The endpoint answers the shared paged-list contract, so
 * `data` is the array itself; the unread count is the attention summary's
 * answer (`useAttentionSummary`), never a field inside a page.
 */
export type AlertsListResponse = UserAlertRecord[]

type MarkAlertsReadResponse = {
  read: number
  unreadCount: number
}

/** How often every alert surface reads again, between the live frames. */
export const ATTENTION_REFRESH_MS = 15_000

/** Rows seen together are marked read in one request. */
const SIGHT_BATCH_MS = 400

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

// Event frames on /api/events/stream carry the full realtime envelope
// ({ type: 'event', event, data, ts }); the alert payload sits in `data`.
const parseAlertEventData = (frameData: string): Record<string, unknown> | null => {
  try {
    const parsed = JSON.parse(frameData) as unknown
    if (!isRecord(parsed)) {
      return null
    }
    if (parsed.type === 'event' && isRecord(parsed.data)) {
      return parsed.data
    }
    return parsed
  } catch {
    return null
  }
}

// The shared apiClient unwraps the { data, meta } envelope and returns only
// `data`, so pagination cursors are not reachable through it — callers pick a
// limit up front instead. The full-page list uses `usePagedList`, which reads
// the same route through `getPage` and keeps the cursors.
export const useAlerts = (options?: { limit?: number; unreadOnly?: boolean }) => {
  const apiClient = useApiClient()
  const limit = options?.limit ?? 50
  const unreadOnly = options?.unreadOnly ?? false

  return useQuery<AlertsListResponse>({
    queryKey: alertKeys.list(limit, unreadOnly),
    queryFn: () => {
      const params = new URLSearchParams({ limit: String(limit) })
      if (unreadOnly) {
        params.set('unread', 'true')
      }
      return apiClient.get(`/api/alerts?${params.toString()}`)
    },
    refetchInterval: ATTENTION_REFRESH_MS,
  })
}

export const useAttentionSummary = () => {
  const apiClient = useApiClient()
  return useQuery<AttentionSummary>({
    queryKey: alertKeys.summary,
    queryFn: () => apiClient.get('/api/alerts/summary'),
    refetchInterval: ATTENTION_REFRESH_MS,
  })
}

export const useMarkAlertsRead = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: {
      ids?: string[]
      all?: boolean
      surface?: {
        kind: 'task_assigned' | 'knowledge_published'
        projectId: string
      }
    }) =>
      apiClient.post<MarkAlertsReadResponse>(
        '/api/alerts/read',
        input.all ? { all: true } : input.surface ? { surface: input.surface } : { ids: input.ids ?? [] },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: alertKeys.all })
    },
  })
}

/**
 * Read by sight, for the Alerts page: a row on screen in a visible page is
 * marked read, as a Threads card is. Rows seen together go in one request; a
 * row is sent once, and again only if its request failed. Leaving the page
 * sends what is still waiting. The bell's dropdown does not use this: a menu
 * opened to glance at it stays click-to-read.
 */
export const useMarkAlertsReadBySight = (): ((alertId: string) => void) => {
  const { mutate } = useMarkAlertsRead()
  const mutateRef = useRef(mutate)
  mutateRef.current = mutate
  const sent = useRef(new Set<string>())
  const waiting = useRef(new Set<string>())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const flush = useCallback((): void => {
    timer.current = null
    const ids = [...waiting.current]
    waiting.current.clear()
    if (ids.length === 0) return
    mutateRef.current({ ids }, { onError: () => ids.forEach((id) => sent.current.delete(id)) })
  }, [])

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
    flush()
  }, [flush])

  return useCallback((alertId: string): void => {
    if (sent.current.has(alertId)) return
    sent.current.add(alertId)
    waiting.current.add(alertId)
    timer.current ??= setTimeout(flush, SIGHT_BATCH_MS)
  }, [flush])
}

// Live badge updates: alert.created / alert.read frames are per-recipient on
// the shared events stream, so only frames for the signed-in user invalidate.
export const useAlertEvents = (): void => {
  const queryClient = useQueryClient()
  const { me } = useAuthSession()
  const currentUserId = me?.user.id

  const onFrame = useCallback((frame: SseFrame): void => {
    try {
      if (
        !currentUserId
        || !frame.data
        || (frame.event !== 'alert.created' && frame.event !== 'alert.read')
      ) {
        return
      }

      const data = parseAlertEventData(frame.data)
      if (data && data.userId === currentUserId) {
        void queryClient.invalidateQueries({ queryKey: alertKeys.all })
      }
    } catch {
      // A malformed event must not break the stream.
    }
  }, [currentUserId, queryClient])

  useEventStream({ enabled: Boolean(currentUserId), onFrame })
}

// Deep-link target for an alert. Every durable attention kind has one owning
// surface, so the bell and /alerts list never turn a user action into a dead
// row that merely marks itself read.
export const getAlertLink = (
  alert: UserAlertRecord,
): { to: string; state?: { highlightCallId?: string; highlightMessageId?: string } } | null => {
  if (alert.kind === 'local_inference_health' && alert.localInferenceHostId) {
    // The explicit host fragment is an in-context repair doorway, rather than
    // a generic settings landing page that makes the custodian search their
    // own device list. The AI plans tab is also required: Connected accounts
    // opens on Mail and calendar by default.
    return { to: `/settings/accounts?tab=ai#local-inference-host-${alert.localInferenceHostId}` }
  }
  if (alert.kind === 'executor_folder_sync' && alert.executorId) {
    // The computer's Sync tab, where the request, the problem or the conflict
    // has its button. Spelled as navigation/computers.ts `computerPath` spells
    // it: a facade sits below the navigation layer and cannot import it.
    return { to: `/admin/computers/${encodeURIComponent(alert.executorId)}?tab=sync` }
  }
  if (alert.kind === 'executor_session') {
    // The session's own page, where what it asks is answered. A row whose
    // summary could not be read still opens Dev rather than nothing.
    const sessionId = alert.executorSession?.sessionId
    return { to: alert.executorId && sessionId ? devTaskPath(alert.executorId, sessionId) : '/dev' }
  }
  if (alert.kind === 'trigger_machine_access' && alert.triggerId) {
    // The ticket trigger an agent set up for the reader, at its Machine access
    // section, where its author sets the machines up.
    return { to: `${triggerUrl(alert.triggerId)}#machine-access` }
  }
  if (alert.kind === 'trigger_health' && alert.triggerId) {
    // The trigger's own screen, rather than a list the reader has to search.
    return { to: triggerUrl(alert.triggerId) }
  }
  if (alert.kind === 'automatic_membership_health' && alert.automaticMembershipRuleId) {
    // Automatic access has one home: Admin › People › Automatic team access
    // tab. The rule id is retained as URL state so the shared panel can put
    // the precise reauthorization control in view after a cold bell click.
    return {
      to: `/admin/people?scope=organisation&tab=automatic&automaticMembershipRule=${alert.automaticMembershipRuleId}`,
    }
  }
  if (alert.kind === 'board_source_health' && alert.projectId && alert.boardSourceId) {
    // Straight to the source that stopped, with its remedy on screen — not to
    // a settings page the reader then has to search.
    return {
      to: `/projects/${alert.projectId}/settings?section=sources&source=${alert.boardSourceId}`,
    }
  }
  if (alert.kind === 'clients_attention') {
    // Where the cause is fixed: the channel's page, with its Reconnect, or the
    // conversation, with Take over and Resume auto replies. A row whose summary
    // could not be read still opens Clients rather than nothing.
    const reason = alert.clientsAttention?.reason
    if ((reason === 'channel_needs_reconnecting' || reason === 'service_paused') && alert.commsEndpointId) {
      return { to: `/comms/accounts/${alert.commsEndpointId}` }
    }
    if (reason && reason !== 'channel_needs_reconnecting' && reason !== 'service_paused'
      && alert.commsConversationId) {
      return { to: `/comms/conversations/${alert.commsConversationId}` }
    }
    return { to: '/comms' }
  }
  if (alert.kind === 'deep_crm_tools_changed') {
    // Straight to where an owner grants DeepCRM's explicit tools per agent.
    return { to: `${DEEP_CRM_APP_PATH}?tab=agents` }
  }
  if (alert.kind === 'deep_crm_sync_health') {
    // The app page's line says what stopped, with Sync as me beside it.
    return { to: DEEP_CRM_APP_PATH }
  }
  if (alert.kind === 'sms_application_decision') {
    // The application's own page: choose a number, see why it was rejected, or what renewal needs. A row whose
    // summary could not be read still opens the applications.
    const decided = alert.smsApplicationDecision
    return { to: decided ? `/admin/phone-numbers/applications/${decided.applicationId}`
      : '/admin/phone-numbers?tab=applications' }
  }
  if (alert.kind === 'budget_alert') {
    // Budgets are changed where their usage is read: Usage and limits.
    return { to: '/admin/usage' }
  }
  if (alert.kind === 'billing_attention' || alert.kind === 'billing_funding_request') {
    // Financial reads recheck current UOA manager authority at the organisation home.
    return { to: '/admin/billing' }
  }
  if (alert.kind === 'workflow_run_failed' && alert.workflowRunId) {
    return { to: `/admin/automations?tab=workflows&failedRuns=1&run=${alert.workflowRunId}` }
  }
  if (alert.kind === 'task_set_health' && alert.taskSetId) {
    return { to: `/admin/automations/batch-jobs/${encodeURIComponent(alert.taskSetId)}` }
  }
  if (alert.kind === 'task_due') return { to: alert.taskId ? `/comms/tasks/${encodeURIComponent(alert.taskId)}` : '/comms/tasks' }
  if (alert.kind === 'task_assigned' && alert.projectId) {
    return { to: `/projects/${alert.projectId}/board` }
  }
  if (alert.kind === 'board_ticket_changed' && alert.projectId) {
    // The row says only that a watched ticket changed; opening it is how the
    // person learns which. A sweep's row may name no ticket: the board then.
    return { to: alert.taskId
      ? `/projects/${alert.projectId}/board?task=${encodeURIComponent(alert.taskId)}`
      : `/projects/${alert.projectId}/board` }
  }
  if (alert.kind === 'knowledge_published' && alert.projectId && alert.knowledgePageId) {
    return { to: `/projects/${alert.projectId}/docs?pageId=${alert.knowledgePageId}` }
  }
  if (alert.kind === 'knowledge_shared') {
    // Shared with me, not the owner's folder: the recipient cannot read the
    // space the page lives in, so a space-scoped address would 403. The
    // virtual folder is the only surface that lists it.
    return { to: '/knowledge-base/shared-with-me' }
  }
  if (alert.kind === 'agent_store') {
    // A submission opens its review; a decision or a removal opens the
    // listing's Manage tab, where the people behind it act on it. Spelled as
    // agent-store-view.ts spells them: a facade cannot import a feature.
    const store = alert.agentStore
    if (!store) return { to: '/admin/agent-store' }
    return store.reason === 'submitted'
      ? { to: `/admin/advanced/agent-store-review/${encodeURIComponent(store.versionId)}` }
      : { to: `/admin/agent-store/${encodeURIComponent(store.slug)}?tab=manage` }
  }
  if (alert.kind === 'approval_requested') {
    // An approval is answered on its card, in the conversation the card is
    // waiting in. The server names this reader's own copy (their room's, or
    // the one in their Personal Assistant conversation) as the row's channel,
    // thread and message, so the card is opened, not just its room. A row
    // with no card the reader can open has nowhere to be answered: there is
    // no list of approvals (docs/approval-gating-spec.md, "Core rules").
    // With a card, the message link below opens it.
    if (!alert.channelId) return null
  }
  if (alert.kind === 'team_invitation') {
    // Deliberately no destination: the row carries Accept itself, and the
    // only other place an invitation is offered is the team switcher, which
    // is a menu rather than a page. Opening the row marks it read.
    return null
  }
  if (alert.kind === 'call_missed' && alert.channelId) {
    // A missed call belongs to its channel's call record/message, never to a
    // reply thread. Keep this separate from generic mentions so this durable
    // attention kind has an explicit owning surface. `callId` travels in
    // state the same way `highlightMessageId` does for every other kind, so
    // the channel surface can jump straight to the call once it reads it.
    const state =
      alert.callId || alert.messageId
        ? {
            ...(alert.callId ? { highlightCallId: alert.callId } : {}),
            ...(alert.messageId ? { highlightMessageId: alert.messageId } : {}),
          }
        : undefined
    return { to: `/channels/${alert.channelId}`, state }
  }
  if (alert.channelId) {
    if (alert.threadId && alert.messageId) {
      return {
        to: `${buildChannelMessagePath({
          channelId: alert.channelId,
          threadId: alert.threadId,
          messageId: alert.messageId,
          rootMessageId: alert.rootMessageId,
        })}?messageId=${encodeURIComponent(alert.messageId)}`,
      }
    }
    if (alert.threadId && alert.rootMessageId) {
      return { to: `/channels/${alert.channelId}/threads/${alert.threadId}/replies/${alert.rootMessageId}` }
    }
    return {
      to: `/channels/${alert.channelId}`,
      state: alert.messageId ? { highlightMessageId: alert.messageId } : undefined,
    }
  }
  return null
}

// Commit a person's selection before an outgoing panel's close timer can
// replace it. Both alert surfaces share this router entry point.
export const navigateToAlert = (
  navigate: (to: To, options?: NavigateOptions) => void | Promise<void>, alert: UserAlertRecord,
): void => {
  const link = getAlertLink(alert)
  if (link) void navigate(link.to, { flushSync: true, state: link.state })
}
