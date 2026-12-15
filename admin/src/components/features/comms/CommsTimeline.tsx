import { VirtualTranscript } from '../../primitives/VirtualTranscript'
import { useMemo, useState } from 'react'
import type {
  CommsConversationDetail, CommsConversationRecord, CommsConversationServiceRequest, CommsCrmSuggestion, CommsMessage,
} from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useCommsEarlierMessages, useCommsMutation } from '../../../facades/comms/hooks'
import { useMarkCommsSeen } from '../../../facades/comms/seen'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useAttachmentViewer } from '../../shared/AttachmentViewer'
import { CommsAttachmentActionsContext, type CommsAttachmentActions } from './comms-attachment-actions'
import { useCommsChatScroll } from './useCommsChatScroll'
import { CommsMessageGroup } from './CommsMessageGroup'
import { buildVirtualTimeline, timelineDayLabel } from './timeline-groups'
import { useCommsCrmSuggestions } from '../../../facades/comms/crm-suggestions'
import { useCommsConversationServiceRequests } from '../../../facades/comms/services'
import { useCommsConversationRecords } from '../../../facades/comms/records'

/**
 * The conversation's messages, oldest first, as day-separated author runs
 * (docs/plans/2026-09-28-comms/inbox.md §4). It opens at the bottom, follows
 * new messages only while the reader is at the bottom, and keeps the reader's
 * place when earlier history loads above.
 */
export const CommsTimeline = ({
  conversation,
  latestMessages,
  nextMessagesCursor,
  translation,
  onCreateTicket,
}: {
  conversation: CommsConversationDetail['conversation']
  latestMessages: CommsMessage[]
  nextMessagesCursor?: string
  translation?: CommsConversationDetail['translation']
  /** Starts a ticket around one message; absent where the reader may not create one. */
  onCreateTicket?: (messageId: string) => void
}) => {
  const { t, i18n } = useTranslation('comms')
  const history = useCommsEarlierMessages(conversation.id, nextMessagesCursor)
  const crmSuggestions = useCommsCrmSuggestions(conversation.id, conversation.audience !== 'personal')
  const serviceRequests = useCommsConversationServiceRequests(conversation.id)
  const records = useCommsConversationRecords(conversation.id)
  const mutation = useCommsMutation(conversation.id)
  useMarkCommsSeen(conversation, latestMessages)
  const [error, setError] = useState('')
  const { token } = useAuthSession()
  const { attachmentViewer, openAttachment } = useAttachmentViewer(token)
  const [retrying, setRetrying] = useState<string | null>(null)
  const retryFiles = async (messageId: string) => {
    setError('')
    setRetrying(messageId)
    try {
      await mutation.retryFiles.mutateAsync(messageId)
    } catch { setError(t('reader.actionError')) } finally { setRetrying(null) }
  }
  // Rebuilt each render, as the groups below are: nothing under it is memoised.
  const attachmentActions: CommsAttachmentActions = {
    open: openAttachment,
    retry: conversation.permissions.canManage ? (messageId) => void retryFiles(messageId) : null,
    retrying,
  }
  const messages = useMemo(() => {
    const byId = new Map<string, CommsMessage>()
    for (const page of history.data?.pages ?? []) {
      for (const message of page.messages) byId.set(message.id, message)
    }
    for (const message of latestMessages) byId.set(message.id, message)
    return [...byId.values()].sort((left, right) =>
      left.occurredAt.localeCompare(right.occurredAt) || left.id.localeCompare(right.id))
  }, [history.data, latestMessages])
  const items = useMemo(() => buildVirtualTimeline(messages), [messages])
  const suggestionsByMessage = useMemo(() => {
    const byMessage = new Map<string, CommsCrmSuggestion[]>()
    for (const suggestion of crmSuggestions.data?.suggestions ?? []) {
      const rows = byMessage.get(suggestion.messageId) ?? []
      rows.push(suggestion)
      byMessage.set(suggestion.messageId, rows)
    }
    return byMessage
  }, [crmSuggestions.data])
  const serviceRequestsByMessage = useMemo(() => {
    const byMessage = new Map<string, CommsConversationServiceRequest[]>()
    for (const request of serviceRequests.data?.requests ?? []) {
      byMessage.set(request.inboundMessageId, [...(byMessage.get(request.inboundMessageId) ?? []), request])
    }
    return byMessage
  }, [serviceRequests.data])
  const recordsByMessage = useMemo(() => {
    const byMessage = new Map<string, CommsConversationRecord[]>()
    for (const record of records.data?.records ?? []) {
      byMessage.set(record.inboundMessageId, [...(byMessage.get(record.inboundMessageId) ?? []), record])
    }
    return byMessage
  }, [records.data])
  const flaggedMessageIds = useMemo(() => new Set(records.data?.flaggedMessageIds ?? []), [records.data])
  const { scroller, content, startPrepend, finishPrepend, onScroll } = useCommsChatScroll(conversation.id, messages)
  const hasEarlier = history.data ? history.hasNextPage : Boolean(nextMessagesCursor)
  const loadEarlier = async () => {
    startPrepend()
    try {
      if (history.data) await history.fetchNextPage()
      else await history.refetch()
      setError('')
    } catch {
      setError(t('reader.historyError'))
    } finally { finishPrepend() }
  }
  const disposition = async (message: CommsMessage) => {
    setError('')
    try {
      await mutation.disposition.mutateAsync({
        expectedRevision: conversation.revision,
        messageId: message.id,
        reverse: message.replyDisposition === 'no_reply_needed',
      })
    } catch { setError(t('reader.actionError')) }
  }
  const now = new Date()
  return (
    // Positioned, so a visually hidden label deep in the history scrolls and
    // clips with it instead of stretching the page beneath the reader.
    <CommsAttachmentActionsContext.Provider value={attachmentActions}>
      <div
        className="relative min-h-0 flex-1 space-y-3 overflow-y-auto px-[var(--page-gutter)] py-4"
        onScroll={onScroll}
        ref={scroller}
      >
        <div className="space-y-3" ref={content}>
        {hasEarlier ? (
          <div className="text-center">
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              disabled={history.isFetching || history.isFetchingNextPage}
              onClick={() => void loadEarlier()}
              type="button"
            >
              {history.isFetching ? t('reader.historyLoading') : t('reader.earlierMessages')}
            </button>
          </div>
        ) : null}
        {error || history.isError ? (
          <p role="alert" className="text-center text-sm text-[color:var(--danger-text)]">
            {error || t('reader.historyError')}
          </p>
        ) : null}
        {messages.length === 0 ? (
          <p className="text-sm text-[color:var(--tx3)]">{t('reader.noMessages')}</p>
        ) : <VirtualTranscript items={items} scopeKey={conversation.id}
          gap={(item) => item.kind === 'day' || item.last ? 12 : 4}
          itemKey={(item) => item.key} renderItem={(item) => item.kind === 'day' ? (
          <div className="comms-day-separator" key={item.key}>
            <span>
              {timelineDayLabel(item.day, {
                now, locale: i18n.language, today: t('timeline.today'), yesterday: t('timeline.yesterday'),
              })}
            </span>
          </div>
        ) : (
          <CommsMessageGroup
            conversation={conversation}
            key={item.key}
            messages={[item.message]}
            showMeta={item.first}
            showAvatar={item.last}
            onDisposition={(message) => void disposition(message)}
            onCreateTicket={onCreateTicket}
            serviceRequestsByMessage={serviceRequestsByMessage}
            recordsByMessage={recordsByMessage}
            flaggedMessageIds={flaggedMessageIds}
            suggestionsByMessage={suggestionsByMessage}
            translation={translation}
          />
        )} />}
        {crmSuggestions.isError || crmSuggestions.data?.reviewStatus === 'deferred' ? (
          // A small line, because it carries a remedy; a review in progress says nothing.
          <p className="text-center text-xs text-[color:var(--tx3)]" role={crmSuggestions.isError ? 'alert' : undefined}>
            {t('crmSuggestions.checkDeferred')}
            <span aria-hidden="true"> · </span>
            <button className="text-[color:var(--lnk)] underline" disabled={crmSuggestions.retry.isPending}
              onClick={() => crmSuggestions.retry.mutate(undefined)} type="button">
              {t('crmSuggestions.retry')}
            </button>
            {crmSuggestions.retry.isError ? (
              <span className="ml-1 text-[color:var(--danger-text)]" role="alert">{t('crmSuggestions.retryFailed')}</span>
            ) : null}
          </p>
        ) : null}
        </div>
      </div>
      {attachmentViewer}
    </CommsAttachmentActionsContext.Provider>
  )
}
