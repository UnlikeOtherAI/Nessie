import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CommsConversationDetail, CommsMessage } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useCommsEarlierMessages, useCommsMutation } from '../../../facades/comms/hooks'
import { CommsMessageBubble } from './CommsMessageBubble'

export const CommsTimeline = ({
  conversation,
  latestMessages,
  nextMessagesCursor,
}: {
  conversation: CommsConversationDetail['conversation']
  latestMessages: CommsMessage[]
  nextMessagesCursor?: string
}) => {
  const { t } = useTranslation('comms')
  const history = useCommsEarlierMessages(conversation.id, nextMessagesCursor)
  const mutation = useCommsMutation(conversation.id)
  const scroller = useRef<HTMLDivElement | null>(null)
  const previousHeight = useRef<number | null>(null)
  const renderedConversation = useRef<string | null>(null)
  const nearBottom = useRef(true)
  const [error, setError] = useState('')
  const messages = useMemo(() => {
    const byId = new Map<string, CommsMessage>()
    for (const page of history.data?.pages ?? []) {
      for (const message of page.messages) byId.set(message.id, message)
    }
    for (const message of latestMessages) byId.set(message.id, message)
    return [...byId.values()].sort((left, right) =>
      left.occurredAt.localeCompare(right.occurredAt) || left.id.localeCompare(right.id))
  }, [history.data, latestMessages])
  useLayoutEffect(() => {
    const element = scroller.current
    if (!element) return
    if (renderedConversation.current !== conversation.id) {
      renderedConversation.current = conversation.id
      previousHeight.current = null
      nearBottom.current = true
      element.scrollTop = element.scrollHeight
      return
    }
    if (previousHeight.current !== null) {
      element.scrollTop += element.scrollHeight - previousHeight.current
      previousHeight.current = null
      return
    }
    if (nearBottom.current) element.scrollTop = element.scrollHeight
  }, [conversation.id, messages])
  const providerOf = useMemo(
    () => new Map(conversation.streams.map((stream) => [stream.id, stream.provider])),
    [conversation.streams],
  )
  const hasEarlier = history.data ? history.hasNextPage : Boolean(nextMessagesCursor)
  const loadEarlier = async () => {
    if (scroller.current) previousHeight.current = scroller.current.scrollHeight
    try {
      if (history.data) await history.fetchNextPage()
      else await history.refetch()
      setError('')
    } catch {
      previousHeight.current = null
      setError(t('reader.historyError'))
    }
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
  return (
    <div
      className="min-h-0 flex-1 space-y-3 overflow-y-auto px-[var(--page-gutter)] py-4"
      onScroll={(event) => {
        const element = event.currentTarget
        nearBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 72
      }}
      ref={scroller}
    >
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
      ) : messages.map((message) => (
        <div
          className={`flex ${message.kind === 'outbound'
            ? 'justify-end' : message.kind === 'note' ? 'justify-center' : 'justify-start'}`}
          key={message.id}
        >
          <CommsMessageBubble
            message={message}
            provider={providerOf.get(message.streamId ?? '') ?? conversation.provider}
          >
            {conversation.permissions.canUpdateState && message.kind === 'inbound'
              && (message.replyDisposition === 'needs_reply'
                || message.replyDisposition === 'no_reply_needed') ? (
                <button
                  className="mt-2 text-xs font-semibold text-[color:var(--accent)] underline"
                  disabled={mutation.disposition.isPending}
                  onClick={() => void disposition(message)}
                  type="button"
                >
                  {message.replyDisposition === 'no_reply_needed'
                    ? t('reader.restoreReplyNeeded') : t('reader.noReplyNeeded')}
                </button>
            ) : null}
          </CommsMessageBubble>
        </div>
      ))}
    </div>
  )
}
