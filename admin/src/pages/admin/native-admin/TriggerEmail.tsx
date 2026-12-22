import type { EmailTriggerSetupOptions } from '@nessie/schemas'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { agentDisplayName } from '../../../facades/agents/agent-display-name'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { DEFAULT_EMAIL_REPLY_DURATION, EMAIL_REPLY_DURATIONS } from '../../../facades/triggers/email-reply-consent'
import { useEmailFields } from '../../../components/features/triggers/EmailTriggerFields'
import { useInboxAnswer } from '../../../components/features/triggers/EmailInboxAnswerLine'
import { emailAccountSettingsUrl, emailLabelAddress } from '../../../components/features/triggers/email-trigger-form'
import type { InboxRole } from '../../../components/features/triggers/email-inbox-handover'
import { pick, textField } from './AdminFields'
import { changeTrigger, type TriggerPanel } from './TriggerFields'
import { TriggerSheet } from './TriggerSheet'

export function TriggerEmail(panel: TriggerPanel) {
  const open = useOpenRoute()
  const { editor } = panel
  const { form, selectedAgent, agentText, mode, setForm } = editor
  const agentId = form.agentId
  const agentName = selectedAgent ? agentDisplayName(selectedAgent, agentText) : ''
  const personalAssistant = selectedAgent?.agentKind === 'personal_assistant'
  const locked = mode === 'edit'
  const { t, replyText, options, state, choice, accounts, clientsRole, change, replies, correspondent, from,
    automatic, actions } = useEmailFields({ agentId, personalAssistant, locked, form, setForm })
  const items = [...panel.items]
  items.push({ id: 'email-intro', kind: 'notice', label: t('emailReceived.intro', { name: agentName }) })
  if (locked) items.push({ id: 'mailbox', kind: 'row', label: t('emailReceived.mailbox'),
    detail: choice?.label ?? t('emailReceived.sourceUnavailable') })
  else items.push(pick('mailbox', t('emailReceived.mailbox'), choice ? String(accounts.indexOf(choice)) : '',
    accounts.map((row, index) => ({ value: String(index), label: row.label })),
    value => change({ account: accounts[Number(value)]?.account, senderAccount: undefined }), t('emailReceived.chooseMailbox')))
  if (options.isLoading) items.push({ id: 'email-loading', kind: 'loading' })
  if (options.isError) items.push({ id: 'email-error', kind: 'notice', tone: 'danger', label: t('emailReceived.sourceError') },
    { id: 'retry-account', kind: 'button', label: t('emailReceived.retry'), run: () => void options.refetch() })
  if (locked) items.push({ id: 'reply', kind: 'row', label: t('emailReceived.action'),
    detail: actions.find(row => row.value === state.replyBehavior)?.label })
  else items.push(pick('reply', t('emailReceived.action'), state.replyBehavior, actions.filter(row => !row.disabled),
    replyBehavior => change({ replyBehavior })))
  if (replies) {
    const rows = options.data?.correspondents ?? []
    if (locked) items.push({ id: 'sender', kind: 'row', label: t('emailReceived.correspondent'),
      detail: correspondent ? emailLabelAddress(correspondent.label) : t('emailReceived.sourceUnavailable') })
    else items.push(pick('sender', t('emailReceived.correspondent'), correspondent ? String(rows.indexOf(correspondent)) : '',
      rows.map((row, index) => ({ value: String(index), label: emailLabelAddress(row.label) })),
      value => change({ senderAccount: rows[Number(value)]?.account }), t('emailReceived.chooseAddress')))
    if (from) items.push({ id: 'sender-info', kind: 'notice', label: t('emailReceived.correspondentHelp', { address: from }) })
  }
  if (automatic && from && correspondent) items.push({ id: 'scope', kind: 'notice',
    label: replyText('scope', { agent: agentName, sender: emailLabelAddress(correspondent.label), account: from }) })
  if (automatic && !locked) items.push(pick('duration', replyText('duration'),
    state.replyDuration ?? DEFAULT_EMAIL_REPLY_DURATION,
    EMAIL_REPLY_DURATIONS.map(value => ({ value, label: replyText('duration' + value) })),
    replyDuration => change({ replyDuration })))
  if (choice && !choice.readerEligible && !clientsRole && !locked) items.push(
    { id: 'blocked', kind: 'notice', tone: 'danger', label: t('emailReceived.readAccessRequired') },
    { id: 'access-link', kind: 'button', label: t('emailReceived.openAccountAccess'),
      run: () => void open(emailAccountSettingsUrl(choice)) })
  if (clientsRole) items.push({ id: 'clients-info', kind: 'notice', label: t('emailReceived.clientsInstructions') },
    { id: 'clients-link', kind: 'button', label: t('emailReceived.instructionsLink'),
      run: () => void open('/admin/agents/' + agentId + '?tab=instructions') })
  else items.push(textField('email-prompt', t('fields.instructions'), form.prompt ?? '',
    prompt => changeTrigger(editor, { prompt }, true), { kind: 'area' }))
  if (locked) items.push({ id: 'source', kind: 'notice',
    label: t(state.legacy ? 'emailReceived.legacy' : 'emailReceived.sourceLocked') })
  return choice && !locked ? <InboxAnswer {...panel} items={items} account={choice} name={agentName}
    role={clientsRole ? 'clients' : personalAssistant ? 'watch' : 'reader'} /> : <TriggerSheet {...panel} items={items} />
}

function InboxAnswer({ account, role, name: agentName, ...panel }: TriggerPanel & {
  account: EmailTriggerSetupOptions['accounts'][number]; role: InboxRole; name: string
}) {
  const rows = useInboxRows(account, panel.editor.form.agentId, agentName, role)
  return <TriggerSheet {...panel} items={[...panel.items, ...rows]} />
}

export function useInboxRows(account: EmailTriggerSetupOptions['accounts'][number], agentId: string, agentName: string,
  role: InboxRole): AdminItem[] {
  const open = useOpenRoute()
  const { t, primary, handover, name, current, handOver, write } =
    useInboxAnswer(account, agentId, role)
  const items: AdminItem[] = []
  if (primary) items.push({ id: 'primary', kind: 'notice', label: t('emailReceived.answeredBy', { name: primary.name }) },
    { id: 'roles', kind: 'button', label: t('emailReceived.clientsRoles'),
      run: () => void open('/comms/accounts/' + account.clientsEndpointId) })
  else if (handover) {
    items.push({ id: 'handover', kind: 'notice',
      label: name ? t('emailReceived.answeredBy', { name }) : t('emailReceived.inboxOff') })
    if (current?.canManage) items.push({ id: 'hand-over', kind: 'button', disabled: write.isPending,
      label: t('emailReceived.answerInstead', { name: agentName }), run: handOver })
    if (write.isError) items.push({ id: 'handover-error', kind: 'notice', tone: 'danger',
      label: formErrorMessage(write.error, t('errors.saveFailed')) })
  }
  return items
}
