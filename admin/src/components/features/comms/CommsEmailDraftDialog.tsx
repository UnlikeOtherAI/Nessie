import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsEmailDraft, CommsEmailDraftInput } from '@nessie/schemas'
import { useCommsEmailDraft } from '../../../facades/comms/email-draft'
import type { UseDraftResult } from '../../../navigation/useDraft'
import { Dialog } from '../../shared/Dialog'
import { MailDraftForm } from '../channels/MailDraftForm'
import type { ReplyDraft } from './reply-draft-state'
import { useEmailComposerMedia } from './useEmailComposerMedia'
import { classifyReplyFailure } from './reply-failure'

export const usePrepareCommsEmailDraft = (conversationId: string, draft: UseDraftResult<ReplyDraft>,
  open: () => void, onProblem: (message: string, billingRecovery?: boolean) => void) => {
  const { t } = useTranslation('comms')
  const mutation = useCommsEmailDraft(conversationId)
  return {
    isPending: mutation.isPending,
    prepare: (input: CommsEmailDraftInput) => {
      if (draft.draft.aiEmail) { open(); return }
      mutation.mutate(input, {
        onSuccess: (prepared) => {
          draft.setDraft((current) => ({ ...current, aiEmail: prepared }))
          void draft.flush()
          open()
        },
        onError: (cause) => {
          const failure = classifyReplyFailure(cause)
          const message = failure.message === 'deliveryUnknown' || failure.message === 'replyError'
            ? t('composer.aiEmailError') : t(`reader.${failure.message}`)
          onProblem(message, failure.billingRecovery)
        },
      })
    },
  }
}

/** The email widget owns immediate persistence of its edits and dismissal. */
export const CommsEmailDraftDialog = ({
  draft, open, pending, sending = false, error, attachments, sendError, signature, prepareAction, onClose, onSend,
}: {
  draft: UseDraftResult<ReplyDraft>; open: boolean; pending: boolean; error: string | null
  attachments: ReactNode
  sendError?: unknown
  sending?: boolean
  /** The signature the person sending it signs with, under the body. */
  prepareAction?: ReactNode
  signature?: ReactNode
  onClose: () => void; onSend: (email: CommsEmailDraft) => void
}) => {
  const { t } = useTranslation('comms')
  const media = useEmailComposerMedia()
  const email = draft.draft.aiEmail
  return <Dialog dismissDisabled={sending} open={open && Boolean(email)} size="lg" title={t('composer.emailDraft')}
    onClose={() => { void draft.flush(); onClose() }}>
    <MailDraftForm draft={email ? { ...email, text: email.body } : undefined}
      attachments={attachments} loading={false} failed={false} pending={pending} error={error}
      media={open ? media : undefined} sendError={sendError} signature={signature}
      onBodyChange={(body) => {
        draft.setDraft((current) => ({ ...current,
          aiEmail: current.aiEmail ? { ...current.aiEmail, body } : undefined }))
        void draft.flush()
      }}
      onCancel={() => {
        draft.setDraft((current) => ({ ...current, aiEmail: undefined }))
        void draft.flush()
        onClose()
      }}
      onSend={() => { if (email) onSend(email) }} />
    {prepareAction}
  </Dialog>
}
