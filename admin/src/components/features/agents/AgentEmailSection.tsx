import { useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { AGENT_MAIL_INSTRUCTIONS_MAX_LENGTH, DEFAULT_MAILBOX_SIGNATURE_SETTINGS } from '@nessie/schemas'
import { Notice } from '../../primitives/Notice'
import { Textarea } from '../../shared/FormControls'
import { QueryState } from '../../shared/QueryState'
import { SwitchRow } from '../../shared/SwitchRow'
import {
  useAgentEmailConfig, useAgentMailbox, useMailboxSenderChange, useMailboxSenders, useUpdateMailbox,
} from '../../../facades/agent-mailbox/hooks'
import { useSignatureOverview } from '../../../facades/email-signature/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { MailboxSignatureSection } from '../email-signatures/MailboxSignatureSection'
import { AgentEmailSubscriptionRow } from './AgentEmailSubscriptionRow'
import { MailboxSenderList } from './MailboxSenderList'

/**
 * The same email doorway for team, private, built-in and personal agents.
 * Every agent has an address; the people who manage it decide whether mail
 * reaches it, who may send it, what it does with what arrives and whether it
 * may write emails for a person to send. Everyone who can open the agent also
 * has their own switch for the emails it sends the people who ask for them.
 */
export function useAgentEmailPage(agentId: string) {
  const { t } = useTranslation('agents')
  const config = useAgentEmailConfig()
  const mailboxQuery = useAgentMailbox(agentId)
  const updateMailbox = useUpdateMailbox(agentId)
  const mailbox = mailboxQuery.data
  const canManage = mailbox?.canManage ?? false
  const senders = useMailboxSenders(agentId, Boolean(mailbox?.canManage))
  const changeSender = useMailboxSenderChange(agentId)
  const signatureOverview = useSignatureOverview(Boolean(mailbox))
  const [instructions, setInstructions] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const pending = updateMailbox.isPending
  const reportError = (failure: unknown) => setError(formErrorMessage(failure, t('email.updateFailed')))
  const update = (body: Parameters<typeof updateMailbox.mutate>[0], onSuccess?: () => void) => {
    setError(null)
    updateMailbox.mutate(body, { onError: reportError, onSuccess })
  }
  const sender = (list: 'allowed' | 'blocked') => ({
    onAdd: (rule: string, done: () => void) => {
      setError(null)
      changeSender.mutate({ list, rule }, { onSuccess: done, onError: (failure) =>
        failure instanceof ApiClientError && failure.code === 'INVALID_SENDER'
          ? setError(t('email.senders.invalid')) : reportError(failure) })
    },
    onRemove: (rule: string) => {
      setError(null)
      changeSender.mutate({ list, rule, remove: true }, { onError: reportError })
    },
    pending: changeSender.isPending,
    rules: senders.data?.[list] ?? [],
  })
  const savedInstructions = mailbox?.incomingInstructions ?? ''
  const typedInstructions = instructions ?? savedInstructions
  return { t, config, mailboxQuery, mailbox, canManage, signatureOverview, setInstructions, pending,
    error, update, sender, savedInstructions, typedInstructions }
}

export const AgentEmailSection = ({ agentId }: { agentId: string }) => {
  const { t, config, mailboxQuery, mailbox, canManage, signatureOverview, setInstructions, pending,
    error, update, sender, savedInstructions, typedInstructions } = useAgentEmailPage(agentId)
  return (
    <QueryState errorLabel={t('email.loadFailed')} loadingLabel={t('email.loading')} query={config}>
      {() => !config.data?.available ? <Notice tone="info">{t('email.unavailable')}</Notice> : (
        <div className="grid min-w-0 gap-4">
        <AgentEmailSubscriptionRow agentId={agentId} />
        <QueryState errorLabel={t('email.loadFailed')} loadingLabel={t('email.loading')} query={mailboxQuery}>
          {() => !mailbox ? <p className="text-sm text-[color:var(--tx3)]">{t('email.noAccess')}</p> : (
            <div className="grid min-w-0 gap-4" data-testid="agent-email-controls">
              <div className="min-w-0">
                <p className="break-all text-sm text-[color:var(--tx)]" data-testid="agent-email-address">{mailbox.address}</p>
                {mailbox.senderName ? (
                  <p className="text-xs text-[color:var(--tx3)]">{t('email.sendsAs', { name: mailbox.senderName })}</p>
                ) : null}
                <Link className="inline-flex min-h-11 items-center text-sm text-[color:var(--lnk)] hover:underline"
                  to={`/admin/agents/${agentId}/mailbox`}>{t('email.openMailbox')}</Link>
              </div>
              <SwitchRow checked={mailbox.enabled} description={t('email.receiveHelp')}
                disabled={!canManage || pending} label={t('email.receive')}
                onChange={(enabled) => update({ enabled })} />
              <SwitchRow checked={mailbox.canSend} description={t('email.canSendHelp')}
                disabled={!canManage || !mailbox.enabled || pending} label={t('email.canSend')}
                onChange={(canSend) => update({ canSend })} />
              {!canManage ? <p className="text-xs text-[color:var(--tx3)]">{t('email.readOnly')}</p> : null}
              {mailbox.status === 'suspended' ? <Notice tone="warning">{t('email.suspended')}</Notice> : null}
              {error ? <Notice tone="danger">{error}</Notice> : null}
              {canManage ? (
                <>
                  <div className="grid min-w-0 gap-2">
                    <label className="text-sm font-medium text-[color:var(--tx)]" htmlFor={`mail-instructions-${agentId}`}>
                      {t('email.instructions')}
                    </label>
                    <p className="text-xs text-[color:var(--tx3)]">{t('email.instructionsHelp')}</p>
                    <Textarea id={`mail-instructions-${agentId}`} maxLength={AGENT_MAIL_INSTRUCTIONS_MAX_LENGTH}
                      onChange={(event) => setInstructions(event.target.value)}
                      placeholder={t('email.instructionsPlaceholder')} rows={4} value={typedInstructions} />
                    {typedInstructions !== savedInstructions ? (
                      <div>
                        <button className="admin-button admin-button-primary" disabled={pending} type="button"
                          onClick={() => update({ incomingInstructions: typedInstructions.trim() || null },
                            () => setInstructions(null))}>{t('email.saveInstructions')}</button>
                      </div>
                    ) : null}
                  </div>
                  <MailboxSenderList description={t('email.senders.allowedHelp')} label={t('email.senders.allowed')}
                    testId="agent-email-allowed-senders" {...sender('allowed')} />
                  <MailboxSenderList description={t('email.senders.blockedHelp')} label={t('email.senders.blocked')}
                    testId="agent-email-blocked-senders" {...sender('blocked')} />
                  <MailboxSignatureSection
                    address={mailbox.address}
                    agentName={mailbox.displayName}
                    onSave={(change) => update({ signature: change })}
                    overview={signatureOverview.data ?? null}
                    saving={pending}
                    settings={mailbox.signature ?? DEFAULT_MAILBOX_SIGNATURE_SETTINGS}
                  />
                </>
              ) : null}
            </div>
          )}
        </QueryState>
        </div>
      )}
    </QueryState>
  )
}
