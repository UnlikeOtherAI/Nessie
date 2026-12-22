import { Suspense } from 'react'
import { useTranslation } from 'react-i18next'
import { Skeleton } from '../../components/primitives/Skeleton'
import { TabBar } from '../../components/primitives/TabBar'
import type { SettingsTabHostProps } from '../../components/shared/SettingsPanel'
import { lazyDoorway } from '../../hooks/lazy-doorway'
import { useTabParam } from '../../navigation/useTabParam'

const TaskSetsPage = lazyDoorway(() => import('../TaskSetsPage').then((m) => m.TaskSetsPage))
const TriggersPage = lazyDoorway(() => import('../TriggersPage').then((m) => m.TriggersPage))
const WorkflowsPage = lazyDoorway(() => import('../WorkflowsPage').then((m) => m.WorkflowsPage))

const AUTOMATION_TABS = ['triggers', 'batch-jobs', 'workflows'] as const

type AutomationTab = (typeof AUTOMATION_TABS)[number]

const TAB_OWNED_PARAMS = [
  'search', 'status', 'type', 'agent', 'project', 'trigger',
  'template', 'installation', 'run', 'failedRuns',
  'cursor', 'direction', 'page',
]

const tabFallback = <Skeleton className="p-6" variant="list" />

/**
 * Admin › Automations: schedules and triggers, batch jobs, and multi-step workflows.
 * Each tab loads lazily so opening Triggers does not download TaskSets or Workflows.
 */
export function useAutomationTabs() {
  const { t } = useTranslation('triggers')
  const [tab, selectTab] = useTabParam('tab', AUTOMATION_TABS, 'triggers', {
    clears: TAB_OWNED_PARAMS,
  })
  const tabs: ReadonlyArray<{ label: string; value: AutomationTab }> = [
    { label: t('automations.tabs.triggers'), value: 'triggers' },
    { label: t('automations.tabs.batchJobs'), value: 'batch-jobs' },
    { label: t('automations.tabs.workflows'), value: 'workflows' },
  ]

  return { t, tab, selectTab, tabs }
}

export const AutomationsPage = () => {
  const { t, tab, selectTab, tabs } = useAutomationTabs()
  const host: SettingsTabHostProps = {
    eyebrow: t('automations.eyebrow'),
    tabs: (
      <TabBar
        ariaLabel={t('automations.ariaLabel')}
        items={tabs}
        onChange={selectTab}
        value={tab}
      />
    ),
    title: t('automations.title'),
  }

  return (
    <Suspense fallback={tabFallback}>
      {tab === 'batch-jobs' ? <TaskSetsPage host={host} />
        : tab === 'workflows' ? <WorkflowsPage host={host} />
          : <TriggersPage host={host} />}
    </Suspense>
  )
}
