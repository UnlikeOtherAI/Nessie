import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { AgentTriggerRecord } from '../../../lib/api-client'
import { useEmailTriggerSetupOptions } from '../../../facades/triggers/email-trigger-setup'
import { emailAccountChoice, emailAccountSettingsUrl, emailLabelAddress, emailStateFromTrigger } from './email-trigger-form'
import { EmailInboxAnswerLine } from './EmailInboxAnswerLine'
import type { KeyValueItem } from '../../shared/KeyValueList'

export const useEmailTriggerFacts = (trigger: AgentTriggerRecord): KeyValueItem[] => {
  const { t } = useTranslation('triggers')
  const state = emailStateFromTrigger(trigger)
  const options = useEmailTriggerSetupOptions(trigger.agentId ?? undefined, Boolean(state))
  if (!state) return []
  const choice = emailAccountChoice(state, options.data)
  const correspondent = state.senderAccount && options.data?.correspondents.find(row =>
    row.account.id === state.senderAccount?.id && row.account.kind === state.senderAccount.kind)
  return [
    { label: t('fields.internalEvent'), value: t('emailReceived.label') },
    { label: t('emailReceived.mailbox'), value: choice?.label ?? (options.isLoading ? '…'
      : t(options.isError ? 'emailReceived.sourceError' : 'emailReceived.sourceUnavailable')) },
    ...(state.senderAccount ? [{ label: t('emailReceived.correspondent'),
      value: correspondent ? emailLabelAddress(correspondent.label)
        : options.isLoading ? '…' : t('emailReceived.sourceUnavailable') }] : []),
    { label: t('emailReceived.action'), value: state.replyBehavior === 'review' ? t('emailReceived.review')
      : state.replyBehavior === 'draft' ? t('emailReceived.draft') : t('emailReceived.automatic') },
  ]
}

/** Shared row/detail source presentation, including legacy scope without stamping permissions. */
export const EmailTriggerSourceSummary = ({ trigger, agentName }: {
  trigger: AgentTriggerRecord; agentName: string
}) => {
  const { t } = useTranslation('triggers')
  const state = emailStateFromTrigger(trigger)
  const options = useEmailTriggerSetupOptions(trigger.agentId ?? undefined, Boolean(state))
  if (!state) return null
  const choice = emailAccountChoice(state, options.data)
  // An owner's private watch needs Inbox to itself; a mailbox reader's routing is its own trigger.
  const independent = !state.legacy && !trigger.config?.mailboxRouting
  return <div className="grid gap-1 text-xs text-[color:var(--tx3)]" data-testid="email-trigger-source">
    {choice ? <Link className="w-fit underline" to={emailAccountSettingsUrl(choice)}>{choice.label}</Link>
      : <span>{options.isLoading ? '…'
        : t(options.isError ? 'emailReceived.sourceError' : 'emailReceived.sourceUnavailable')}</span>}
    {choice && independent && trigger.agentId ? <EmailInboxAnswerLine account={choice} agentId={trigger.agentId}
      agentName={agentName} role="watch" /> : null}
    {state.legacy ? <p>{t('emailReceived.legacy')}</p> : null}
  </div>
}
