import { useTranslation } from 'react-i18next'
import type { EmailDraftPreview } from '@nessie/schemas'
import { MailDraftForm } from './MailDraftForm'

/** Frozen Clients proposals use the canonical mail card renderer and original approval proof. */
export const MailApprovalForm = ({ draft, loading, failed, pending, error, onSend, onCancel }: {
  draft?: EmailDraftPreview; loading: boolean; failed: boolean; pending: boolean; error: string | null
  onSend: () => void; onCancel: () => void
}) => {
  const { t: comms, i18n } = useTranslation('comms')
  const replyContext = <>
    {draft?.replyReference && !draft.coveredEmails ? <p className="mb-2 text-xs text-[color:var(--tx3)]">
      {comms('sender.selected', { count: draft.replyReference.coveredCount })}
      {' · '}{new Date(draft.replyReference.occurredAt).toLocaleString(i18n.language)}
    </p> : null}
    {draft?.coveredEmails ? <details className="mb-2 text-xs text-[color:var(--tx3)]">
      <summary>{comms('sender.selected', { count: draft.coveredEmails.length })}
        {draft.replyReference ? ` · ${new Date(draft.replyReference.occurredAt).toLocaleString(i18n.language)}` : ''}
      </summary>
      <ul className="mt-1 space-y-1">
        {draft.coveredEmails.map((email) => <li key={email.id}>
          {email.subject} · {new Date(email.occurredAt).toLocaleString(i18n.language)}
          {email.replyTarget ? ` · ${comms('sender.replyTarget')}` : ''}
        </li>)}
      </ul>
    </details> : null}
  </>
  return <div data-testid="clients-mail-approval-form">
    <MailDraftForm draft={draft} loading={loading} failed={failed} pending={pending} error={error}
      onSend={onSend} onCancel={onCancel} replyContext={replyContext} />
  </div>
}
