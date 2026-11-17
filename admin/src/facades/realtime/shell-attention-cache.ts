import { seedCompositeMember, seedCompositeData, seedCompositeRefusal } from '../composite-cache'
import type { CompositeRefusal } from '@nessie/schemas'
import type { QueryClient, InfiniteData } from '@tanstack/react-query'
import type { BillingAccess, MeResponse } from '@nessie/schemas'
import type { PresenceListResponse, UnreadDirectMessagesResponse, WorkflowRunRecord } from '../../lib/api-client'
import type { AttentionSummary } from '../alerts/hooks'
import type { ThreadActivityResponse } from '../threads/activity-hooks'
import type { Banner, NewsFeed } from '../announcements/hooks'
import { alertKeys } from '../alerts/keys'
import { threadKeys } from '../threads/keys'
import { presenceKeys } from '../presence/keys'
import { workflowKeys } from '../workflows/keys'
import { announcementKeys } from '../announcements/hooks'
import { billingKeys } from '../billing/keys'
import { authKeys } from '../auth/keys'

export type ShellAttention = {
  refusals?: Record<string, CompositeRefusal>
  sessionMe?: MeResponse
  billingAccess?: BillingAccess | null
  summary?: AttentionSummary
  unreadDirectMessages?: UnreadDirectMessagesResponse
  threadActivity?: ThreadActivityResponse
  presence?: PresenceListResponse
  failedWorkflowRuns?: WorkflowRunRecord[]
  archiveAccess?: { visible: boolean; canArchive: boolean }
  banner?: Banner | null
  news?: NewsFeed
}

/** Session preferences must reach FocusModeProvider above the per-team client. */
export const seedShellAttention = (client: QueryClient, sessionClient: QueryClient, data: ShellAttention): void => {
  const me = data.sessionMe ?? sessionClient.getQueryData<MeResponse>(authKeys.me)
  seedCompositeMember(sessionClient, authKeys.me, data, 'sessionMe')
  if (!me) return
  const billingKey = billingKeys.access(me.user.id, me.context.organizationId, me.context.teamId, me.session.sessionId)
  seedCompositeMember(client, billingKey, data, 'billingAccess')
  seedCompositeMember(sessionClient, billingKey, data, 'billingAccess')
  for (const [key, member] of [[alertKeys.summary, 'summary'], [presenceKeys.all, 'presence'],
    [workflowKeys.failedRuns, 'failedWorkflowRuns'], [announcementKeys.banner, 'banner'],
    [announcementKeys.newsSummary(me.user.id), 'news'],
    [authKeys.teamArchiveAccess(me.user.id, me.context.organizationId, me.context.teamId), 'archiveAccess']] as const) {
    seedCompositeMember(client, key, data, member)
  }
  const unreadKey = threadKeys.unreadDirectMessages
  if (data.refusals?.unreadDirectMessages) seedCompositeRefusal(client, unreadKey, data.refusals.unreadDirectMessages)
  else if (data.unreadDirectMessages) seedCompositeData(client, unreadKey, data.unreadDirectMessages.items)
  const activityKey = threadKeys.activity(false)
  if (data.refusals?.threadActivity) seedCompositeRefusal(client, activityKey, data.refusals.threadActivity)
  else if (data.threadActivity) {
    const current = client.getQueryData<InfiniteData<ThreadActivityResponse>>(activityKey)
    if (!current || current.pages.length <= 1) seedCompositeData(client, activityKey, {
      pages: [data.threadActivity], pageParams: [undefined] })
  }
}
