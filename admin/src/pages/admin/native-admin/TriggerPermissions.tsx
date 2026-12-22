import { useTranslation } from 'react-i18next'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import type { EmailTriggerSetupOptions } from '@nessie/schemas'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { EMAIL_REPLY_DURATIONS } from '../../../facades/triggers/email-reply-consent'
import { useEmailTriggerSetupOptions } from '../../../facades/triggers/email-trigger-setup'
import { useChangeWeeklyProjection, useWeeklyProjection, type Projection } from '../../../facades/triggers/weekly-projection'
import { describeRepeatingSchedule } from '../../../lib/schedule-words'
import { usePersonalPermission } from '../../../components/features/triggers/PersonalAutomationPermission'
import { useReplyConsent } from '../../../components/features/triggers/EmailTriggerReplyConsentSection'
import { emailAccountChoice, emailAccountSettingsUrl,
  type EmailTriggerFormState } from '../../../components/features/triggers/email-trigger-form'
import { useInboxRows } from './TriggerEmail'
import { pick } from './AdminFields'
import type { TriggerView } from './TriggerDetail'
import { TriggerHistory } from './TriggerHistory'

export function ScheduledPermissions({ agentName, ...view }: TriggerView & { agentName: string }) {
  const open = useOpenRoute()
  const { trigger } = view.state
  const settings = usePersonalPermission(trigger.agentId ?? null, trigger.id)
  const items = [...view.items]
  if (settings) {
    const { t, isPending, checked, waiting, state, canTurnOn, onChange, inference, status, error } = settings
    const disabled = isPending || (checked ? !waiting && !state.canRevoke : !canTurnOn)
    items.push({ id: 'personal', kind: 'switchRow', checked, detail: t('personal.description'),
      label: agentName ? t('personal.label', { name: agentName }) : t('personal.labelNoName'),
      run: disabled ? undefined : () => onChange(!checked) })
    if (waiting) items.push({ id: 'waiting', kind: 'notice',
      label: inference ? t('personal.waiting', { computer: inference.computerLabel }) : t('personal.waitingNoName') })
    else if (status === 'source_unavailable' || status === 'not_connected') {
      const path = inference?.executorId ? '/admin/computers/' + inference.executorId : '/admin/personal/computers'
      items.push({ id: 'computer', kind: 'row', label: t('personal.openComputer'),
        detail: t('personal.status.' + status), run: () => void open(path) })
    }
    if (error) items.push({ id: 'personal-error', kind: 'notice', tone: 'danger', label: t('personal.error') })
  }
  return trigger.visibility === 'private' ? <Weekly {...view} items={items} /> : <TriggerHistory {...view} items={items} />
}

function Weekly(view: TriggerView) {
  const { trigger } = view.state
  const query = useWeeklyProjection(trigger.id)
  const rows = useWeeklyRows(trigger.id, query.data, query.isFetching || query.isError)
  return <TriggerHistory {...view} items={[...view.items, ...rows]} />
}

export function useWeeklyRows(id: string, state: Projection | undefined, busy: boolean, agentId?: string) {
  const { t: weekly } = useTranslation('triggers')
  const change = useChangeWeeklyProjection(id, agentId)
  const items: AdminItem[] = []
  if (state?.eligible || state?.canWithdraw) {
    const expectedScope = state.expectedScope
    items.push({ id: 'weekly', kind: 'switchRow', label: weekly('weeklyProjection.label'), checked: state.canWithdraw,
      detail: state.canWithdraw && !state.authorized ? weekly('weeklyProjection.stale')
        : weekly('weeklyProjection.description', { channel: state.channel, zone: state.cadence?.timezone,
          cron: state.cadence && describeRepeatingSchedule(state.cadence.cron) }),
      run: expectedScope && !change.isPending && !busy
        ? () => change.mutate({ authorize: !state.canWithdraw, expectedScope }) : undefined })
  }
  if (change.isError) items.push({ id: 'weekly-error', kind: 'notice', tone: 'danger', label: weekly('weeklyProjection.error') })
  return items
}

type EmailView = TriggerView & { agentName: string; privateReplies: boolean }

export function EmailPermissions({ email, ...view }: EmailView & { email: EmailTriggerFormState }) {
  const { trigger, t } = view.state
  const open = useOpenRoute()
  const options = useEmailTriggerSetupOptions(trigger.agentId ?? undefined)
  const choice = emailAccountChoice(email, options.data)
  const items = [...view.items]
  if (choice) items.push({ id: 'mailbox', kind: 'row', label: choice.label, run: () => void open(emailAccountSettingsUrl(choice)) })
  if (email.legacy) items.push({ id: 'legacy', kind: 'notice', label: t('emailReceived.legacy') })
  if (choice && !email.legacy && !trigger.config?.mailboxRouting && trigger.agentId) {
    return <Routing {...view} items={items} choice={choice} agentId={trigger.agentId} />
  }
  return <Replies {...view} items={items} />
}

function Routing({ choice, agentId, ...view }: EmailView & {
  choice: EmailTriggerSetupOptions['accounts'][number]; agentId: string
}) {
  const rows = useInboxRows(choice, agentId, view.agentName, 'watch')
  return <Replies {...view} items={[...view.items, ...rows]} />
}

function Replies({ privateReplies, ...view }: EmailView) {
  return privateReplies ? <Consent {...view} /> : <TriggerHistory {...view} />
}

function Consent({ agentName, ...view }: TriggerView & { agentName: string }) {
  const open = useOpenRoute()
  const { trigger } = view.state
  const { t, permission, error, conflict, reviewUrl, pending, current, from, to, rows, instructions,
    canApprove, busy, setDuration, duration, press, action, off, senderAccount, projectId, setProjectId,
    projects, allow } = useReplyConsent(trigger)
  const items = [...view.items]
  items.push({ id: 'consent', kind: 'row', label: t('title') })
  if (permission.isPending) items.push({ id: 'consent-pending', kind: 'loading', label: t('loading') })
  if (permission.error || error) {
    items.push({ id: 'consent-error', kind: 'notice', tone: 'danger',
      label: conflict ? t('conflict') : formErrorMessage(error ?? permission.error, t('failed')) })
    if (reviewUrl) items.push({ id: 'existing', kind: 'button', label: t('reviewExisting'), run: () => void open(reviewUrl) })
  }
  if (pending) items.push({ id: 'asked', kind: 'notice',
    label: t('asked', { agent: agentName, sender: pending.scope.senderAddress }) })
  else if (permission.data && !current) items.push({ id: 'none', kind: 'notice', label: t('none') })
  if (from && to) items.push({ id: 'scope', kind: 'notice', label: t('scope', { agent: agentName, sender: to, account: from }) })
  for (const [field, detail] of rows) items.push({ id: 'scope-' + field, kind: 'row', label: t(field), detail })
  if (instructions) items.push({ id: 'instructions', kind: 'row', label: t('instructions'), detail: instructions })
  if (off && senderAccount && canApprove && !busy) items.push(pick<string>('project', t('project'), projectId, [
    { value: '', label: t('noProject') }, ...(projects.data ?? []).map(row => ({ value: row.id, label: row.name })),
  ], setProjectId))
  if (canApprove && (pending || off && senderAccount) && !busy) items.push(pick('duration', t('duration'), duration,
    EMAIL_REPLY_DURATIONS.map(value => ({ value, label: t('duration' + value) })), setDuration))
  if (pending && canApprove) items.push({ id: 'approve', kind: 'button', label: t('allowRequest'), disabled: busy,
    run: press(() => action.mutate({ kind: 'approve', consentId: pending.id, duration })) })
  if (current && (pending || current.state === 'active' || current.state === 'unavailable')) {
    items.push({ id: 'revoke', kind: 'button', label: t(pending ? 'decline' : 'stop'), disabled: busy,
      run: press(() => action.mutate({ kind: 'revoke', consentId: current.id })) })
  }
  if (off && senderAccount && canApprove) items.push({ id: 'allow', kind: 'button', label: t('allow'), disabled: busy,
    run: press(() => allow.mutate({ triggerId: trigger.id, senderAccount, duration,
      ...(projectId ? { projectId } : {}) })) })
  return <TriggerHistory {...view} items={items} />
}
