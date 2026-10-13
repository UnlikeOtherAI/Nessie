import { useTranslation } from 'react-i18next'
import type { EmailDraftPreview, PresentedAgentCardBlock } from '@nessie/schemas'
import { AgentCardBlocks, type AgentCardFieldValue } from './AgentCardBlocks'
import { ChatCardShell } from './ChatCardShell'
import { FormError } from '../../shared/FormActions'

/** Frozen Clients proposals use the canonical mail card renderer and original approval proof. */
export const MailApprovalForm = ({ draft, loading, failed, pending, error, onSend, onCancel }: {
  draft?: EmailDraftPreview; loading: boolean; failed: boolean; pending: boolean; error: string | null
  onSend: () => void; onCancel: () => void
}) => {
  const { t } = useTranslation('channels')
  const { t: common } = useTranslation('common')
  const { t: comms, i18n } = useTranslation('comms')
  const { t: mail } = useTranslation('mailConnections')
  const values: Record<string, AgentCardFieldValue> = draft ? { from: draft.mailboxAddress, to: draft.to.join(', '), cc: draft.cc.join(', '),
    bcc: draft.bcc.join(', '), subject: draft.subject, body: draft.text } : {}
  const blocks: PresentedAgentCardBlock[] = [
    { type: 'input', input: 'text', key: 'from', label: t('child.from') },
    { type: 'input', input: 'text', key: 'to', label: t('child.to') },
    { type: 'input', input: 'text', key: 'cc', label: t('child.cc') },
    { type: 'input', input: 'text', key: 'bcc', label: t('child.bcc') },
    { type: 'input', input: 'text', key: 'subject', label: t('child.subject') },
    { type: 'input', input: 'textarea', key: 'body', label: mail('compose.message') },
  ]
  return <ChatCardShell testId="clients-mail-approval-form" className="agent-card">
    <header className="agent-card-header"><h3 className="agent-card-title">{t('child.emailToSend')}</h3></header>
    <div className="agent-card-body">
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
      {draft ? <AgentCardBlocks agentName="" blocks={blocks} disabled settled={false}
        values={values} ownAnswers={{}} secrets={{}} providedSecretKeys={[]} quickChoiceKey={null}
        onChoiceChange={() => undefined} onQuickAnswer={() => undefined} onValueChange={() => undefined}
        onSecretChange={() => undefined} /> : null}
      {loading ? <p role="status">{t('child.approvalGate.loadingFullEmail')}</p> : null}
      {failed ? <FormError>{t('child.approvalGate.emailUnavailable')}</FormError> : null}
      <FormError>{error}</FormError>
    </div>
    <footer className="agent-card-footer">
      <button className="admin-button admin-button-primary admin-button-compact" type="button"
        disabled={!draft || pending} onClick={onSend}>{mail('compose.send')}</button>
      <button className="admin-button admin-button-secondary admin-button-compact" type="button"
        disabled={pending} onClick={onCancel}>{common('cancel')}</button>
    </footer>
  </ChatCardShell>
}
