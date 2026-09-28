import { useState, type FormEvent } from 'react'
import { ApiClientError } from '@nessie/client-core'
import type { CommsConversationDetail, CommsMessage } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { TabBar } from '../../primitives/TabBar'
import { ComposerShell } from '../../shared/ComposerShell'
import { useCommsEndpoints, useCommsMutation } from '../../../facades/comms/hooks'
import { SavedReplyPicker } from './SavedReplyPicker'
import { SaveAsReply } from './SaveAsReply'
import { draftKey, useDraft } from '../../../navigation/useDraft'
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
  const { t } = useTranslation('comms')
  const mutation = useCommsMutation(conversation.id)
  const endpoints = useCommsEndpoints()
  const [mode, setMode] = useState<ComposerMode>(conversation.permissions.canReply ? 'reply' : 'note')
  const [streamChoice, setStreamChoice] = useState('')
  const [error, setError] = useState('')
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
  const replyStreams = conversation.streams.filter((stream) =>
    endpoints.data?.endpoints.some((endpoint) => endpoint.id === stream.endpointId && endpoint.canReply))
  const selectedStream = replyStreams.find((stream) => stream.id === streamChoice)
    ?? replyStreams.sort((left, right) => {
      const leftDate = latestInbound(messages, left.id)?.occurredAt ?? ''
      const rightDate = latestInbound(messages, right.id)?.occurredAt ?? ''
      return rightDate.localeCompare(leftDate)
    })[0]
  const displayStream = replyDraft.draft.submitted
    ? conversation.streams.find((stream) => stream.id === replyDraft.draft.submitted?.streamId)
    : selectedStream
  const displayEndpoint = endpoints.data?.endpoints.find((endpoint) => endpoint.id === displayStream?.endpointId)
  const selectedEndpoint = endpoints.data?.endpoints.find((endpoint) => endpoint.id === selectedStream?.endpointId)
  const replyTo = selectedStream ? latestInbound(messages, selectedStream.id) : undefined
  const canReply = conversation.permissions.canReply && replyStreams.length > 0
  const canNote = conversation.permissions.canNote
  const activeMode = mode === 'reply' && canReply ? 'reply' : 'note'

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    setNotice('')
    if (activeMode === 'note') {
      const body = noteDraft.draft.trim()
      if (!body) return
      try {
        await mutation.note.mutateAsync(body)
        noteDraft.clear()
      } catch { setError(t('reader.actionError')) }
      return
    }
    const body = replyDraft.draft.body.trim()
    if (!body || !selectedStream || !replyTo || replyDraft.draft.submitted) return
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
      if (cause instanceof ApiClientError && cause.code === 'DELIVERY_UNKNOWN') {
        replyDraft.setDraft(settleReply(submitted, 'delivery_unknown'))
        setError(t('reader.deliveryUnknown'))
      } else if (cause instanceof ApiClientError && cause.code === 'EMAIL_THREADING_UNAVAILABLE') {
        replyDraft.setDraft(resetRejectedReply(submitted))
        setError(t('reader.threadingUnavailable'))
      } else if (cause instanceof ApiClientError && cause.status === 409) {
        replyDraft.setDraft(resetRejectedReply(submitted))
        setError(t('reader.replyChanged'))
      } else if (cause instanceof ApiClientError && cause.status === 422) {
        replyDraft.setDraft(settleReply(submitted, 'failed'))
        setError(t('reader.replyError'))
      } else {
        replyDraft.setDraft(settleReply(submitted, 'delivery_unknown'))
        setError(t('reader.deliveryUnknown'))
      }
    }
  }

  const checkDelivery = async () => {
    const submitted = replyDraft.draft.submitted
    if (!submitted) return
    setError('')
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
      if (cause instanceof ApiClientError && cause.status === 422) {
        replyDraft.setDraft(settleReply(replyDraft.draft, 'failed'))
        setError(t('reader.replyError'))
      } else {
        replyDraft.setDraft(settleReply(replyDraft.draft, 'delivery_unknown'))
        setError(t('reader.deliveryUnknown'))
      }
    }
  }

  if (!canNote && !canReply) return null
  return (
    <div className="shrink-0 border-t border-[color:var(--sep)] bg-[color:var(--panel)] px-[var(--page-gutter)] py-3">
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
        <p className="mb-2 text-xs text-[color:var(--tx3)] [overflow-wrap:anywhere]">
          {t('reader.fromTo', {
            from: displayEndpoint?.address ?? t('queue.accountUnavailable'),
            to: displayStream.customerAddress,
          })}
        </p>
      ) : null}
      {activeMode === 'reply' && selectedEndpoint ? <div className="mb-2 grid gap-2">
        <SavedReplyPicker
          disabled={Boolean(replyDraft.draft.submitted) || mutation.reply.isPending}
          onSelect={(body) => replyDraft.setDraft((current) => current.submitted ? current : {
            ...current,
            body: [current.body.trim(), body].filter(Boolean).join('\n\n'),
          })}
          teamId={selectedEndpoint.teamId}
        />
        <SaveAsReply body={replyDraft.draft.body}
          disabled={Boolean(replyDraft.draft.submitted) || mutation.reply.isPending}
          teamId={selectedEndpoint.teamId} />
      </div> : null}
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
        </div>
        <div className="admin-compose-send-slot">
          <button
            aria-label={activeMode === 'reply' ? t('reader.sendReply') : t('reader.addNote')}
            className="admin-compose-send comms-compose-send flex h-[30px] items-center justify-center rounded-lg bg-[color:var(--accent)] px-3 text-[var(--on-accent)] disabled:opacity-50"
            disabled={activeMode === 'reply'
              ? !replyDraft.draft.body.trim() || !replyTo || mutation.reply.isPending
                || Boolean(replyDraft.draft.submitted)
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
      {error ? <p role="alert" className="mt-2 text-sm text-[color:var(--danger-text)]">{error}</p> : null}
      {notice ? <p role="status" className="mt-2 text-sm text-[color:var(--tx3)]">{notice}</p> : null}
    </div>
  )
}
