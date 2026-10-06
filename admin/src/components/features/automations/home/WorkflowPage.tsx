import { useState } from 'react'
import { TabBar } from '../../../primitives/TabBar'
import { DataTable } from '../../../shared/DataTable'
import { Section } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { PageWithHelp } from '../../../shared/PageWithHelp'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { at, KindMark, MockPager, OUTCOME, StatePill } from './automation-parts'
import { workflowPageHelp } from './automations-help'
import { STEP_KINDS, type WorkflowDetail } from './automations-home-model'
import { stepsText } from './WorkflowsTab'

export const WORKFLOW_TABS = ['steps', 'runs'] as const
export type WorkflowTab = (typeof WORKFLOW_TABS)[number]

type WorkflowPageProps = {
  initialTab?: WorkflowTab
  onAutomate: () => void
  onBack: () => void
  workflow: WorkflowDetail
}

const Steps = ({ onAutomate, workflow }: { onAutomate: () => void; workflow: WorkflowDetail }) => (
  <div className="grid gap-8">
    <Section description="In the order they run. Each step gets what the step before it returned." title="Steps">
      <ol className="grid gap-0">
        {workflow.stepDetails.map((step, index) => (
          <li className="relative flex items-start gap-3 pb-5 last:pb-0" key={step.text}>
            {index < workflow.stepDetails.length - 1 ? (
              <span aria-hidden className="absolute left-[17px] top-9 bottom-0 w-px bg-[color:var(--sep)]" />
            ) : null}
            <KindMark icon={STEP_KINDS[step.kind].icon} />
            <span className="grid gap-0.5 pt-1">
              <span className="text-sm font-medium text-[color:var(--tx)]">{index + 1}. {step.text}</span>
              <span className="text-xs text-[color:var(--tx3)]">{STEP_KINDS[step.kind].label}</span>
            </span>
          </li>
        ))}
      </ol>
    </Section>
    <Section title="What starts it">
      {workflow.startedBy.length ? (
        <p className="text-sm text-[color:var(--tx2)]">
          The automation {workflow.startedBy.map((name) => `“${name}”`).join(' and ')}, and anyone allowed,
          with Run now.
        </p>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-[color:var(--tx2)]">Only a person, with Run now. To run it on a schedule or when
            something happens, start it from an automation.</p>
          <button className="admin-button admin-button-secondary" onClick={onAutomate} type="button">
            Start it automatically…
          </button>
        </div>
      )}
    </Section>
  </div>
)

const Runs = ({ workflow }: { workflow: WorkflowDetail }) => (
  <DataTable
    columns={[
      { key: 'when', header: 'When', width: '10rem',
        render: (run) => <span className="text-sm text-[color:var(--tx2)]">{at(run.at)}</span> },
      { key: 'what', header: 'What happened', render: (run) => (
        <span className="grid gap-0.5">
          <span className="text-sm text-[color:var(--tx)]">
            {run.outcome === 'failed' && run.failedStep
              ? `Failed at step ${run.failedStep}` : OUTCOME[run.outcome].label}
          </span>
          <span className="text-xs text-[color:var(--tx3)]">Started by {run.cause}</span>
        </span>
      ) },
      { key: 'result', header: 'Result', secondary: true, width: '8rem',
        render: (run) => <StatePill word={OUTCOME[run.outcome]} /> },
    ]}
    empty="It has not run yet."
    expandable={false}
    label={`${workflow.name} runs`}
    layout="fixed"
    onRowClick={() => undefined}
    rowActionLabel={(run) => `Open the run of ${at(run.at)}`}
    rowKey={(run) => run.id}
    rows={workflow.runs}
  />
)

/**
 * One workflow: its steps in order and what starts it (Steps), and how its
 * runs went (Runs). Changing the steps is the designer's job, so that is the
 * page's main action; Run now sits beside it.
 */
export const WorkflowPage = ({ initialTab = 'steps', onAutomate, onBack, workflow }: WorkflowPageProps) => {
  const [tab, setTab] = useState<WorkflowTab>(initialTab)
  const actions: PageHeaderAction[] = [
    ...(workflow.state === 'in_use' ? [{ icon: 'play' as const, id: 'run', label: 'Run now', onSelect: () => undefined,
      priority: 60 }] : []),
    { icon: 'penTool', id: 'design', label: 'Open in designer', onSelect: () => undefined, priority: 50 },
    { id: 'more', items: [
      { id: 'export', label: 'Download as a file', onSelect: () => undefined },
      { id: 'sep', kind: 'separator' },
      { id: 'delete', label: 'Delete workflow…', onSelect: () => undefined },
    ], kind: 'menu', label: 'More', priority: 20 },
  ]
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={actions}
        backLabel="Back to Workflows"
        eyebrow="Workflows"
        leading={<KindMark icon="listTree" />}
        onBack={onBack}
        subtitleContent={
          <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx3)]">
            <StatePill word={workflow.state === 'draft'
              ? { label: 'Draft', title: 'Saved, but nothing starts it yet.', tone: 'muted' }
              : { label: 'In use', title: 'It can be run now, by a person or by an automation.', tone: 'success' }} />
            <span>{stepsText(workflow.steps)} · built by {workflow.owner.you ? 'you' : workflow.owner.name}</span>
          </div>
        }
        tabs={
          <TabBar ariaLabel="Workflow sections" collapse="never" onChange={setTab} value={tab}
            items={[
              { label: 'Steps', value: 'steps' }, { count: workflow.runs.length, label: 'Runs', value: 'runs' },
            ]} />
        }
        title={workflow.name}
      />
      <div className="admin-page-body min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5">
        <PageWithHelp help={workflowPageHelp}>
          {tab === 'steps' ? <Steps onAutomate={onAutomate} workflow={workflow} /> : <Runs workflow={workflow} />}
        </PageWithHelp>
      </div>
      {tab === 'runs' ? <MockPager last={workflow.runs.length} total={workflow.runs.length} /> : null}
    </div>
  )
}
