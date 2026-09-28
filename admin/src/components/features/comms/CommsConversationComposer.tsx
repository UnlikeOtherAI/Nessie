import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import type { CommsConversationDetail, CommsMessage } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { TabBar } from '../../primitives/TabBar'
import { ComposerShell } from '../../shared/ComposerShell'
import { useCommsEndpoints, useCommsMutation } from '../../../facades/comms/hooks'
import { useCommsMetaStatus } from '../../../facades/comms/meta'
import { draftKey, useDraft } from '../../../navigation/useDraft'
import { CommsReplyContext, CommsWindowClosedNotice } from './CommsReplyContext'
import { isMetaProvider } from './provider-names'
import { classifyReplyFailure, type ReplyFailure } from './reply-failure'
import { isReplyWindowClosed, measureReply } from './reply-window'
import {
  beginReply,
  emptyReplyDraft,
  replyRequest,
  resetRejectedReply,
  retryFailedReply,
  settleReply,
  type ReplyDelivery,
  type ReplyDraft,
} from './reply-draft-state'

type ComposerMode = 'reply' | 'note'
type ComposerError = { message: string; endpointId: string | null }

/** The window line counts down without a request: re-read the clock every 30 seconds. */
const WINDOW_TICK_MS = 30_000

const useNow = (intervalMs: number): Date => {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), intervalMs)
    return () => window.clearInterval(timer)
  }, [intervalMs])
  return now
}

const latestInbound = (messages: CommsMessage[], streamId: string): CommsMessage | undefined =>
  messages.filter((message) => message.kind === 'inbound' && message.streamId === streamId)
    .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt) || right.id.localeCompare(left.id))[0]

export const CommsConversationComposer = ({
  conversation,
  messages,
}: {
  conversation: CommsConversationDetail['conversation']
  messages: CommsMessage[]
}) => {
  const { t, i18n } = useTranslation('comms')
  const mutation = useCommsMutation(conversation.id)
  const endpoints = useCommsEndpoints()
  const now = useNow(WINDOW_TICK_MS)
  const hasMetaStream = conversation.streams.some((stream) => isMetaProvider(stream.provider))
  const metaStatus = useCommsMetaStatus(hasMetaStream)
  // Null until the person picks a tab: the composer then opens on Reply
  // whenever a reply is possible — including the moment they take over.
  const [chosenMode, setMode] = useState<ComposerMode | null>(null)
  const [streamChoice, setStreamChoice] = useState('')
  const [error, setError] = useState<ComposerError | null>(null)
  const [notice, setNotice] = useState('')
  const noteDraft = useDraft(draftKey('comms-note', `${conversation.id}:${conversation.endpointId}`), {
    initial: '',
    local: { debounceMs: 300 },
    isEmpty: (value) => value.trim().length === 0,
    revive: (value) => typeof value === 'string' ? value : null,
  })
  const [initialReply] = useState<ReplyDraft>(emptyReplyDraft)
  const replyDraft = useDraft(draftKey('comms-reply', `${conversation.id}:${conversation.endpointId}`), {
    initial: initialReply,
    local: { debounceMs: 300 },
    isEmpty: (value) => value.body.trim().length === 0 && !value.submitted,
    revive: (value) => typeof value === 'object' && value !== null
      && 'body' in value && typeof value.body === 'string'
      && 'idempotencyKey' in value && typeof value.idempotencyKey === 'string'
      && 'submitted' in value
      ? value as ReplyDraft : null,
  })
  const submittedReply = replyDraft.draft.submitted
  const answerable = conversation.streams.filter((stream) =>
    endpoints.data?.endpoints.some((endpoint) => endpoint.id === stream.endpointId && endpoint.canReply))
  // A stream whose reply window has passed takes no reply until the customer
  // writes again; a reply already submitted keeps its stream to report on it.
  const replyStreams = answerable.filter((stream) => !isReplyWindowClosed(stream.replyWindow, now))
  const closedStream = replyStreams.length === 0 && !submittedReply ? answerable[0] : undefined
  const selectedStream = replyStreams.find((stream) => stream.id === streamChoice)
    ?? [...replyStreams].sort((left, right) => {
      const leftDate = latestInbound(messages, left.id)?.occurredAt ?? ''
      const rightDate = latestInbound(messages, right.id)?.occurredAt ?? ''
      return rightDate.localeCompare(leftDate)
    })[0]
  const displayStream = submittedReply
    ? conversation.streams.find((stream) => stream.id === submittedReply.streamId)
    : selectedStream
  const displayEndpoint = endpoints.data?.endpoints.find((endpoint) => endpoint.id === displayStream?.endpointId)
  const replyTo = selectedStream ? latestInbound(messages, selectedStream.id) : undefined
  const canReply = conversation.permissions.canReply && (replyStreams.length > 0 || Boolean(submittedReply))
  const canNote = conversation.permissions.canNote
  const activeMode = (chosenMode ?? 'reply') === 'reply' && canReply ? 'reply' : 'note'
  const usage = activeMode === 'reply' && displayStream
    ? measureReply(replyDraft.draft.body.trim(), displayStream.replyLimit, i18n.language)
    : null

  const fail = (failure: ReplyFailure) => setError({
    message: t(`reader.${failure.message}`),
    endpointId: failure.channelLink ? displayStream?.endpointId ?? null : null,
  })

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setNotice('')
    if (activeMode === 'note') {
      const body = noteDraft.draft.trim()
      if (!body) return
      try {
        await mutation.note.mutateAsync(body)
        noteDraft.clear()
      } catch { setError({ message: t('reader.actionError'), endpointId: null }) }
      return
    }
    const body = replyDraft.draft.body.trim()
    if (!body || !selectedStream || !replyTo || replyDraft.draft.submitted || usage?.over) return
    const submitted = beginReply(replyDraft.draft, {
      body,
      expectedRevision: conversation.revision,
      expectedSendFenceRevision: conversation.sendFenceRevision,
      streamId: selectedStream.id,
      inReplyToMessageId: replyTo.id,
    })
    replyDraft.setDraft(submitted)
    try {
      const result = await mutation.reply.mutateAsync(replyRequest(submitted.submitted!))
      if (result.deliveryState === 'sent') {
        replyDraft.clear(emptyReplyDraft())
        setNotice(t('reader.replySent'))
      } else {
        replyDraft.setDraft(settleReply(submitted, result.deliveryState as ReplyDelivery))
        setNotice(t(`reader.delivery.${result.deliveryState}`))
      }
    } catch (cause) {
      const failure = classifyReplyFailure(cause)
      replyDraft.setDraft(failure.draft === 'reset' ? resetRejectedReply(submitted) : settleReply(submitted, failure.draft))
      fail(failure)
    }
  }

  const checkDelivery = async () => {
    const submitted = replyDraft.draft.submitted
    if (!submitted) return
    setError(null)
    setNotice('')
    try {
      const result = await mutation.reply.mutateAsync(replyRequest(submitted))
      if (result.deliveryState === 'sent') {
        replyDraft.clear(emptyReplyDraft())
        setNotice(t('reader.replySent'))
      } else {
        replyDraft.setDraft(settleReply(replyDraft.draft, result.deliveryState as ReplyDelivery))
        setNotice(t(`reader.delivery.${result.deliveryState}`))
      }
    } catch (cause) {
      // A replay reports what it finds; only a definite refusal ends the send.
      const failure = classifyReplyFailure(cause)
      if (failure.draft === 'failed') {
        replyDraft.setDraft(settleReply(replyDraft.draft, 'failed'))
        fail(failure)
      } else {
        replyDraft.setDraft(settleReply(replyDraft.draft, 'delivery_unknown'))
        setError({ message: t('reader.deliveryUnknown'), endpointId: null })
      }
    }
  }

  if (!canNote && !canReply) return null
  return (
    <div className="shrink-0 border-t border-[color:var(--sep)] bg-[color:var(--panel)] px-[var(--page-gutter)] py-3">
      {closedStream && conversation.permissions.canReply ? (
        <CommsWindowClosedNotice
          extendedWindow={hasMetaStream && metaStatus.data?.humanAgentWindow === true}
          stream={closedStream}
        />
      ) : null}
      {canNote && canReply ? (
        <div className="mb-2">
          <TabBar
            ariaLabel={t('reader.composerMode')}
            items={[{ label: t('reader.reply'), value: 'reply' }, { label: t('reader.internalNote'), value: 'note' }]}
            onChange={setMode}
            size="sm"
            value={activeMode}
          />
        </div>
      ) : <div className="mb-2 text-xs font-semibold text-[color:var(--tx3)]">
        {activeMode === 'reply' ? t('reader.reply') : t('reader.internalNote')}
      </div>}
      {activeMode === 'reply' && replyStreams.length > 1 ? (
        <select
          aria-label={t('reader.replyAccount')}
          className="admin-input mb-2"
          disabled={Boolean(replyDraft.draft.submitted)}
          onChange={(event) => setStreamChoice(event.target.value)}
          value={selectedStream?.id ?? ''}
        >
          {replyStreams.map((stream) => (
            <option key={stream.id} value={stream.id}>
              {endpoints.data?.endpoints.find((endpoint) => endpoint.id === stream.endpointId)?.address
                ?? t('queue.accountUnavailable')} → {stream.customerAddress} · {stream.subject ?? conversation.topic}
            </option>
          ))}
        </select>
      ) : null}
      {activeMode === 'reply' && displayStream ? (
        <CommsReplyContext endpoint={displayEndpoint} now={now} stream={displayStream} />
      ) : null}
      <ComposerShell expandedByContent={Boolean(activeMode === 'reply'
        ? replyDraft.draft.body.trim() : noteDraft.draft.trim())} onSubmit={(event) => void submit(event)}>
        <textarea
          aria-label={activeMode === 'reply' ? t('reader.reply') : t('reader.internalNote')}
          className="comms-compose-editor mention-editor"
          disabled={activeMode === 'reply' && Boolean(replyDraft.draft.submitted)}
          onChange={(event) => activeMode === 'reply'
            ? replyDraft.setDraft({ ...replyDraft.draft, body: event.target.value })
            : noteDraft.setDraft(event.target.value)}
          placeholder={activeMode === 'reply' ? t('reader.replyPlaceholder') : t('reader.notePlaceholder')}
          rows={1}
          value={activeMode === 'reply' ? replyDraft.draft.body : noteDraft.draft}
        />
        <div className="admin-compose-bar text-xs text-[color:var(--tx3)]">
          {activeMode === 'reply'
            ? !displayStream ? t('reader.noReplyTarget') : null
            : t('reader.notePrivate')}
          {usage?.visible ? (
            <span
              className={`shrink-0 tabular-nums ${usage.over ? 'font-semibold text-[color:var(--danger-text)]' : ''}`}
              data-testid="reply-counter"
            >
              {t('composer.counter', { used: usage.usedLabel, max: usage.maxLabel })}
            </span>
          ) : null}
        </div>
        <div className="admin-compose-send-slot">
          <button
            aria-label={activeMode === 'reply' ? t('reader.sendReply') : t('reader.addNote')}
            className="admin-compose-send flex h-[30px] items-center justify-center rounded-lg bg-[color:var(--accent)] px-3 text-[var(--on-accent)] disabled:opacity-50"
            disabled={activeMode === 'reply'
              ? !replyDraft.draft.body.trim() || !replyTo || mutation.reply.isPending
                || Boolean(replyDraft.draft.submitted) || Boolean(usage?.over)
              : !noteDraft.draft.trim() || mutation.note.isPending}
            type="submit"
          >
            {activeMode === 'reply' ? t('reader.sendReply') : t('reader.addNote')}
          </button>
        </div>
      </ComposerShell>
      {activeMode === 'reply' && replyDraft.draft.submitted ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-[color:var(--tx3)]">
            {t(`reader.delivery.${replyDraft.draft.submitted.deliveryState ?? 'pending'}`)}
          </span>
          {replyDraft.draft.submitted.deliveryState === 'failed' ? (
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              onClick={() => replyDraft.setDraft(retryFailedReply(replyDraft.draft))}
              type="button"
            >
              {t('reader.retryFailed')}
            </button>
          ) : (
            <button className="admin-button admin-button-secondary admin-button-compact" disabled={mutation.reply.isPending} onClick={() => void checkDelivery()} type="button">
              {t('reader.checkDelivery')}
            </button>
          )}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-sm text-[color:var(--danger-text)]">
          {error.message}
          {error.endpointId ? (
            <>
              {' '}
              <Link className="underline" to={`/comms/accounts/${encodeURIComponent(error.endpointId)}`}>
                {t('reader.openChannel')}
              </Link>
            </>
          ) : null}
        </p>
      ) : null}
      {notice ? <p role="status" className="mt-2 text-sm text-[color:var(--tx3)]">{notice}</p> : null}
    </div>
  )
}
