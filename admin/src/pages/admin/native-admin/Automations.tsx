import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { useAutomationTabs } from '../AutomationsPage'
import { useTriggerList } from '../../TriggersPage'
import { useTaskSetList } from '../../TaskSetsPage'
import { taskSetCreatePath, taskSetPath } from '../../../navigation/task-sets'
import { taskSetProgress, taskSetTimestamp } from '../../../components/features/task-sets/presentation'
import { deliveryStatusSentence, triggerStateSentence } from '../../../lib/status-sentences'
import { formatRelativeTime, formatTimestamp, formatTriggerTarget, getScheduleSummary, getTriggerHealthMessage,
  getTriggerTypeLabel, managedTriggerNameKey } from '../../../components/features/triggers/trigger-presentation'
import { triggerUrl } from '../../../facades/alerts/trigger-url'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import type { AdminPublisher, AdminItem } from '../../../lib/native-admin-presentation'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { DocumentTriggerCreate } from './DocumentTriggerCreate'
import { TriggerEditor } from './TriggerEditor'
import { pick, textField } from './AdminFields'
import { Workflows } from './Workflows'

export default function Automations({ publish }: AdminPublisher) {
  const { t, tab, tabs, selectTab } = useAutomationTabs()
  const [search] = useSearchParams()
  const items: AdminItem[] = [{ id: 'automations', kind: 'tabs', label: t('automations.ariaLabel'), selected: tab,
    choices: tabs.map(({ label, value }) => ({ id: value, label, run: () => selectTab(value) })) }]
  const frame = { title: t('automations.title'), publish, items }
  if (tab === 'batch-jobs') return <Batches {...frame} />
  if (tab === 'workflows') return <Workflows {...frame} />
  // Documents' "Tell an agent when this changes" arrives here naming what was chosen.
  const spaceId = search.get('documentSpace')
  const pageId = search.get('documentPage')
  if (spaceId && pageId) {
    return <DocumentTriggerCreate frame={{ ...frame, items: [] }} spaceId={spaceId} pageId={pageId} />
  }
  return <Triggers {...frame} />
}

function Batches(frame: AccountFrame) {
  const { t, navigate, rows } = useTaskSetList()
  const { state, footer } = useAdminList()
  const items: AdminItem[] = [...frame.items, { id: 'batch-info', kind: 'notice', label: t('list.subtitle') },
    { id: 'create', kind: 'button', primary: true, label: t('list.new'), run: () => void navigate(taskSetCreatePath()) }]
  const loading = state(rows.query, t('list.loadError'))
  if (loading) items.push(...loading)
  else if (!rows.items.length) items.push({ id: 'empty', kind: 'empty', label: t('list.empty') })
  else for (const set of rows.items) items.push({ id: set.id, kind: 'row', label: set.name,
    detail: [set.processor.model, taskSetProgress(set), taskSetTimestamp(set.statusChangedAt)].join(' · '),
    meta: t('statuses.' + set.status), run: () => void navigate(taskSetPath(set.id)) })
  return <AdminContent {...frame} items={[...items, ...footer(rows, true)]} />
}

function Triggers(frame: AccountFrame) {
  const { t: common } = useTranslation('common')
  const admin = useIsOrganizationAdmin()
  const { t, navigate, state, typeOptions } = useTriggerList()
  const { state: query, footer } = useAdminList()
  const { list, registry, setCreateDialogOpen, agentOptions, projectOptions } = state
  const items = [...frame.items]
  if (!admin) return <AdminContent {...frame}
    items={[...items, { id: 'denied', kind: 'empty', label: common('adminAccessRequired') }]} />
  items.push({ id: 'new-trigger', kind: 'button', primary: true, label: t('list.new'), run: () => setCreateDialogOpen(true) },
    { id: 'description', kind: 'notice', label: t('list.description') },
    textField('search', t('list.search'), state.searchQuery, state.setSearchQuery,
      { placeholder: t('list.searchPlaceholder'), limit: 512 }),
    pick('status', t('list.filterByStatus'), state.statusFilter, [
      { label: t('status.all'), value: 'all' }, { label: t('list.on'), value: 'active' },
      { label: t('list.turnedOff'), value: 'paused' }, { label: t('status.error'), value: 'error' },
      { label: t('list.done'), value: 'done' },
    ] as const, state.setStatusFilter),
    pick('type', t('list.filterByType'), state.typeFilter, typeOptions, state.setTypeFilter),
    pick('agent', t('list.filterByAgent'), state.agentFilter,
      [{ value: '', label: t('list.allAgents') }, ...agentOptions], state.setAgentFilter),
    pick('project', t('list.filterByProject'), state.projectFilter,
      [{ value: '', label: t('list.allProjects') }, ...projectOptions], state.setProjectFilter))
  const loading = query(list.query, t('detail.loadFailed'))
  if (loading) items.push(...loading)
  else if (!list.items.length) items.push({ id: 'empty', kind: 'empty', label: t(state.totalCount ? 'list.noMatches' : 'list.empty') })
  else for (const row of list.items) {
    const key = managedTriggerNameKey(row)
    const manual = row.privateManualStart
    const type = row.type === 'manual' ? t('typeLabels.manual') : getTriggerTypeLabel(row)
    const label = manual ? t('detail.privateManualStart') : key ? t(key) : row.name ?? type
    const status = manual ? deliveryStatusSentence('delivered').label : triggerStateSentence(row).label
    const health = row.status === 'error' || row.status === 'needs_reauthorization' || row.scheduledFailures?.lastError
      ? getTriggerHealthMessage(row) : null
    const when = manual ? formatTimestamp(row.lastFiredAt) : row.done ? t('table.lastRan') + ' ' + formatTimestamp(row.lastFiredAt)
      : row.status === 'active' && row.nextRunAt ? t('table.nextRun') + ' ' + formatRelativeTime(row.nextRunAt) : null
    const detail = [formatTriggerTarget(row, registry), !manual && getScheduleSummary(row), when, health,
      row.scheduledFailures?.count ? t('circuit.count', { count: row.scheduledFailures.count }) : null]
      .filter(Boolean).join('\n')
    const meta = manual ? status : [type, status, t(row.visibility === 'private' ? 'visibility.private' : 'visibility.team')].join(' · ')
    items.push({ id: row.id, kind: 'row', label, detail, meta, run: () => void navigate(triggerUrl(row.id)) })
  }
  items.push(...footer(list, true))
  if (state.isCreateDialogOpen) return <TriggerEditor frame={{ ...frame, items }} agents={state.agents}
    channels={state.channels} defaultTarget={state.defaultCreateTarget} onClose={() => setCreateDialogOpen(false)}
    onSaved={row => void navigate(triggerUrl(row.id))} workflowInstallations={state.workflowInstallations}
    workflowTemplates={state.workflowTemplates} />
  return <AdminContent {...frame} items={items} />
}
