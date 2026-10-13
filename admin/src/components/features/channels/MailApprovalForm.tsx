import { useTranslation } from 'react-i18next'
import type { EmailDraftPreview, PresentedAgentCardBlock } from '@nessie/schemas'
import { AgentCardBlocks, type AgentCardFieldValue } from './AgentCardBlocks'
import { visibleAgentCardMailFields } from './agent-card-mail-fields'
import { ChatCardShell } from './ChatCardShell'
import { CommsAttachments } from '../comms/CommsMessageAttachments'
import { CommsAttachmentActionsContext } from '../comms/comms-attachment-actions'
import { useAttachmentViewer } from '../../shared/AttachmentViewer'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useOverlayOwner } from '../../overlays/overlay-owner'
import { FormError } from '../../shared/FormActions'

/** Frozen Clients proposals use the canonical mail card renderer and original approval proof. */
export const MailApprovalForm = ({ draft, loading, failed, pending, error, onSend, onCancel, showHeading = true }: {
  draft?: EmailDraftPreview; loading: boolean; failed: boolean; pending: boolean; error: string | null
  onSend: () => void; onCancel: () => void
  showHeading?: boolean
}) => {
  const { token } = useAuthSession()
  const owner = useOverlayOwner()
  const { attachmentViewer, openAttachment } = useAttachmentViewer(token, { blocking: Boolean(owner) })
  const { t } = useTranslation('channels')
  const { t: common } = useTranslation('common')
  const { t: mail } = useTranslation('mailConnections')
  const reviewedDraft = failed ? undefined : draft
  const values: Record<string, AgentCardFieldValue> = reviewedDraft ? { from: reviewedDraft.mailboxAddress,
    to: reviewedDraft.to.join(', '), cc: reviewedDraft.cc.join(', '), bcc: reviewedDraft.bcc.join(', '),
    subject: reviewedDraft.subject, body: reviewedDraft.text } : {}
  const blocks: PresentedAgentCardBlock[] = [
    { type: 'input', input: 'text', key: 'from', label: t('child.from') },
    { type: 'input', input: 'text', key: 'to', label: t('child.to') },
    { type: 'input', input: 'text', key: 'cc', label: t('child.cc') },
    { type: 'input', input: 'text', key: 'bcc', label: t('child.bcc') },
    { type: 'input', input: 'text', key: 'subject', label: t('child.subject') },
    { type: 'input', input: 'textarea', key: 'body', label: mail('compose.message') },
  ]
  return <ChatCardShell testId="clients-mail-approval-form" className="agent-card">
    {showHeading ? <header className="agent-card-header"><h3 className="agent-card-title">{t('child.emailToSend')}</h3></header> : null}
    <div className="agent-card-body">
      {reviewedDraft ? <AgentCardBlocks agentName="" blocks={visibleAgentCardMailFields(blocks, 'mail', values)} disabled settled={false}
        values={values} ownAnswers={{}} secrets={{}} providedSecretKeys={[]} quickChoiceKey={null}
        onChoiceChange={() => undefined} onQuickAnswer={() => undefined} onValueChange={() => undefined}
        onSecretChange={() => undefined} /> : null}
      {reviewedDraft?.attachments?.length ? <CommsAttachmentActionsContext.Provider
        value={{ open: openAttachment, retry: null, retrying: null }}>
        <CommsAttachments attachments={reviewedDraft.attachments} provider="email" spaced />
      </CommsAttachmentActionsContext.Provider> : null}
      {attachmentViewer}
      {loading ? <p role="status">{t('child.approvalGate.loadingFullEmail')}</p> : null}
      {failed ? <FormError>{t('child.approvalGate.emailUnavailable')}</FormError> : null}
      <FormError>{error}</FormError>
    </div>
    <footer className="agent-card-footer">
      <button className="admin-button admin-button-primary admin-button-compact" type="button"
        disabled={!reviewedDraft || loading || pending} onClick={onSend}>{mail('compose.send')}</button>
      <button className="admin-button admin-button-secondary admin-button-compact" type="button"
        disabled={pending} onClick={onCancel}>{common('cancel')}</button>
    </footer>
  </ChatCardShell>
}
