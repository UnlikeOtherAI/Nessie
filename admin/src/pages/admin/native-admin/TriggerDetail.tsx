import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { repositoryCallbackLabel } from '@nessie/schemas'
import { useTriggerDetail } from '../../TriggerDetailPage'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { isRepositorySetupChannel } from '../../../lib/repository-setup-channel'
import { useTriggerFacts } from '../../../components/features/triggers/TriggerDetail'
import { useTriggerTarget } from '../../../components/features/triggers/TriggerTargetFact'
import { issueSourceIds } from '../../../components/features/triggers/internal-event-facts'
import { useBoardIssueSourceName } from '../../../components/features/triggers/BoardIssueSourceFact'
import { emailStateFromTrigger } from '../../../components/features/triggers/email-trigger-form'
import type { AdminItem, AdminPublisher, AdminSheet } from '../../../lib/native-admin-presentation'
import { AdminContent, useAdminList } from './AdminContent'
import { TriggerEditor } from './TriggerEditor'
import { EmailPermissions, ScheduledPermissions } from './TriggerPermissions'
import { TriggerHistory } from './TriggerHistory'

type Detail = Extract<ReturnType<typeof useTriggerDetail>, { title: string }>
export type TriggerView = AdminPublisher & { state: Detail; items: AdminItem[]; sheet?: AdminSheet }

export default function TriggerDetail({ publish }: AdminPublisher) {
  const id = useLocation().pathname.split('/')[4]
  return <DetailPage key={id} id={id} publish={publish} />
}

function DetailPage({ id, publish }: AdminPublisher & { id?: string }) {
  const { t: common } = useTranslation('common')
  const { state: query } = useAdminList()
  const state = useTriggerDetail(id)
  const { t, trigger, isOrganizationAdmin } = state
  if (!trigger) {
    const items = query(state.triggerQuery, t(isOrganizationAdmin ? 'detail.loadFailed' : 'detail.accessDenied'))
      ?? [{ id: 'missing', kind: 'empty' as const, label: t('detail.notFound') }]
    return <AdminContent publish={publish} title={t('detail.trigger')} items={items} />
  }
  const { actions, title, feedbackOnly, manualStart, status, typeLabel, healthMessage, needsTakeOver,
    canTakeOver, reauthorize, fireTrigger, actionError, readOnly, agents, channels, setEditorOpen, editorOpen,
    workflowInstallations, workflowTemplates, source, setConfirmDeleteOpen, confirmDeleteOpen, remove, busy } = state
  const items: AdminItem[] = []
  if (!feedbackOnly) items.push({ id: 'status', kind: 'row',
    label: trigger.retiredAt ? t('detail.ticketTriggerRemoved') : status.label,
    detail: manualStart ? t('detail.privateManualStartDescription') : typeLabel })
  if (!isOrganizationAdmin && !manualStart && !feedbackOnly) items.push({ id: 'access', kind: 'notice', label: t('detail.readOnly') })
  if (trigger.scheduledFailures) items.push({ id: 'failures', kind: 'notice',
    label: t('circuit.count', { count: trigger.scheduledFailures.count }) })
  if (healthMessage) {
    items.push({ id: 'health', kind: 'notice', tone: 'danger', label: trigger.scheduledFailures?.paused
      ? [t('circuit.paused'), healthMessage, t('circuit.resumeHelp')].join('\n') : healthMessage })
    if (needsTakeOver && canTakeOver) items.push({ id: 'take-over', kind: 'button', label: t('detail.takeOver'),
      disabled: busy, run: () => reauthorize(true) })
  }
  if (fireTrigger.isSuccess && !fireTrigger.isPending) items.push({ id: 'fired', kind: 'notice',
    label: t('detail.fired'), tone: 'success' })
  if (actionError) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: actionError })
  for (const action of [...actions].reverse()) items.push({ id: action.id, kind: 'button', label: action.label,
    primary: action.primary, disabled: busy || action.disabled, danger: action.id === 'delete-trigger', run: action.onSelect })
  if (editorOpen && !readOnly) {
    const close = () => setEditorOpen(false)
    return <TriggerEditor frame={{ publish, title, items }} agents={agents} channels={channels}
      onClose={close} onSaved={close} trigger={trigger} workflowInstallations={workflowInstallations}
      workflowTemplates={workflowTemplates} />
  }
  let sheet: AdminSheet | undefined
  if (confirmDeleteOpen && !readOnly) {
    const close = () => { if (!busy) setConfirmDeleteOpen(false) }
    const warning = source ? t('repository.delete', {
      repository: source.host + '/' + source.repository, hook: repositoryCallbackLabel(source, trigger.id),
    }) : t(trigger.type === 'ticket_changed' ? 'detail.deleteTicketWarning' : 'detail.deleteWarning')
    sheet = { title: t('detail.deleteTitle'), close, items: [
      { id: 'warning', kind: 'notice', tone: 'warning', label: warning },
      { id: 'confirm', kind: 'button', label: t(busy ? 'detail.deleting' : 'detail.delete'),
        danger: true, disabled: busy, run: remove },
      { id: 'cancel', kind: 'button', label: common('cancel'), disabled: busy, run: close },
    ] }
  }
  const view = { publish, state, items, sheet }
  return feedbackOnly ? <TriggerHistory {...view} /> : <Facts {...view} />
}

function Facts(view: TriggerView) {
  const { t: common } = useTranslation('common')
  const open = useOpenRoute()
  const [issuing, show] = useState(false)
  const { trigger, registry, readOnly } = view.state
  const { t, facts, source, ticketPath, webhookBaseUrl, intake, signedWebhook, sentryWebhook, managedEndpoint,
    agentName, privateReplies } = useTriggerFacts({ canManage: !readOnly, registry, trigger })
  const { target, hidden, path, name } = useTriggerTarget({ registry, trigger })
  const { projectId, sourceId } = issueSourceIds(trigger)
  const issueSource = useBoardIssueSourceName(projectId, sourceId)
  const items = [...view.items]
  if (trigger.description) items.push({ id: 'description', kind: 'notice', label: trigger.description })
  items.push({ id: 'target', kind: 'row', label: t('facts.target'), detail: [target, hidden ?? name].filter(Boolean).join(' · '),
    run: path ? () => void open(path) : undefined })
  facts.forEach((fact, index) => {
    if (typeof fact.label !== 'string') return
    const detail = typeof fact.value === 'string' ? fact.value : sourceId && projectId ? issueSource : undefined
    if (detail) items.push({ id: 'fact-' + index, kind: 'row', label: fact.label, detail })
  })
  if (typeof managedEndpoint === 'string') items.push({ id: 'clients', kind: 'button', label: t('emailReceived.managedInClients'),
    run: () => void open('/comms/accounts/' + encodeURIComponent(managedEndpoint)) })
  let sheet = view.sheet
  if (source) {
    if (source.needsRepair) items.push({ id: 'repair-needed', kind: 'notice', tone: 'warning', label: t('repository.needsRepair') })
    items.push({ id: 'coverage', kind: 'notice', label: t('repository.coverage') },
      { id: 'limit', kind: 'notice', label: t('repository.limit') })
    if (ticketPath) items.push({ id: 'ticket', kind: 'button', label: t('repository.ticket'), run: () => void open(ticketPath) })
    if (!readOnly && trigger.targetChannelId && trigger.agentId
      && isRepositorySetupChannel(registry.channelsById.get(trigger.targetChannelId))) {
      items.push({ id: 'repair', kind: 'button', label: t('repository.repair'),
        run: () => void open('/channels/' + trigger.targetChannelId + '?repositorySetup=' + trigger.agentId) })
    }
  } else if (trigger.type === 'webhook') {
    if (sentryWebhook || !signedWebhook) items.push({ id: 'endpoint-help', kind: 'notice',
      label: t(intake ? 'intake.name' : sentryWebhook ? 'sentry.setup' : 'facts.webhookDescription') })
    items.push({ id: 'endpoint', kind: 'code', label: t(sentryWebhook ? 'sentry.endpoint' : 'facts.endpoint'),
      value: webhookBaseUrl + '/api/' + (intake ? '' : 'v1/workflows/') + 'triggers/'
        + (signedWebhook ? trigger.id + '/' : '') + 'webhook', copy: common('copy'), copied: common('copied') })
    if (!signedWebhook && !readOnly) {
      const issue = t(trigger.hasWebhookApiKey ? 'facts.regenerateSecret' : 'facts.createSecret')
      items.push({ id: 'secret', kind: 'button', label: issue, run: () => show(true) })
      const close = () => { show(false); void view.state.triggerQuery.refetch() }
      if (issuing) sheet = { title: issue, close, items: [
        { id: trigger.id, kind: 'webhookSecret', label: t('facts.secret'), words: {
          issue, failed: t('facts.secretFailed'), copy: common('copy'), copied: common('copied'),
        } },
        { id: 'close', kind: 'button', label: common('close'), run: close },
      ] }
    }
  }
  const next = { ...view, items, sheet }
  if (trigger.type === 'scheduled') return <ScheduledPermissions {...next} agentName={agentName} />
  const email = emailStateFromTrigger(trigger)
  if (email) return <EmailPermissions {...next} email={email} agentName={agentName} privateReplies={privateReplies} />
  return <TriggerHistory {...next} />
}
