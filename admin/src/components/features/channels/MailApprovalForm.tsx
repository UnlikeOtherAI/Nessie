import type { EmailDraftPreview } from '@nessie/schemas'
import { MailDraftForm } from './MailDraftForm'

/** Frozen Clients proposals use the canonical mail card renderer and original approval proof. */
export const MailApprovalForm = ({ draft, loading, failed, pending, error, onSend, onCancel }: {
  draft?: EmailDraftPreview; loading: boolean; failed: boolean; pending: boolean; error: string | null
  onSend: () => void; onCancel: () => void
}) => <div data-testid="clients-mail-approval-form">
  <MailDraftForm draft={draft} loading={loading} failed={failed} pending={pending} error={error}
    onSend={onSend} onCancel={onCancel} />
</div>
