import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { NavigateOptions, To } from 'react-router-dom'
import {
  buildChannelMessagePath,
  buildEntityPath,
  supervisedConversationPath,
  type UserAlertRecord as SharedUserAlertRecord,
} from '@nessie/schemas'
import { devTaskPath } from '../../lib/dev-session-path'
import { parseSseEventData } from '../../lib/sse'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { DEEP_CRM_APP_PATH } from '../integrations/keys'
import { useEventStream } from '../realtime/event-stream'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { alertKeys } from './keys'
import { ATTENTION_REFRESH_MS, useAttentionSummary, type AttentionSummary } from './summary'
import { triggerUrl } from './trigger-url'

// The server-enforced shape (`UserAlertRecordSchema`, parsed on every
// response in `api/src/routes/alerts.ts`) rather than a hand-copied type —
// a field the server adds (like `callId`) reaches this client automatically
// instead of silently drifting out of the hand-written copy.
export type UserAlertRecord = SharedUserAlertRecord

export type { AttentionSummary }
export { useAttentionSummary }

/**
 * A page of alerts. The endpoint answers the shared paged-list contract, so
 * `data` is the array itself; the unread count is the attention summary's
 * answer (`useAttentionSummary`), never a field inside a page.
 */
export type AlertsListResponse = UserAlertRecord[]

/** Android also accepts the numeric spelling on links to the unread list. */
export const unreadAlertsOnly = (params: URLSearchParams): boolean => {
  const value = params.get('unread')
  return value === 'true' || value === '1'
}

type MarkAlertsReadResponse = {
  read: number
  unreadCount: number
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseAlertEventData = (frame: { data?: string }): Record<string, unknown> | null => {
  const parsed = parseSseEventData(frame as unknown as Event)
  if (!isRecord(parsed)) return null
  return parsed.type === 'event' && isRecord(parsed.data) ? parsed.data : parsed
}

const alertList = (limit: number, unreadOnly: boolean) => ({
  path: withQueryParams('/api/v1/messaging/alerts', { limit, unread: unreadOnly }),
  queryKey: alertKeys.list(limit, unreadOnly),
  refetchInterval: ATTENTION_REFRESH_MS,
})

export const useAlerts = (options?: { limit?: number; unreadOnly?: boolean }) =>
  useApiQuery<AlertsListResponse>(alertList(options?.limit ?? 50, options?.unreadOnly ?? false))

/** The summary owns the closed badge. Only the open menu needs a polling observer. */
export const useBellAlerts = (limit: number, open: boolean) => {
  const api = useApiClient()
  const client = useQueryClient()
  const { path, queryKey, refetchInterval } = alertList(limit, false)
  const options = { queryKey, staleTime: ATTENTION_REFRESH_MS, gcTime: ATTENTION_REFRESH_MS }
  const rows = useApiQuery<AlertsListResponse>({
    ...options, path, refetchInterval, enabled: open, subscribed: open,
  })
  const warm = () => {
    if (!open) void client.prefetchQuery({ ...options, queryFn: () => api.get<AlertsListResponse>(path) })
  }
  return { rows, warm }
}

export const useMarkAlertsRead = (onError?: (error: Error) => void) =>
  useApiMutation({
    invalidate: [alertKeys.all],
    onError,
    mutationFn: (
      api,
      input: {
        ids?: string[]
        all?: boolean
        surface?: { kind: 'task_assigned' | 'knowledge_published'; projectId: string }
      },
    ) =>
      api.post<MarkAlertsReadResponse>(
        '/api/v1/messaging/alerts/read',
        input.all ? { all: true } : input.surface ? { surface: input.surface } : { ids: input.ids ?? [] },
      ),
  })

export const useAlertEvents = (): void => {
  const queryClient = useQueryClient()
  const { me } = useAuthSession()
  const currentUserId = me?.user.id

  const onFrame = useCallback((frame: { data?: string; event?: string }): void => {
    if (!currentUserId || !frame.data || (frame.event !== 'alert.created' && frame.event !== 'alert.read')) return
    const data = parseAlertEventData(frame)
    if (data && data.userId === currentUserId) {
      void queryClient.invalidateQueries({ queryKey: alertKeys.all })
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
  if (alert.kind === 'supervisor_concern') {
    // The conversation, in the supervisors' reader, opened at that one. A row
    // whose summary could not be read opens People, where every reader starts.
    const concern = alert.supervisorConcern
    return { to: concern ? supervisedConversationPath(concern.memberUserId, concern.threadId) : '/admin/people' }
  }
  if (alert.kind === 'safeguarding_case') {
    // The case, on Super users › Safeguarding; its route checks the flag again.
    const waiting = alert.safeguardingCase
    return { to: waiting ? `/admin/advanced/safeguarding/${encodeURIComponent(waiting.caseId)}`
      : '/admin/advanced/safeguarding' }
  }
  if (alert.kind === 'local_inference_health' && alert.localInferenceHostId) {
    // The explicit host fragment is an in-context repair doorway, rather than
    // a generic settings landing page that makes the custodian search their
    // own device list. The AI plans tab is also required: Connected accounts
    // opens on Mail and calendar by default.
    return { to: `/settings/accounts?tab=ai#local-inference-host-${alert.localInferenceHostId}` }
  }
  if (alert.kind === 'calendar_shift') {
    // The shift itself, with Can't make it and who else is on it. One that was removed opens the person's own calendar.
    // Spelled as `calendarEventPath` spells it: a facade cannot import a component's file.
    const eventId = alert.calendarShift?.eventId
    return { to: eventId ? `/calendar/events/${encodeURIComponent(eventId)}` : '/calendar' }
  }
  if (alert.kind === 'connection_health') {
    // Connected accounts › Email, where the account has its Sign in again or
    // Allow calendar. A family maps this address to its own Me page.
    return { to: '/settings/accounts?tab=mail' }
  }
  if (alert.kind === 'mail_delivery') {
    // The customer's conversation for a reply to one, otherwise the mailbox it left from.
    // Spelled as facades/mail/hooks.ts spells it: that facade reads mail, which a bell must not load.
    const mail = alert.mailDelivery
    if (alert.commsConversationId) return { to: `/comms/conversations/${alert.commsConversationId}` }
    return { to: mail ? `/channels/inbox/mail/${mail.source}/${encodeURIComponent(mail.accountId)}` : '/channels/inbox' }
  }
  if (alert.kind === 'agent_model_health' && alert.actorAgentId) {
    // The agent's own page, where its model is chosen.
    return { to: `/admin/agents/${encodeURIComponent(alert.actorAgentId)}` }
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
  if (alert.kind === 'trigger_health' && alert.triggerId) {
    // The trigger's own screen, rather than a list the reader has to search.
    return { to: triggerUrl(alert.triggerId) }
  }
  if (alert.kind === 'automatic_membership_health' && alert.automaticMembershipRuleId) {
    // Automatic access has one home: Admin › People › Automatic team access
    // tab. The rule id is retained as URL state so the shared panel can put
    // the precise reauthorization control in view after a cold bell click.
    return {
      to: `/admin/people?tab=automatic&automaticMembershipRule=${alert.automaticMembershipRuleId}`,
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
    // Where the cause is fixed: the channel's page, with its Reconnect or its
    // settings, or the conversation, with Take over and Resume auto replies. A
    // row whose summary could not be read still opens Clients rather than nothing.
    const reason = alert.clientsAttention?.reason
    const aboutChannel = reason === 'channel_needs_reconnecting' || reason === 'service_paused'
      || reason === 'website_chat_busy'
    if (aboutChannel && alert.commsEndpointId) {
      return { to: `/comms/accounts/${alert.commsEndpointId}` }
    }
    if (reason && !aboutChannel && alert.commsConversationId) {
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
  if (alert.kind === 'task_due') {
    if (!alert.taskId && alert.financeCompliance) {
      return {
        to: `/finance/live/compliance?entityId=${encodeURIComponent(alert.financeCompliance.entityId)}`,
      }
    }
    return { to: alert.taskId ? `/comms/tasks/${encodeURIComponent(alert.taskId)}` : '/comms/tasks' }
  }
  if ((alert.kind === 'task_assigned' || alert.kind === 'board_ticket_changed') && alert.projectId) {
    // The row says only that a watched ticket changed; opening it is how the
    // person learns which. A sweep's row may name no ticket: the board then.
    return { to: alert.taskId
      ? buildEntityPath('ticket', { projectId: alert.projectId, id: alert.taskId })
        ?? `/projects/${alert.projectId}/board`
      : `/projects/${alert.projectId}/board` }
  }
  if (alert.kind === 'knowledge_published' && alert.projectId && alert.knowledgePageId) {
    return { to: `/projects/${alert.projectId}/docs?pageId=${alert.knowledgePageId}` }
  }
  if (alert.kind === 'knowledge_shared') {
    // Resolve the item as this recipient. A missing or revoked item leaves the
    // reader in Shared with me without requesting the owner's folder.
    const page = alert.knowledgePageId
    return { to: '/knowledge-base/shared-with-me' + (page ? `?pageId=${encodeURIComponent(page)}` : '') }
  }
  if (alert.kind === 'approval_requested' && alert.channelId) {
    // An approval belongs to the conversation its card is waiting in, which is
    // now the only place it can be answered. A request raised with no channel
    // of its own — a paired agent asking to publish — is given one when its
    // card is written into the approver's assistant conversation, so the
    // channel is set by the time this row is read.
    return { to: `/channels/${alert.channelId}` }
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
  navigate: (to: To, options?: NavigateOptions) => void | Promise<void>, alert: UserAlertRecord, originKey?: string,
): void => {
  const link = getAlertLink(alert)
  if (!link) return
  const state = originKey && alert.kind === 'knowledge_shared'
    ? { interfaceChatOriginKey: originKey } : link.state
  void navigate(link.to, { flushSync: true, state })
}
