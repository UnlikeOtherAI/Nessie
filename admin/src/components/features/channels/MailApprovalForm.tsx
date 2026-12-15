import { useTranslation } from 'react-i18next'
import type { EmailDraftPreview } from '@nessie/schemas'
import { MailDraftForm } from './MailDraftForm'
import { CommsAttachments } from '../comms/CommsMessageAttachments'
import { CommsAttachmentActionsContext } from '../comms/comms-attachment-actions'
import { useAttachmentViewer } from '../../shared/AttachmentViewer'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useOverlayOwner } from '../../overlays/overlay-owner'

/** Frozen proposals share the email form and authorized attachment viewer with editable replies. */
export const MailApprovalForm = ({ draft, loading, failed, pending, error, onSend, onCancel, showHeading = true }: {
  draft?: EmailDraftPreview; loading: boolean; failed: boolean; pending: boolean; error: string | null
  onSend: () => void; onCancel: () => void; showHeading?: boolean
}) => {
  const { t: comms, i18n } = useTranslation('comms')
  const { token } = useAuthSession()
  const owner = useOverlayOwner()
  const { attachmentViewer, openAttachment } = useAttachmentViewer(token, { blocking: Boolean(owner) })
  const reviewedDraft = failed ? undefined : draft
  const attachments = reviewedDraft ? <>
    {reviewedDraft.attachments?.length ? <CommsAttachmentActionsContext.Provider
      value={{ open: openAttachment, retry: null, retrying: null }}>
      <CommsAttachments attachments={reviewedDraft.attachments} provider="email" spaced />
    </CommsAttachmentActionsContext.Provider> : null}
    {attachmentViewer}
  </> : null
  const replyContext = reviewedDraft ? <>
    {reviewedDraft.replyReference && !reviewedDraft.coveredEmails ? <p className="mb-2 text-xs text-[color:var(--tx3)]">
      {comms('sender.selected', { count: reviewedDraft.replyReference.coveredCount })}
      {' · '}{new Date(reviewedDraft.replyReference.occurredAt).toLocaleString(i18n.language)}
    </p> : null}
    {reviewedDraft.coveredEmails ? <details className="mb-2 text-xs text-[color:var(--tx3)]">
      <summary>{comms('sender.selected', { count: reviewedDraft.coveredEmails.length })}
        {reviewedDraft.replyReference
          ? ` · ${new Date(reviewedDraft.replyReference.occurredAt).toLocaleString(i18n.language)}` : ''}
      </summary>
      <ul className="mt-1 space-y-1">
        {reviewedDraft.coveredEmails.map((email) => <li key={email.id}>
          {email.subject} · {new Date(email.occurredAt).toLocaleString(i18n.language)}
          {email.replyTarget ? ` · ${comms('sender.replyTarget')}` : ''}
        </li>)}
      </ul>
    </details> : null}
  </> : null
  return <div data-testid="clients-mail-approval-form">
    <MailDraftForm draft={reviewedDraft} loading={loading} failed={failed} pending={pending} error={error}
      onSend={onSend} onCancel={onCancel} showHeading={showHeading}
      attachments={attachments} replyContext={replyContext} />
  </div>
}
