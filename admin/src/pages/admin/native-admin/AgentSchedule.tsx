import { ApiClientError } from '@nessie/client-core'
import { readRepositorySource, repositoryVerified } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgentDoneSchedules, useAgentTriggerActions } from '../../../components/features/agents/AgentTriggerPanel'
import { rowsOfRead, triggerPanelReads, triggerReaderOf } from '../../../components/features/agents/trigger-reader'
import { isEmailReceivedTrigger } from '../../../components/features/triggers/email-trigger-form'
import { findTriggerActivity, groupTriggers } from '../../../components/features/triggers/trigger-groups'
import { canRunTriggerNow, formatTimestamp, getScheduleSummary, getTriggerHealthMessage,
  isArrivalWatch, isSettledArrivalWatch, managedTriggerNameKey } from '../../../components/features/triggers/trigger-presentation'
import { useTriggerRegistry } from '../../../components/features/triggers/useTriggersPageState'
import { triggerUrl } from '../../../facades/alerts/trigger-url'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useChannels } from '../../../facades/channels/hooks'
import { useClientsEmailTriggerSources } from '../../../facades/triggers/email-trigger-setup'
import { useAgentTriggerActivity, useAgentTriggers } from '../../../facades/triggers/hooks'
import { useManagedRunSources } from '../../../facades/triggers/managed-run-sources'
import { useOwnedWeeklyTasks } from '../../../facades/triggers/weekly-projection'
import type { AgentRecord, AgentTriggerRecord } from '../../../lib/api-client'
import { triggerStateSentence } from '../../../lib/status-sentences'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useSectionFeatures } from '../../../providers/useSectionFeatures'
import { type AccountFrame, useAccountSection } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import type { AgentView } from './AgentDetail'
import { TriggerEditor } from './TriggerEditor'
import { useWeeklyRows } from './TriggerPermissions'

export function useSourceLabels() {
  const { t: triggers } = useTranslation('triggers')
  const { t: crm } = useTranslation('commsCrm')
  const { t: sms } = useTranslation('sms')
  const { t: agents } = useTranslation('agents')
  return { crmWatch: crm('watch.open'), ownerSms: sms('numberMyPersonal'),
    guestBooking: triggers('managedSource.guestBooking'), agentEmail: agents('email.openMailbox') }
}

export function AgentSchedule({ frame, agent, builtIn, managedSources }: AgentView) {
  const { t: triggers } = useTranslation('triggers')
  const labels = useSourceLabels()
  const open = useOpenRoute()
  const managed = useManagedRunSources(agent.id, !builtIn)
  const sources = builtIn ? managedSources : managed.isSuccess && !managed.isFetching ? managed.data : []
  const items = [...frame.items]
  if (sources.length) items.push({ id: 'sources', kind: 'row', label: triggers('managedSource.title') })
  sources.forEach((source, index) => items.push({ id: 'source-' + index, kind: 'row', label: labels[source.kind],
    run: () => void open(source.href) }))
  if (builtIn) return <AdminContent {...frame} items={items} />
  return <Schedule frame={{ ...frame, items }} agent={agent} managed={!!sources.length} />
}

type Panel = { frame: AccountFrame; agent: AgentRecord }
const refused = (error: unknown) => error instanceof ApiClientError && [403, 404].includes(error.status)

function Schedule({ frame, agent, managed }: Panel & { managed: boolean }) {
  const { t } = useTranslation('agents')
  const { t: triggers } = useTranslation('triggers')
  const { state, footer } = useAdminList()
  const admin = useIsOrganizationAdmin()
  const open = useOpenRoute()
  const sections = useSectionFeatures()
  const reader = triggerReaderOf(agent, admin, {})
  const reads = triggerPanelReads(agent, reader, {})
  const query = useAgentTriggers(agent.id, !!reader)
  const denied = !reader || (reader === 'dmPerson' && query.isError && refused(query.error))
  const sources = useClientsEmailTriggerSources(agent.id, reads.emailSources)
  const done = useAgentDoneSchedules(agent)
  const activity = useAgentTriggerActivity(agent.id, !denied)
  const controls = useAgentTriggerActions(agent)
  const { actionError, askAgent, conversationDoorway, openEditor, editor, actions, busy } = controls
  if (denied) return <Weekly frame={frame} agent={agent} managed={managed} />
  const error = triggers('emailReceived.loadError')
  const pending = state(query, error) ?? (reads.emailSources && state(sources, error, 'client-'))
  if (pending) return <AdminContent {...frame} items={[...frame.items, ...pending]} />
  const personal = agent.agentKind === 'personal_assistant'
  const emailOnly = personal && sections.enabled('comms')
  const canAsk = !agent.systemSlug
  const canCreate = canAsk && sections.enabled('admin') && (admin || emailOnly)
  const name = frame.title
  const items = [...frame.items]
  items.push({ id: 'description', kind: 'notice', label: t(personal ? 'triggers.personalDescription'
    : 'triggers.descriptionFor', { name }) })
  if (canAsk) items.push({ id: 'ask-agent', kind: 'button', label: t('triggers.askAgent', { name }),
    disabled: conversationDoorway.isPending, run: askAgent })
  if (canCreate) items.push({ id: 'create', kind: 'button', label: admin ? t('triggers.addByHand')
    : t('triggers.addOfType', { type: triggers('emailReceived.label') }), run: () => openEditor(admin ? {} : { email: true }) })
  if (admin) items.push({ id: 'automations', kind: 'row', label: t('triggers.seeAutomations'),
    run: () => void open('/admin/automations?agent=' + encodeURIComponent(agent.id)) })
  if (actionError) items.push({ id: 'action-error', kind: 'notice', tone: 'danger', label: actionError })
  const clients = rowsOfRead(reads.emailSources, sources)
  const linked = new Set(clients.map(source => source.triggerId))
  const groups = groupTriggers((query.data ?? []).filter(row => !row.done && !linked.has(row.id)))
  const outcome = (value?: string | null) => value ? triggers(value === 'completed' ? 'runState.succeeded'
    : value === 'failed' ? 'runState.failed' : 'runState.cancelled') : ''
  const visibility = (trigger: AgentTriggerRecord) => !personal && agent.visibility !== 'private'
    ? triggers(trigger.visibility === 'private' ? 'visibility.private' : 'visibility.team') : ''
  for (const source of clients) items.push({ id: 'endpoint-' + source.endpointId, kind: 'row', label: source.label,
    meta: triggers(source.receivesInbox ? 'emailReceived.sourceActive' : 'emailReceived.sourceInactive'),
    detail: [triggers('emailReceived.sourceDraft'), !source.receivesInbox && triggers(source.status === 'read_only'
      ? 'emailReceived.readOnly' : 'emailReceived.sourceBlocked')].filter(Boolean).join('\n'),
    run: () => void open(source.triggerId ? triggerUrl(source.triggerId) : source.settingsUrl), choices: [
      { id: 'clients', label: triggers('emailReceived.managedInClients'), run: () => void open(source.settingsUrl) },
    ] })
  for (const group of groups) {
    items.push({ id: 'group-' + group.key, kind: 'row', label: t('triggers.groups.' + group.key + '.title'),
      detail: t('triggers.groups.' + group.key + '.description') })
    for (const trigger of group.triggers) {
      const { id, config, status } = trigger
      const source = readRepositorySource(config)
      const summary = getScheduleSummary(trigger)
      const key = managedTriggerNameKey(trigger)
      const label = key ? triggers(key) : trigger.name ?? summary
      const link = admin || reader === 'dmPerson' || isEmailReceivedTrigger(trigger) || isArrivalWatch(trigger)
      const current = findTriggerActivity(activity.data ?? [], id)
      const running = current?.running.length ?? 0
      const progress = running ? triggers(running > 1 ? 'runState.runningCount' : 'runState.running', { count: running })
        : outcome(current?.lastOutcome)
      const choices = []
      if (admin && !busy && !config?.managedMailSource) {
        if (canRunTriggerNow(trigger)) choices.push({ id: 'run', label: triggers('detail.runNow'), run: () => actions.onFire(trigger) })
        if ((!source || repositoryVerified(source)) && !isSettledArrivalWatch(trigger)) {
          if (status === 'needs_reauthorization') choices.push({ id: 'authorize', label: t('triggers.reauthorize'),
            run: () => actions.onReauthorize(id) })
          if (status === 'paused' || status === 'error') choices.push({ id: 'resume', label: t('triggers.resume'),
            run: () => actions.onResume(id) })
          if (status === 'active') choices.push({ id: 'pause', label: t('triggers.pause'), run: () => actions.onPause(id) })
        }
        if (!source && !isArrivalWatch(trigger)) choices.push({ id: 'edit', label: t('triggers.edit'),
          run: () => actions.onEdit(trigger) })
      }
      const problem = status === 'error' || status === 'needs_reauthorization' || trigger.scheduledFailures?.lastError
      const detail = [label !== summary && summary, !admin && typeof config?.prompt === 'string' ? config.prompt : trigger.description,
        problem && getTriggerHealthMessage(trigger), trigger.nextRunAt && t('triggers.nextRun', { time: formatTimestamp(trigger.nextRunAt) }),
        trigger.lastFiredAt && t('triggers.lastRun', { time: formatTimestamp(trigger.lastFiredAt) }),
        trigger.scheduledFailures?.count && triggers('circuit.count', { count: trigger.scheduledFailures.count })]
        .filter(Boolean).join('\n')
      items.push({ id: 'trigger-' + id, kind: 'row', label, detail, choices, run: link ? () => void open(triggerUrl(id)) : undefined,
        meta: [triggerStateSentence(trigger).label, visibility(trigger), progress].filter(Boolean).join(' · ') })
    }
  }
  if (!(reader === 'dmPerson' && refused(done.query.error))) {
    const loading = state(done.query, t('triggers.done.loadError'), 'done-')
    if (loading) items.push(...loading)
    else if (done.items.length || done.page > 0) {
      items.push({ id: 'done', kind: 'row', label: t('triggers.done.heading') })
      for (const { trigger, lastOutcome } of done.items) items.push({ id: 'ran-' + trigger.id, kind: 'row',
        label: trigger.name ?? getScheduleSummary(trigger), meta: [outcome(lastOutcome), visibility(trigger)].filter(Boolean).join(' · '),
        detail: trigger.lastFiredAt ? formatTimestamp(trigger.lastFiredAt) : t('triggers.done.didNotRun'),
        run: admin || reader === 'dmPerson' ? () => void open(triggerUrl(trigger.id)) : undefined })
      items.push(...footer(done))
    } else if (!managed && !groups.length && !clients.length) items.push({ id: 'empty', kind: 'empty',
      label: t('triggers.empty', { name }) })
  }
  if (editor && (editor.trigger ? admin : canCreate)) return <Edit frame={{ ...frame, items }} agent={agent}
    trigger={editor.trigger} email={editor.email} close={() => controls.setEditor(null)} />
  return <AdminContent {...frame} items={items} />
}

function Edit({ agent, frame, trigger, email, close }: Panel & {
  trigger?: AgentTriggerRecord; email?: boolean; close: () => void }) {
  const registry = useTriggerRegistry()
  const channels = useChannels()
  const { state } = useAdminList()
  const { t: triggers } = useTranslation('triggers')
  const panel = useAccountSection(frame)
  const loading = state(channels, triggers('emailReceived.loadError'))
  if (loading) return <AdminContent {...panel(triggers('editor.editTitle'), close)} items={loading} />
  return <TriggerEditor frame={frame} agents={[agent, ...registry.agents.filter(row => row.id !== agent.id)]}
    channels={registry.channels} workflowInstallations={registry.workflowInstallations}
    workflowTemplates={registry.workflowTemplates}
    defaultTarget={{ agentId: agent.id, targetKind: 'agent',
      ...(email ? { prefill: { triggerType: 'event' as const, emailOnly: true } } : {}) }}
    draftId={'agent:' + agent.id + (email ? ':email:undefined:undefined' : '')} lockTarget
    onClose={close} onSaved={close} trigger={trigger} />
}

function Weekly({ agent, frame, managed }: Panel & { managed: boolean }) {
  const { t } = useTranslation('agents')
  const { t: triggers } = useTranslation('triggers')
  const tasks = useOwnedWeeklyTasks(agent.id)
  const [id, show] = useState('')
  const { state } = useAdminList()
  const selected = tasks.data?.find(task => task.id === id)
  const fields = useWeeklyRows(id, selected, tasks.isFetching || tasks.isError, agent.id)
  const items = [...frame.items]
  const panel = useAccountSection({ ...frame, items })
  const busy = state(tasks, triggers('detail.loadFailed'))
  if (busy) items.push(...busy)
  else for (const task of tasks.data ?? []) if (task.eligible || task.canWithdraw) {
    items.push({ id: 'task-' + task.id, kind: 'row', label: task.taskName || triggers('weeklyProjection.label'),
      run: () => show(task.id) })
  }
  if (!managed && items.length === frame.items.length) items.push({ id: 'notice', kind: 'notice',
    label: t('triggers.ownerCanSee', { name: frame.title }) })
  if (id && fields.length) return <AdminContent {...panel(selected?.taskName || triggers('weeklyProjection.label'),
    () => show(''))} items={fields} />
  return <AdminContent {...frame} items={items} />
}
