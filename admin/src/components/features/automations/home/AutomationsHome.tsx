import { useState } from 'react'
import { TabBar } from '../../../primitives/TabBar'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { PageWithHelp } from '../../../shared/PageWithHelp'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { MockPager } from './automation-parts'
import { automationsHelp, listJobsHelp, workflowsHelp } from './automations-help'
import { hasOwn, type AutomationsHomeData, type StartKind } from './automations-home-model'
import { AutomationsTab } from './AutomationsTab'
import { ListJobsTab } from './ListJobsTab'
import { WorkflowsTab } from './WorkflowsTab'

export const HOME_TABS = ['automations', 'lists', 'workflows'] as const
export type HomeTab = (typeof HOME_TABS)[number]

export type AutomationsHomeProps = {
  data: AutomationsHomeData
  initialTab?: HomeTab
  /** A fixed clock, so the pictures do not change by the minute. */
  now?: number
  onImportWorkflow: () => void
  onNewAutomation: (kind?: StartKind) => void
  onNewListJob: (from: 'file' | 'typed') => void
  onNewWorkflow: () => void
  onOpenAutomation: (id: string) => void
  onOpenListJob: (id: string) => void
  onOpenWorkflow: (id: string) => void
}

/** One line on every tab, telling the three apart before a person picks one. */
const SUBTITLE = 'Automation: an agent does a task by itself, at set times or when something happens. '
  + 'List job: an AI works through a spreadsheet once, row by row. Workflow: fixed steps you draw yourself.'

/**
 * Admin › Automations, split by what a person came to do rather than by
 * record type: have an agent act by itself (Automations), have a list worked
 * through (List jobs), or chain fixed steps (Workflows). Each tab opens on
 * the first step for someone who has none of their own, and on their things
 * for someone who has; other people's never count. The help rail is one per
 * page, so folding it on one tab folds it on all three.
 */
export const AutomationsHome = ({
  data, initialTab = 'automations', now = Date.now(), onImportWorkflow, onNewAutomation, onNewListJob, onNewWorkflow,
  onOpenAutomation, onOpenListJob, onOpenWorkflow,
}: AutomationsHomeProps) => {
  const [tab, setTab] = useState<HomeTab>(initialTab)
  const create: Record<HomeTab, PageHeaderAction> = {
    automations: { icon: 'plus', id: 'new', label: 'New automation', onSelect: () => onNewAutomation(), primary: true,
      priority: 100 },
    lists: { icon: 'plus', id: 'new', label: 'New list job', onSelect: () => onNewListJob('file'), primary: true,
      priority: 100 },
    workflows: { icon: 'plus', id: 'new', label: 'New workflow', onSelect: onNewWorkflow, primary: true,
      priority: 100 },
  }
  const actions: PageHeaderAction[] = [
    create[tab],
    ...(tab === 'workflows' && hasOwn(data.workflows) ? [{
      id: 'more', items: [{ id: 'import', label: 'Import a workflow file', onSelect: onImportWorkflow }],
      kind: 'menu' as const, label: 'More', priority: 20,
    }] : []),
  ]
  const help = tab === 'automations' ? automationsHelp
    : tab === 'lists' ? listJobsHelp : workflowsHelp(!hasOwn(data.workflows))
  // Counts are the reader's own: a colleague's four automations are not four of yours.
  const own = (rows: ReadonlyArray<{ owner: { you: boolean } }>) => rows.filter((row) => row.owner.you).length
  const rows = tab === 'automations' ? data.automations.length
    : tab === 'lists' ? data.listJobs.length : data.workflows.length
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={actions}
        eyebrow="Agents"
        subtitleContent={<p className="max-w-3xl text-sm text-[color:var(--tx3)]">{SUBTITLE}</p>}
        tabs={
          <TabBar
            ariaLabel="Automations sections"
            items={[
              { count: own(data.automations), label: 'Automations', value: 'automations' },
              { count: own(data.listJobs), label: 'List jobs', value: 'lists' },
              { count: own(data.workflows), label: 'Workflows', value: 'workflows' },
            ]}
            onChange={setTab}
            value={tab}
          />
        }
        title="Automations"
      />
      <div className="admin-page-body min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5">
        <PageWithHelp help={help}>
          {tab === 'automations' ? (
            <AutomationsTab automations={data.automations} now={now} onNew={onNewAutomation}
              onOpen={onOpenAutomation} />
          ) : null}
          {tab === 'lists' ? <ListJobsTab jobs={data.listJobs} onNew={onNewListJob} onOpen={onOpenListJob} /> : null}
          {tab === 'workflows' ? (
            <WorkflowsTab now={now} onImport={onImportWorkflow} onNew={onNewWorkflow} onOpen={onOpenWorkflow}
              workflows={data.workflows} />
          ) : null}
        </PageWithHelp>
      </div>
      {rows ? <MockPager last={rows} total={rows} /> : null}
    </div>
  )
}
