import { ApiClientError } from '@nessie/client-core'
import { outboxBodyLimit, type CommsConversationDetail, type CommsEmailDraft } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import type { usePrepareOutbox } from '../../../facades/comms/prepare-outbox'
import type { UseDraftResult } from '../../../navigation/useDraft'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { outboxItemPath } from '../../../facades/comms/outbox-model'
import { unresolvedTemplateFields } from './outreach-templates/template-model'
import { emptyReplyDraft, type ReplyDraft } from './reply-draft-state'

type Conversation = CommsConversationDetail['conversation']

export function PrepareInOutboxButton({ conversation, stream, replyDraft, prepare, email, busy, hasFiles,
  onStart, onError }: {
  conversation: Conversation
  stream: Conversation['streams'][number] | undefined
  replyDraft: UseDraftResult<ReplyDraft>
  prepare: ReturnType<typeof usePrepareOutbox>
  email?: CommsEmailDraft | undefined
  busy: boolean
  hasFiles: boolean
  onStart: () => void
  onError: (message: string) => void
}) {
  const { t } = useTranslation('commsOutbox')
  const openRoute = useOpenRoute()
  const attempt = replyDraft.draft.outboxAttempt
  const anchorId = stream?.outboxReplyAnchorId
  if (!stream || (stream.provider !== 'email' && stream.provider !== 'sms' && stream.provider !== 'apple_business')
    || (attempt ? attempt.streamId !== stream.id : !anchorId)) return null
  const written = email?.body ?? replyDraft.draft.body
  const disabled = busy || prepare.isPending || (!attempt && (!written.trim() || hasFiles
    || unresolvedTemplateFields(written, replyDraft.draft.templateFields).length > 0
    || written.length > outboxBodyLimit(stream.provider)))
  const prepareOutbox = async () => {
    if (disabled) return
    if (!attempt && email && (email.inReplyToMessageId !== anchorId || email.streamId !== stream.id)) {
      onError(t('followup.changed'))
      return
    }
    const input = attempt ?? (anchorId ? {
      streamId: email?.streamId ?? stream.id,
      inReplyToMessageId: email?.inReplyToMessageId ?? anchorId,
      expectedRevision: email?.expectedRevision ?? conversation.revision,
      expectedSendFenceRevision: email?.expectedSendFenceRevision ?? conversation.sendFenceRevision,
      message: { body: written, ...(email ? { subject: email.subject } : {}) },
      idempotencyKey: crypto.randomUUID(),
    } : null)
    if (!input) return
    onStart()
    replyDraft.setDraft(current => ({ ...current, outboxAttempt: input }))
    try {
      await replyDraft.flush({ requireLocal: true })
      prepare.mutate(input, {
        onSuccess: ({ id }) => {
          replyDraft.clear(emptyReplyDraft())
          void openRoute(outboxItemPath(id, { view: 'to_review' }))
        },
        onError: cause => {
          const refused = cause instanceof ApiClientError && cause.status >= 400 && cause.status < 500
          if (refused) replyDraft.setDraft(current => ({ ...current, outboxAttempt: undefined }))
          onError(t(refused && cause.status === 409 ? 'followup.changed' : refused ? 'followup.refused' : 'followup.unknown'))
        },
      })
    } catch {
      replyDraft.setDraft(current => ({ ...current, outboxAttempt: undefined }))
      onError(t('followup.refused'))
    }
  }
  return <button className="admin-button admin-button-secondary admin-button-compact" type="button"
    disabled={disabled} onClick={() => void prepareOutbox()}>
    {t(attempt && !prepare.isPending ? 'followup.retry' : 'followup.prepare')}
  </button>
}
