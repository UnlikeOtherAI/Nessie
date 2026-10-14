import type { Dispatch, SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useEmailTriggerSetupOptions } from '../../../facades/triggers/email-trigger-setup'
import { KeyValueList } from '../../shared/KeyValueList'
import { TabBar } from '../../primitives/TabBar'
import { fieldLabelClass, type TriggerFormState } from './trigger-config'
import { emailAccountChoice, emailAccountSettingsUrl, getDefaultEmailTriggerState } from './email-trigger-form'

/** The email arm of the existing event builder, using registered choices and canonical routes. */
export const EmailTriggerFields = ({ agentId, personalAssistant, locked, form, setForm }: {
  agentId: string; personalAssistant: boolean; locked: boolean; form: TriggerFormState
  setForm: Dispatch<SetStateAction<TriggerFormState>>
}) => {
  const { t } = useTranslation('triggers')
  const options = useEmailTriggerSetupOptions(agentId)
  const state = form.email ?? getDefaultEmailTriggerState()
  const choice = emailAccountChoice(state, options.data)
  const accounts = options.data?.accounts.filter(account => locked || !personalAssistant || account.personal) ?? []
  const clientsRole = !personalAssistant && state.replyBehavior !== 'review'
  const change = (next: Partial<typeof state>) => setForm(current => ({ ...current, email: { ...state, ...next } }))
  const incoming = choice?.incomingMailActions
  const rootConflict = incoming && incoming.defaultAction !== 'none' && incoming.defaultAction !== agentId
  const inboxConflict = incoming && (clientsRole
    ? incoming.inboxEffectiveAction !== 'none' && (incoming.inboxEffectiveAction !== agentId || incoming.inboxReaderHasTrigger)
    : personalAssistant ? incoming.inboxEffectiveAction !== 'none'
      : incoming.inboxFolderAction !== 'inherit' && incoming.inboxFolderAction !== agentId)
  const actionName = (action: string) => action === 'none' ? t('emailReceived.noAction')
    : action === 'inherit' ? t('emailReceived.useDefault') : action === agentId ? t('emailReceived.thisAgent')
      : choice?.currentReader?.agentId === action ? choice.currentReader.name : t('emailReceived.anotherAgent')
  const conflict = clientsRole || personalAssistant ? inboxConflict : rootConflict || inboxConflict
  return <div className="grid gap-4" data-testid="email-trigger-fields">
    <p className="text-sm text-[color:var(--tx2)]">{t('emailReceived.intro')}</p>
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
        value={state.replyBehavior} onChange={replyBehavior => change({ replyBehavior })} items={[
          { value: 'review', label: t('emailReceived.review'), disabled: locked },
          { value: 'draft', label: t('emailReceived.draft'), disabled: locked || !choice
            || (!personalAssistant && !choice.clientsEndpointId) },
          { value: 'automatic', label: t('emailReceived.automatic'), disabled: locked || !choice
            || (personalAssistant ? !choice.automaticReplyEligible : !choice.clientsEndpointId) },
        ]} />
      {personalAssistant && state.replyBehavior === 'automatic' ? <p className="text-xs text-[color:var(--tx3)]">
        {t('emailReceived.ownerApproval')}</p> : null}
    </div>
    {personalAssistant ? <div className="grid gap-1.5">
      <label className={fieldLabelClass} htmlFor="email-trigger-sender">{t('emailReceived.correspondent')}</label>
      <select className="admin-input" id="email-trigger-sender" disabled={locked}
        value={state.senderAccount?.id ?? ''} onChange={event => change({ senderAccount:
          options.data?.correspondents.find(row => row.account.id === event.target.value)?.account })}>
        <option value="">{t('emailReceived.anySender')}</option>
        {options.data?.correspondents.map(row => <option key={row.account.id} value={row.account.id}>
          {row.label}</option>)}
      </select>
      <p className="text-xs text-[color:var(--tx3)]">{t('emailReceived.correspondentHelp')}</p>
    </div> : null}
    {incoming ? <KeyValueList items={[
      { label: t('emailReceived.incomingRoot'), value: actionName(incoming.defaultAction) },
      { label: t('emailReceived.incomingInboxOverride'), value: actionName(incoming.inboxFolderAction) },
      { label: t('emailReceived.incomingInbox'), value: actionName(incoming.inboxEffectiveAction) },
    ]} /> : null}
    {choice ? <div className="grid gap-1 text-xs text-[color:var(--tx3)]">
      {!choice.readerEligible && !clientsRole && !locked ? <p className="text-[color:var(--danger-text)]" role="status">
        {t('emailReceived.readAccessRequired')}{' '}
        <Link className="underline" to={emailAccountSettingsUrl(choice)}>{t('emailReceived.openAccountAccess')}</Link>
      </p> : null}
      {conflict ? <p className="text-[color:var(--danger-text)]" role="status">{t('emailReceived.routingConflict')}</p> : null}
      {choice.clientsResponder && choice.clientsResponder.agentId !== agentId && clientsRole
        ? <p className="text-[color:var(--danger-text)]">{t('emailReceived.primaryConflict', { name: choice.clientsResponder.name })}</p>
        : null}
      {choice.explicitFolderCount > 0 ? <p>{t('emailReceived.foldersPreserved', { count: choice.explicitFolderCount })}</p> : null}
      <Link className="w-fit underline" to={emailAccountSettingsUrl(choice)}>{t('emailReceived.incomingActions')}</Link>
      {choice.clientsEndpointId ? <Link className="w-fit underline" to={'/comms/accounts/' + choice.clientsEndpointId}>
        {t('emailReceived.clientsRoles')}</Link> : null}
    </div> : null}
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
