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
  return <div data-testid="clients-mail-approval-form">
    <MailDraftForm draft={reviewedDraft} loading={loading} failed={failed} pending={pending} error={error}
      onSend={onSend} onCancel={onCancel} showHeading={showHeading} attachments={attachments} />
  </div>
}
