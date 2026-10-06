import { Icon } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { DataTable } from '../../../shared/DataTable'
import { FirstStep, LIST_JOB_STATE, OthersHeading, ProgressBar, StatePill } from './automation-parts'
import { hasOwn, type ListJobSummary } from './automations-home-model'

type ListJobsTabProps = {
  jobs: ListJobSummary[]
  onNew: (from: 'file' | 'typed') => void
  onOpen: (id: string) => void
}

const progressText = (job: ListJobSummary): string => {
  const { done, problems, total } = job.progress
  const base = `${done.toLocaleString('en-GB')} of ${total.toLocaleString('en-GB')} done`
  return problems ? `${base} · ${problems} need${problems === 1 ? 's' : ''} you` : base
}

const ListJobsTable = ({ jobs, onOpen }: { jobs: ListJobSummary[]; onOpen: (id: string) => void }) => (
  <DataTable
    columns={[
      { key: 'job', header: 'List job', render: (job) => (
        <span className="grid min-w-0 gap-0.5">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="truncate font-medium text-[color:var(--tx)]">{job.name}</span>
            <StatePill word={LIST_JOB_STATE[job.state]} />
          </span>
          <span className="text-xs text-[color:var(--tx3)]">
            {job.source}{job.owner.you ? '' : ` · started by ${job.owner.name}`}
          </span>
          {job.state === 'waiting' && job.waitingFor ? (
            <span className="text-xs text-[color:var(--tx3)]">Waiting for {job.waitingFor}</span>
          ) : null}
          <span className="grid gap-1 pt-1 sm:hidden">
            <ProgressBar done={job.progress.done} label={`${job.name} progress`} total={job.progress.total} />
            <span className="text-xs text-[color:var(--tx3)]">{progressText(job)}</span>
          </span>
        </span>
      ) },
      { key: 'progress', header: 'Progress', secondary: true, width: '11rem', render: (job) => (
        <span className="grid gap-1.5">
          <ProgressBar done={job.progress.done} label={`${job.name} progress`} total={job.progress.total} />
          <span className={job.progress.problems
            ? 'text-xs text-[color:var(--warning-text)]' : 'text-xs text-[color:var(--tx3)]'}>
            {progressText(job)}
          </span>
        </span>
      ) },
      { key: 'results', header: 'Answers go to', secondary: true, width: '12rem', render: (job) => (
        <span className="text-sm text-[color:var(--tx2)]">{job.resultsTo}</span>
      ) },
    ]}
    empty={null}
    expandable={false}
    label="List jobs"
    layout="fixed"
    onRowClick={(job) => onOpen(job.id)}
    rowActionLabel={(job) => `Open ${job.name}`}
    rowKey={(job) => job.id}
    rows={jobs}
  />
)

/**
 * List jobs (today's Batch jobs). A first-time reader gets what one is in a
 * sentence and the two ways to start; a returning reader gets their jobs with
 * progress, and a job that needs them said first.
 */
export const ListJobsTab = ({ jobs, onNew, onOpen }: ListJobsTabProps) => {
  if (!hasOwn(jobs)) {
    return (
      <>
        <FirstStep
          text={'Give an AI model a list — the rows of a spreadsheet, or items you type — and it works through '
            + 'them one at a time, keeping every answer. Good for research, sorting or filling in a column, '
            + 'row by row.'}
          title="Have a list worked through, item by item"
        >
          <div className="flex flex-wrap gap-3">
            <button className="admin-button admin-button-primary inline-flex items-center gap-1.5"
              onClick={() => onNew('file')} type="button">
              <Icon name="fileSpreadsheet" size="sm" />
              Start from a file in Documents
            </button>
            <button className="admin-button admin-button-secondary inline-flex items-center gap-1.5"
              onClick={() => onNew('typed')} type="button">
              <Icon name="pencilLine" size="sm" />
              Type the items
            </button>
          </div>
          <p className="text-sm text-[color:var(--tx3)]">
            For example: “For each company, find its website, its size and its city.”
          </p>
        </FirstStep>
        {jobs.length ? (
          <>
            <OthersHeading text="Started by other people in your team. Open one to see its answers."
              title="Other people’s list jobs" />
            <ListJobsTable jobs={jobs} onOpen={onOpen} />
          </>
        ) : null}
      </>
    )
  }
  const needsYou = jobs.find((job) => job.owner.you && job.state === 'needs_you')
  return (
    <>
      {needsYou ? (
        <Notice tone="warning">
          <span className="flex flex-wrap items-center justify-between gap-3">
            <span>
              <strong>{needsYou.name} is waiting for you.</strong> An item could not be done, so the job waits there
              until you retry it or skip it.
            </span>
            <button className="admin-button admin-button-secondary" onClick={() => onOpen(needsYou.id)} type="button">
              Show the items
            </button>
          </span>
        </Notice>
      ) : null}
      <ListJobsTable jobs={jobs} onOpen={onOpen} />
    </>
  )
}
