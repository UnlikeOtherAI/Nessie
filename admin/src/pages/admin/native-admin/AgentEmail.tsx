import { AGENT_MAIL_INSTRUCTIONS_MAX_LENGTH, DEFAULT_MAILBOX_SIGNATURE_SETTINGS } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgentEmailPage } from '../../../components/features/agents/AgentEmailSection'
import { useAgentEmailSubscription, useSetAgentEmailSubscription } from '../../../facades/agent-mailbox/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { type AccountFrame, useAccountSection } from './AccountSection'
import { Signature } from './AccountSignature'
import { AdminContent, useAdminList } from './AdminContent'
import { textField } from './AdminFields'

type Props = { frame: AccountFrame; agentId: string }

export function AgentEmail({ frame, agentId }: Props) {
  const page = useAgentEmailPage(agentId)
  const { t, config } = page
  const { state } = useAdminList()
  const busy = state(config, t('email.loadFailed'))
  if (busy || !config.data?.available) return <AdminContent {...frame}
    items={busy ?? [{ id: 'unavailable', kind: 'notice', label: t('email.unavailable') }]} />
  return <EmailControls frame={frame} agentId={agentId} page={page} />
}

function EmailControls({ frame, agentId, page }: Props & { page: ReturnType<typeof useAgentEmailPage> }) {
  const { t, mailboxQuery, mailbox, canManage, signatureOverview, setInstructions, pending, error, update,
    sender, savedInstructions, typedInstructions } = page
  const { t: signatures } = useTranslation('emailSignatures')
  const open = useOpenRoute()
  const subscription = useAgentEmailSubscription(agentId)
  const change = useSetAgentEmailSubscription(agentId)
  const [signature, show] = useState(false)
  const [attempts, clear] = useState({ allowed: 0, blocked: 0 })
  const { state } = useAdminList()
  const items: AdminItem[] = []
  const panel = useAccountSection({ ...frame, items })
  const data = subscription.data
  if (data && (data.unavailable === null || data.subscribed)) items.push({ id: 'subscribe', kind: 'switchRow',
    checked: data.subscribed, label: t('email.subscription.label'), detail: t('email.subscription.help'),
    run: change.isPending ? undefined : () => change.mutate(!data.subscribed) })
  if (change.isError) items.push({ id: 'subscription-error', kind: 'notice', tone: 'danger',
    label: formErrorMessage(change.error, t('email.subscription.failed')) })
  const busy = state(mailboxQuery, t('email.loadFailed'))
  if (busy) items.push(...busy)
  else if (!mailbox) items.push({ id: 'denied', kind: 'notice', label: t('email.noAccess') })
  else {
    items.push({ id: 'address', kind: 'row', label: mailbox.address,
      detail: mailbox.senderName ? t('email.sendsAs', { name: mailbox.senderName }) : undefined },
    { id: 'open', kind: 'row', label: t('email.openMailbox'), run: () => void open('/admin/agents/' + agentId + '/mailbox') },
    { id: 'receive', kind: 'switchRow', checked: mailbox.enabled, label: t('email.receive'), detail: t('email.receiveHelp'),
      run: canManage && !pending ? () => update({ enabled: !mailbox.enabled }) : undefined },
    { id: 'send', kind: 'switchRow', checked: mailbox.canSend, label: t('email.canSend'), detail: t('email.canSendHelp'),
      run: canManage && mailbox.enabled && !pending ? () => update({ canSend: !mailbox.canSend }) : undefined })
    if (!canManage) items.push({ id: 'read-only', kind: 'notice', label: t('email.readOnly') })
    if (mailbox.status === 'suspended') items.push({ id: 'suspended', kind: 'notice', tone: 'warning', label: t('email.suspended') })
    if (error) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: error })
    if (canManage) {
      items.push(textField('incoming', t('email.instructions'), typedInstructions, setInstructions, {
        kind: 'area', limit: AGENT_MAIL_INSTRUCTIONS_MAX_LENGTH, disabled: pending,
        detail: t('email.instructionsHelp'), placeholder: t('email.instructionsPlaceholder'),
      }))
      if (savedInstructions !== typedInstructions) items.push({ id: 'save-instructions', kind: 'button',
        label: t('email.saveInstructions'), disabled: pending, run: () => update(
          { incomingInstructions: typedInstructions.trim() || null }, () => setInstructions(null)) })
      for (const list of ['allowed', 'blocked'] as const) {
        const { rules, pending: disabled, onRemove, onAdd } = sender(list)
        const label = t('email.senders.' + list)
        items.push({ id: list, kind: 'row', label, detail: t('email.senders.' + list + 'Help') })
        rules.forEach((rule, index) => items.push({ id: list + '-rule-' + index, kind: 'row', label: rule,
          choices: disabled ? [] : [{ id: 'remove', label: t('email.senders.removeRule', { rule }), danger: true,
            run: () => onRemove(rule) }] }))
        const id = list + '-' + attempts[list]
        items.push({ id, kind: 'field', form: list, value: '', label: t('email.senders.addLabel', { list: label }),
          limit: 320, placeholder: t('email.senders.placeholder'), required: true, disabled },
        { id: 'add-' + list, kind: 'submit', form: list, label: t('email.senders.add'), disabled, run: values => {
          const rule = values[id]?.trim()
          if (rule) onAdd(rule, () => clear(old => ({ ...old, [list]: old[list] + 1 })))
        } })
      }
      const title = signatures('mailbox.previewTitle')
      items.push({ id: 'signature', kind: 'row', label: title, run: () => show(true) })
      if (signature) return <Signature {...panel(title, () => show(false))} agentName={mailbox.displayName}
        address={mailbox.address} overview={signatureOverview}
        query={{ ...mailboxQuery, data: mailbox.signature ?? DEFAULT_MAILBOX_SIGNATURE_SETTINGS }}
        save={{ isPending: pending, isError: !!error, error, mutate: change => update({ signature: change }) }} />
    }
  }
  return <AdminContent {...frame} items={items} />
}
