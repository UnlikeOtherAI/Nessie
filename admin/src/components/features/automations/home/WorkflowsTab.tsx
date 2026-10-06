import { Icon } from '../../../primitives/icons'
import { DataTable } from '../../../shared/DataTable'
import { ago, FirstStep, KindMark, OthersHeading, OUTCOME, StatePill } from './automation-parts'
import { hasOwn, STEP_KINDS, type WorkflowStepKind, type WorkflowSummary } from './automations-home-model'

type WorkflowsTabProps = {
  now: number
  onImport: () => void
  onNew: () => void
  onOpen: (id: string) => void
  workflows: WorkflowSummary[]
}

const STEP_WORD: Record<WorkflowStepKind, string> = {
  agent: 'agent', app: 'app', message: 'message', reshape: 'reshape',
}

/** "3 steps: app → agent → message" — the shape of the chain without opening it. */
export const stepsText = (steps: WorkflowStepKind[]): string =>
  `${steps.length} ${steps.length === 1 ? 'step' : 'steps'}: ${steps.map((step) => STEP_WORD[step]).join(' → ')}`

const startsText = (workflow: WorkflowSummary): string =>
  workflow.state === 'draft' ? 'Nothing — draft'
    : workflow.startedBy.length ? `The automation ${workflow.startedBy.join(', ')}` : 'Run now button only'

const lastRunText = (workflow: WorkflowSummary, now: number): string =>
  workflow.lastRun ? `${ago(workflow.lastRun.at, now)} · ${OUTCOME[workflow.lastRun.outcome].label}` : 'Not run yet'

const WorkflowsTable = ({ now, onOpen, workflows }: Omit<WorkflowsTabProps, 'onImport' | 'onNew'>) => (
  <DataTable
    columns={[
      { key: 'workflow', header: 'Workflow', render: (workflow) => (
        <span className="flex min-w-0 items-center gap-3">
          <KindMark icon="listTree" />
          <span className="grid min-w-0 gap-0.5">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="truncate font-medium text-[color:var(--tx)]">{workflow.name}</span>
              <StatePill word={workflow.state === 'draft'
                ? { label: 'Draft', title: 'Saved, but nothing starts it yet.', tone: 'muted' }
                : { label: 'In use', title: 'It can be run now, by a person or by an automation.', tone: 'success' }} />
            </span>
            <span className="text-xs text-[color:var(--tx3)]">
              {stepsText(workflow.steps)}{workflow.owner.you ? '' : ` · built by ${workflow.owner.name}`}
            </span>
            <span className="text-xs text-[color:var(--tx3)] sm:hidden">
              Starts: {startsText(workflow)}
            </span>
            {workflow.lastRun ? (
              <span className="text-xs text-[color:var(--tx3)] sm:hidden">
                Last run: {lastRunText(workflow, now)}
                {workflow.failedThisWeek ? (
                  <span className="text-[color:var(--danger-text)]">
                    {' '}· {workflow.failedThisWeek} failed this week
                  </span>
                ) : null}
              </span>
            ) : null}
          </span>
        </span>
      ) },
      { key: 'starts', header: 'What starts it', secondary: true, width: '12rem', render: (workflow) => (
        <span className="text-sm text-[color:var(--tx2)]">{startsText(workflow)}</span>
      ) },
      { key: 'last', header: 'Last run', secondary: true, width: '9rem', render: (workflow) => (
        <span className="grid gap-0.5">
          <span className="text-sm text-[color:var(--tx2)]">{lastRunText(workflow, now)}</span>
          {workflow.failedThisWeek ? (
            <span className="text-xs text-[color:var(--danger-text)]">{workflow.failedThisWeek} failed this week</span>
          ) : null}
        </span>
      ) },
    ]}
    empty={null}
    expandable={false}
    label="Workflows"
    layout="fixed"
    onRowClick={(workflow) => onOpen(workflow.id)}
    rowActionLabel={(workflow) => `Open ${workflow.name}`}
    rowKey={(workflow) => workflow.id}
    rows={workflows}
  />
)

/**
 * Workflows: fixed chains of steps drawn in the designer. A first-time reader
 * learns what one is from the step kinds themselves and opens the designer;
 * a returning reader sees each workflow's shape, what starts it and how its
 * runs went.
 */
export const WorkflowsTab = ({ now, onImport, onNew, onOpen, workflows }: WorkflowsTabProps) => {
  if (!hasOwn(workflows)) {
    return (
      <>
        <FirstStep
          text={'A workflow is a fixed series of steps that runs the same way every time. You draw it in the designer; '
            + 'a person runs it with Run now, or an automation starts it.'}
          title="Chain steps into a workflow"
        >
          <ul className="grid gap-2 sm:grid-cols-2">
            {(['agent', 'app', 'reshape', 'message'] as const).map((kind) => (
              <li className="flex items-center gap-3 text-sm text-[color:var(--tx2)]" key={kind}>
                <KindMark icon={STEP_KINDS[kind].icon} size="sm" />
                {STEP_KINDS[kind].label}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-3">
            <button className="admin-button admin-button-primary inline-flex items-center gap-1.5" onClick={onNew}
              type="button">
              <Icon name="penTool" size="sm" />
              Open the designer
            </button>
            <button className="text-sm text-[color:var(--lnk)] hover:underline" onClick={onImport} type="button">
              Or import a workflow file
            </button>
          </div>
        </FirstStep>
        {workflows.length ? (
          <>
            <OthersHeading text="Built by other people in your team. Open one to see its steps and runs."
              title="Other people’s workflows" />
            <WorkflowsTable now={now} onOpen={onOpen} workflows={workflows} />
          </>
        ) : null}
      </>
    )
  }
  return <WorkflowsTable now={now} onOpen={onOpen} workflows={workflows} />
}
