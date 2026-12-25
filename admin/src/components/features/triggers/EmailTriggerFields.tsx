import type { Dispatch, SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { DEFAULT_EMAIL_REPLY_DURATION } from '../../../facades/triggers/email-reply-consent'
import { useEmailTriggerSetupOptions } from '../../../facades/triggers/email-trigger-setup'
import { TabBar } from '../../primitives/TabBar'
import { fieldLabelClass, type TriggerFormState } from './trigger-config'
import { emailAccountChoice, emailAccountSettingsUrl, emailLabelAddress, getDefaultEmailTriggerState } from './email-trigger-form'
import { EmailInboxAnswerLine } from './EmailInboxAnswerLine'
import { EmailReplyDurationSelect } from './EmailReplyDurationSelect'

type EmailFieldsProps = {
  agentId: string; agentName: string; personalAssistant: boolean; locked: boolean; form: TriggerFormState
  setForm: Dispatch<SetStateAction<TriggerFormState>>
}

export function useEmailFields({ agentId, personalAssistant, locked, form, setForm }: Omit<EmailFieldsProps, 'agentName'>) {
  const { t } = useTranslation('triggers')
  const { t: replyText } = useTranslation('emailTriggerReplies')
  const options = useEmailTriggerSetupOptions(agentId)
  const state = form.email ?? getDefaultEmailTriggerState()
  const choice = emailAccountChoice(state, options.data)
  const accounts = options.data?.accounts.filter(account => locked || !personalAssistant || account.personal) ?? []
  const clientsRole = !personalAssistant && state.replyBehavior !== 'review'
  const change = (next: Partial<typeof state>) => setForm(current => ({ ...current, email: { ...state, ...next } }))
  // Only a reply has a recipient: Review reads every sender.
  const replies = personalAssistant && (state.replyBehavior !== 'review' || (locked && Boolean(state.senderAccount)))
  const correspondent = options.data?.correspondents.find(row => row.account.id === state.senderAccount?.id
    && row.account.kind === state.senderAccount.kind)
  const from = choice ? emailLabelAddress(choice.label) : null
  const automatic = personalAssistant && state.replyBehavior === 'automatic'
  const actions = [
    { value: 'review' as const, label: t('emailReceived.review'), disabled: locked },
    { value: 'draft' as const, label: t('emailReceived.draft'), disabled: locked || !choice
      || (!personalAssistant && !choice.clientsEndpointId) },
    ...(personalAssistant ? [{ value: 'automatic' as const, label: t('emailReceived.automatic'),
      disabled: locked || !choice?.automaticReplyEligible }] : []),
  ]
  return { t, replyText, options, state, choice, accounts, clientsRole, change, replies, correspondent,
    from, automatic, actions }
}

/** The email arm of the existing event builder, using registered choices and canonical routes. */
export const EmailTriggerFields = ({
  agentId, agentName, personalAssistant, locked, form, setForm }: EmailFieldsProps) => {
  const { t, replyText, options, state, choice, accounts, clientsRole, change, replies, correspondent,
    from, automatic, actions } =
    useEmailFields({ agentId, personalAssistant, locked, form, setForm })
  return <div className="grid gap-4" data-testid="email-trigger-fields">
    <p className="text-sm text-[color:var(--tx2)]">{t('emailReceived.intro', { name: agentName })}</p>
    <div className="grid gap-1.5">
      <label className={fieldLabelClass} htmlFor="email-trigger-account">{t('emailReceived.mailbox')}</label>
      <select className="admin-input" id="email-trigger-account" disabled={locked || options.isLoading}
        value={choice ? accounts.indexOf(choice).toString() : ''}
        onChange={event => change({ account: event.target.value
          ? accounts[Number(event.target.value)]?.account : undefined,
          senderAccount: undefined })}>
        <option value="">{t(locked ? 'emailReceived.sourceUnavailable' : 'emailReceived.chooseMailbox')}</option>
        {accounts.map((account, index) => <option key={account.account.id} value={index}>{account.label}</option>)}
      </select>
      {options.isError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">
        {t('emailReceived.sourceError')} <button className="underline" type="button" onClick={() => void options.refetch()}>
          {t('emailReceived.retry')}</button>
      </p> : null}
    </div>
    <div className="grid gap-1.5">
      <span className={fieldLabelClass}>{t('emailReceived.action')}</span>
      <TabBar ariaLabel={t('emailReceived.action')} menuLayer="modal" role="radiogroup"
        value={state.replyBehavior} onChange={replyBehavior => change({ replyBehavior })} items={actions} />
    </div>
    {replies ? <div className="grid gap-1.5">
      <label className={fieldLabelClass} htmlFor="email-trigger-sender">{t('emailReceived.correspondent')}</label>
      <select className="admin-input" id="email-trigger-sender" disabled={locked}
        value={state.senderAccount?.id ?? ''} onChange={event => change({ senderAccount:
          options.data?.correspondents.find(row => row.account.id === event.target.value)?.account })}>
        {state.senderAccount ? null : <option disabled value="">{t('emailReceived.chooseAddress')}</option>}
        {options.data?.correspondents.map(row => <option key={row.account.id} value={row.account.id}>
          {emailLabelAddress(row.label)}</option>)}
      </select>
      {from ? <p className="text-xs text-[color:var(--tx3)]">{t('emailReceived.correspondentHelp', { address: from })}</p>
        : null}
    </div> : null}
    {automatic && from && correspondent ? <p className="text-sm text-[color:var(--tx2)]" data-testid="email-reply-terms">
      {replyText('scope', { agent: agentName, sender: emailLabelAddress(correspondent.label), account: from })}
    </p> : null}
    {automatic && !locked ? <EmailReplyDurationSelect id="email-trigger-reply-duration"
      onChange={replyDuration => change({ replyDuration })}
      value={state.replyDuration ?? DEFAULT_EMAIL_REPLY_DURATION} /> : null}
    {choice && !locked ? <EmailInboxAnswerLine account={choice} agentId={agentId} agentName={agentName}
      role={clientsRole ? 'clients' : personalAssistant ? 'watch' : 'reader'} /> : null}
    {choice && !choice.readerEligible && !clientsRole && !locked
      ? <p className="text-xs text-[color:var(--danger-text)]" role="status">
        {t('emailReceived.readAccessRequired')}{' '}
        <Link className="underline" to={emailAccountSettingsUrl(choice)}>{t('emailReceived.openAccountAccess')}</Link>
      </p> : null}
    {clientsRole ? <p className="text-sm text-[color:var(--tx2)]">{t('emailReceived.clientsInstructions')}{' '}
      <Link className="underline" to={'/admin/agents/' + agentId + '?tab=instructions'}>{t('emailReceived.instructionsLink')}</Link>
    </p> : <div className="grid gap-1.5">
      <label className={fieldLabelClass} htmlFor="email-trigger-instructions">{t('fields.instructions')}</label>
      <textarea className="admin-input min-h-24" id="email-trigger-instructions" value={form.prompt ?? ''}
        onChange={event => setForm(current => ({ ...current, prompt: event.target.value }))} />
    </div>}
    {locked ? <p className="text-xs text-[color:var(--tx3)]">{t(state.legacy
      ? 'emailReceived.legacy' : 'emailReceived.sourceLocked')}</p> : null}
  </div>
}
