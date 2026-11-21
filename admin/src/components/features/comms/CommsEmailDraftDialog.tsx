import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsEmailDraft } from '@nessie/schemas'
import type { UseDraftResult } from '../../../navigation/useDraft'
import { Dialog } from '../../shared/Dialog'
import { MailDraftForm } from '../channels/MailDraftForm'
import type { ReplyDraft } from './reply-draft-state'
import { useEmailComposerMedia } from './useEmailComposerMedia'

/** The email widget owns immediate persistence of its edits and dismissal. */
export const CommsEmailDraftDialog = ({ draft, open, pending, error, attachments, signature, onClose, onSend }: {
  draft: UseDraftResult<ReplyDraft>; open: boolean; pending: boolean; error: string | null
  attachments: ReactNode
  /** The signature the person sending it signs with, under the body. */
  signature?: ReactNode
  onClose: () => void; onSend: (email: CommsEmailDraft) => void
}) => {
  const { t } = useTranslation('comms')
  const media = useEmailComposerMedia()
  const email = draft.draft.aiEmail
  return <Dialog open={open && Boolean(email)} size="lg" title={t('composer.emailDraft')}
    onClose={() => { void draft.flush(); onClose() }}>
    <MailDraftForm draft={email ? { ...email, text: email.body } : undefined}
      attachments={attachments} loading={false} failed={false} pending={pending} error={error}
      media={media} signature={signature}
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
  </Dialog>
}
