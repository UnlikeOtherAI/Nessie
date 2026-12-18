import { ApiClientError } from '@nessie/client-core'
import { useTranslation } from 'react-i18next'
import { useConversation, useGuestThreadRoom } from '../../../../facades/threads/hooks'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { useTicketWorkThreadGate } from '../../../../facades/ticket-work/hooks'
import { QueryState } from '../../../shared/QueryState'
import { WorkThreadReadOnlyNotice } from '../../ticket-work/WorkThreadReadOnlyNotice'
import type { useChannelWorkspaceScope, ChannelWorkspaceScope } from './useChannelWorkspaceScope'

/** A private conversation must match the room before any transcript or reply read.
 * In a public room, a withheld ticket record still permits a read-only transcript. */
export function useThreadPosting(route: ReturnType<typeof useChannelWorkspaceScope>, scope?: ChannelWorkspaceScope) {
  const { t } = useTranslation('channels')
  const { activeChannel, threadId } = route
  const { me } = useAuthSession()
  // Dashboard conversations have their own access check and no agent thread record.
  const check = Boolean(activeChannel && threadId && !scope?.channel.dashboardId && !scope?.activityOnly
    && (scope || threadId !== activeChannel.defaultThreadId))
  const guest = check && me?.context.standing === 'guest'
  const room = useGuestThreadRoom(guest ? threadId : undefined, activeChannel?.id)
  const query = useConversation(check && !guest ? threadId : undefined)
  const current = check && !guest && !query.isPlaceholderData && !query.isError ? query.data : undefined
  const record = current?.id === threadId && current?.channel.id === activeChannel?.id ? current : null
  const privateRoom = activeChannel?.type === 'dm' && !activeChannel.isGroupDm
  // Marking messages read invalidates the conversation. A withheld record has no cached data,
  // so that refetch temporarily changes its status from error to pending. Keep the room-scoped
  // permission check active throughout, or mounting the transcript starts another read loop.
  const withheld = !privateRoom && !current && query.isFetched
  const needsGate = check && !guest && Boolean(record?.ticket || withheld)
  const gate = useTicketWorkThreadGate(threadId, needsGate, activeChannel?.id)
  const work = needsGate && !gate.isError && !gate.isPlaceholderData ? gate.data : undefined
  const unavailable = t('userInfo.conversationUnavailable')
  const waiting = (request: typeof query | typeof gate | typeof room, mismatch = false) => {
    const error = request.error
    const denied = error instanceof ApiClientError && (error.status === 403 || error.status === 404)
    return <QueryState query={{
      isError: request.isError && !denied, isLoading: !request.isError && !mismatch, refetch: request.refetch,
    }} isEmpty={denied || mismatch} emptyLabel={unavailable}
      errorLabel={unavailable} loadingLabel={t('messageFeed.loading')}>{() => null}</QueryState>
  }
  if (guest) {
    const verified = room.data && !room.isPlaceholderData && !room.isError
    return { blocked: verified ? null : waiting(room), conversationRecord: null, pending: null,
      replyNotice: null, workThread: null }
  }
  // Withheld work details are normal for visitors. The scoped gate must
  // verify the route before mounting either the feed or its reply panel.
  const blocked = check && !record && work === undefined
    ? waiting(needsGate ? gate : query, Boolean(current)) : null
  const checking = check && (needsGate ? work === undefined : !record)
  const workThread = work ? {
    messageOutcome: work.messageOutcome,
    readOnly: !work.viewerCanPost,
    taskTitle: work.taskTitle,
    ticketHref: `/projects/${work.projectId}/board?task=${encodeURIComponent(work.taskId)}`,
  } : null
  const pending = checking ? waiting(needsGate ? gate : query) : null
  const replyNotice = workThread?.readOnly ? <WorkThreadReadOnlyNotice {...workThread} /> : pending
  return { blocked, conversationRecord: record ?? null, pending, replyNotice, workThread }
}
