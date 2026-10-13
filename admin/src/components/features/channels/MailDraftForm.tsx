import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import type { PresentedAgentCardBlock } from '@nessie/schemas'
import { AgentCardBlocks, type AgentCardFieldValue } from './AgentCardBlocks'
import { ChatCardShell } from './ChatCardShell'
import { FormError } from '../../shared/FormActions'

type Draft = { mailboxAddress: string; to: string[]; cc?: string[]; bcc?: string[]; subject: string; text: string }

/** The chat email card's fields, shared by frozen approvals and editable Clients replies. */
export const MailDraftForm = ({ draft, loading, failed, pending, error, onSend, onCancel, onBodyChange,
  attachments, replyContext }: {
  draft?: Draft; loading: boolean; failed: boolean; pending: boolean; error: string | null
  onSend: () => void; onCancel: () => void; onBodyChange?: (body: string) => void
  attachments?: ReactNode; replyContext?: ReactNode
}) => {
  const { t } = useTranslation('channels')
  const { t: common } = useTranslation('common')
  const { t: mail } = useTranslation('mailConnections')
  const values: Record<string, AgentCardFieldValue> = draft ? { from: draft.mailboxAddress, to: draft.to.join(', '),
    cc: draft.cc?.join(', ') ?? '', bcc: draft.bcc?.join(', ') ?? '', subject: draft.subject, body: draft.text } : {}
  const headers: PresentedAgentCardBlock[] = [
    { type: 'input', input: 'text', key: 'from', label: t('child.from') },
    { type: 'input', input: 'text', key: 'to', label: t('child.to') },
    ...(draft?.cc?.length ? [{ type: 'input' as const, input: 'text' as const, key: 'cc', label: t('child.cc') }] : []),
    ...(draft?.bcc?.length ? [{ type: 'input' as const, input: 'text' as const, key: 'bcc', label: t('child.bcc') }] : []),
    { type: 'input', input: 'text', key: 'subject', label: t('child.subject') },
  ]
  const body: PresentedAgentCardBlock[] = [
    { type: 'input', input: 'textarea', key: 'body', label: mail('compose.message'), maxLength: 100_000 },
  ]
  const shared = { agentName: '', settled: false, values, ownAnswers: {}, secrets: {}, providedSecretKeys: [],
    quickChoiceKey: null, onChoiceChange: () => undefined, onQuickAnswer: () => undefined,
    onSecretChange: () => undefined }
  return <ChatCardShell testId="mail-draft-form" className="agent-card">
    <header className="agent-card-header"><h3 className="agent-card-title">{t('child.emailToSend')}</h3></header>
    <div className="agent-card-body">
      {replyContext}
      {draft ? <>
        <AgentCardBlocks {...shared} blocks={headers} disabled onValueChange={() => undefined} />
        <AgentCardBlocks {...shared} blocks={body} disabled={pending || !onBodyChange}
          onValueChange={(_key, value) => onBodyChange?.(String(value))} />
      </> : null}
      {attachments}
      {loading ? <p role="status">{t('child.approvalGate.loadingFullEmail')}</p> : null}
      {failed ? <FormError>{t('child.approvalGate.emailUnavailable')}</FormError> : null}
      <FormError>{error}</FormError>
    </div>
    <footer className="agent-card-footer">
      <button className="admin-button admin-button-primary admin-button-compact" type="button"
        disabled={!draft || !draft.text.trim() || pending} onClick={onSend}>{mail('compose.send')}</button>
      <button className="admin-button admin-button-secondary admin-button-compact" type="button"
        disabled={pending} onClick={onCancel}>{common('cancel')}</button>
    </footer>
  </ChatCardShell>
}
