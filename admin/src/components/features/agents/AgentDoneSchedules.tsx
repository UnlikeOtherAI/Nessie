import type { AgentDoneTriggerRecord } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { triggerUrl } from '../../../facades/alerts/trigger-url'
import type { PagedList } from '../../../facades/pagination/usePagedList'
import type { AgentTriggerRecord } from '../../../lib/api-client'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Pill } from '../../primitives/Pill'
import { DataTable, type DataTableColumn } from '../../shared/DataTable'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { formatTimestamp, getScheduleSummary } from '../triggers/trigger-presentation'
import { TriggerVisibilityPill } from '../triggers/TriggerVisibilityField'

/**
 * The paged read of an agent's done one-off schedules, as the Triggers tab
 * holds it. The list and its pager are two elements because a page that owns a
 * footer puts the pager there (`AgentScheduleTab`), while a panel inside a
 * conversation closes its own list with it.
 */
export type DoneScheduleList = PagedList<AgentDoneTriggerRecord>

/**
 * One done one-off as the table draws it: the record and how its run ended. A
 * paged row is one; so is a dashboard's done schedule, which arrives in its
 * short unpaged list with no outcome read.
 */
export type DoneScheduleRow = {
  lastOutcome: AgentDoneTriggerRecord['lastOutcome']
  trigger: AgentTriggerRecord
}

const OUTCOME_TONE = { cancelled: 'muted', completed: 'success', failed: 'danger' } as const
const OUTCOME_LABEL = {
  cancelled: 'runState.cancelled',
  completed: 'runState.succeeded',
  failed: 'runState.failed',
} as const

const Outcome = ({ outcome }: { outcome: DoneScheduleRow['lastOutcome'] }) => {
  const { t } = useTranslation('triggers')
  if (!outcome) return null
  return (
    <Pill data-testid="done-schedule-outcome" size="sm" tone={OUTCOME_TONE[outcome]} uppercase={false}>
      {t(OUTCOME_LABEL[outcome])}
    </Pill>
  )
}

/**
 * One-off schedules that have already run, one line each, under the live ones.
 *
 * They are kept because a person still asks "did that reminder go out?", and
 * collapsed because the answer is a name, a time and a result. Anything more —
 * what it was told to do, its delivery — is on the trigger's own page, which a
 * row opens for somebody who may read it; giving it a new time there puts it
 * back among the live schedules.
 */
export const AgentDoneSchedules = ({
  loading = false,
  marksPrivate = false,
  openable,
  rows,
}: {
  loading?: boolean
  marksPrivate?: boolean
  /** Whether this reader may open a trigger's page; the row is plain text otherwise. */
  openable: boolean
  rows: DoneScheduleRow[]
}) => {
  const { t } = useTranslation('agents')
  const navigate = useOpenRoute()
  const nameOf = (row: DoneScheduleRow) => row.trigger.name ?? getScheduleSummary(row.trigger)
  const ran = (row: DoneScheduleRow) => row.trigger.lastFiredAt
    ? formatTimestamp(row.trigger.lastFiredAt)
    : t('triggers.done.didNotRun')
  const columns: DataTableColumn<DoneScheduleRow>[] = [
    {
      header: t('triggers.done.heading'),
      key: 'schedule',
      render: (row) => (
        <>
          <span className="flex flex-wrap items-center gap-2">
            <span className="break-words font-medium">{nameOf(row)}</span>
            {marksPrivate ? <TriggerVisibilityPill visibility={row.trigger.visibility} /> : null}
          </span>
          {/* The Ran and Result columns, folded under the name while the table is narrow. */}
          <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[color:var(--tx3)] @3xl:hidden">
            <span>{ran(row)}</span>
            <Outcome outcome={row.lastOutcome} />
          </span>
        </>
      ),
    },
    { header: t('triggers.done.ran'), hideWhenNarrow: true, key: 'ran', render: ran, width: '13rem' },
    {
      header: t('triggers.done.result'),
      hideWhenNarrow: true,
      key: 'result',
      render: (row) => <Outcome outcome={row.lastOutcome} />,
      width: '9rem',
    },
  ]
  return (
    <div data-testid="agent-done-schedules">
      <DataTable
        canOpenRow={() => openable}
        columns={columns}
        expandable={false}
        label={t('triggers.done.label')}
        layout="fixed"
        loading={loading}
        onRowClick={(row) => { void navigate(triggerUrl(row.trigger.id)) }}
        rowActionLabel={(row) => t('triggers.done.open', { name: nameOf(row) })}
        rowKey={(row) => row.trigger.id}
        rows={rows}
        skeletonRows={3}
      />
    </div>
  )
}

/** The done list's pager: nothing while every done schedule is already on screen. */
export const DoneSchedulesPager = ({ className, list }: { className?: string; list: DoneScheduleList }) => (
  <PaginationFooter
    canNext={list.canNext}
    canPrevious={list.canPrevious}
    {...(className ? { className } : {})}
    label={list.label}
    onPageChange={list.onPageChange}
    onPageSizeChange={list.onPageSizeChange}
    page={list.page}
    pageCount={list.pageCount}
    pageSize={list.pageSize}
  />
)
