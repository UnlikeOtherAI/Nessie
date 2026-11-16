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
  sessionMe: MeResponse
  billingAccess: BillingAccess | null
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
  const me = data.sessionMe
  sessionClient.setQueryData(authKeys.me, me)
  const billingKey = billingKeys.access(me.user.id, me.context.organizationId, me.context.teamId, me.session.sessionId)
  if (data.billingAccess !== null) {
    client.setQueryData(billingKey, data.billingAccess)
    sessionClient.setQueryData(billingKey, data.billingAccess)
  }
  if (data.summary) client.setQueryData(alertKeys.summary, data.summary)
  if (data.unreadDirectMessages) client.setQueryData(threadKeys.unreadDirectMessages, data.unreadDirectMessages.items)
  if (data.threadActivity) {
    // Do not splice a new first-page cursor into a paginated Inbox snapshot.
    const key = threadKeys.activity(false)
    const current = client.getQueryData<InfiniteData<ThreadActivityResponse>>(key)
    if (!current || current.pages.length <= 1) {
      client.setQueryData(key, { pages: [data.threadActivity], pageParams: [undefined] })
    }
  }
  if (data.presence) client.setQueryData(presenceKeys.all, data.presence)
  if (data.failedWorkflowRuns) client.setQueryData(workflowKeys.failedRuns, data.failedWorkflowRuns)
  if (data.archiveAccess) client.setQueryData(authKeys.teamArchiveAccess(me.user.id, me.context.organizationId, me.context.teamId),
    data.archiveAccess)
  if (data.banner !== undefined) client.setQueryData(announcementKeys.banner, data.banner)
  if (data.news) client.setQueryData(announcementKeys.newsSummary(me.user.id), data.news)
}
