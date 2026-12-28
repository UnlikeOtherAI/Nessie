import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTable, type DataTableColumn } from '../../shared/DataTable'
import type { FindingSummary } from '../../../lib/deep-test-model'
import type { FindingList } from '../../../lib/deep-test-triage'
import { SeverityPill, TicketPill, TrackPill, useDeepTestWords } from './deep-test-words'
import { TickBox } from './TickBox'

type FindingsTableProps = {
  empty: ReactNode
  /** Which list this is: it says what the last column tells. */
  list: FindingList
  onOpen: (findingId: string) => void
  /** Every finding the filters leave; the box over the column ticks them all, on every page. */
  onTick?: (rows: readonly FindingSummary[], on: boolean) => void
  rows: FindingSummary[]
  shown: readonly FindingSummary[]
  ticked: ReadonlySet<string>
  /** Several kinds of review found these, so each row says which. */
  withTracks: boolean
}

/** What was decided about a finding: its ticket and where the fix stands, that it was put aside, or nothing yet. */
export const FindingTicket = ({ finding }: { finding: FindingSummary }) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  if (finding.ticket) {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-xs text-[color:var(--tx2)]">{finding.ticket.key}</span>
        <TicketPill progress={finding.ticket.progress} />
      </span>
    )
  }
  if (finding.ignored) {
    const date = words.date(finding.ignored.at)
    return (
      <span className="text-xs text-[color:var(--tx3)]">
        {finding.ignored.by ? t('findings.ignoredBy', { date, name: finding.ignored.by }) : t('findings.ignoredOn', { date })}
      </span>
    )
  }
  return <span className="text-xs text-[color:var(--tx3)]">{t('findings.ticketPending')}</span>
}

/** Findings one by one, worst first. A row opens the finding; its tick puts it with those to decide about together. */
export const FindingsTable = ({ empty, list, onOpen, onTick, rows, shown, ticked, withTracks }: FindingsTableProps) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  const tickedShown = shown.filter((finding) => ticked.has(finding.id)).length
  // How sure DeepTest is helps to make a decision; once it is made, the list says what it was.
  const last: DataTableColumn<FindingSummary> = list === 'new'
    ? { key: 'confidence', header: t('findings.confidence'), hideWhenNarrow: true, width: '9rem',
        render: (finding) => <span className="text-sm text-[color:var(--tx2)]">{words.confidence(finding.confidence)}</span> }
    : { key: 'decision', header: t(list === 'ticket' ? 'findings.ticket' : 'findings.decision'), hideWhenNarrow: true,
        width: '15rem', render: (finding) => <FindingTicket finding={finding} /> }
  const columns: DataTableColumn<FindingSummary>[] = [
    ...(onTick ? [{
      compact: true, key: 'tick', width: '3rem',
      header: <TickBox checked={shown.length > 0 && tickedShown === shown.length} label={t('triage.selectAll', { count: shown.length })}
        onChange={(on) => onTick(shown, on)} some={tickedShown > 0} />,
      render: (finding: FindingSummary) => (
        <TickBox checked={ticked.has(finding.id)} label={t('triage.select', { title: finding.title })}
          onChange={(on) => onTick([finding], on)} />
      ),
    }] : []),
    { key: 'severity', header: t('findings.severity'), hideBelow: 'sm', width: '6.5rem',
      render: (finding) => <SeverityPill severity={finding.severity} /> },
    { key: 'finding', header: t('findings.finding'), render: (finding) => (
      <div className="grid min-w-0 gap-0.5">
        <span className="mb-1 flex flex-wrap items-center gap-1.5 sm:hidden">
          <SeverityPill severity={finding.severity} />
          {withTracks && finding.track ? <TrackPill track={finding.track} /> : null}
        </span>
        <span className="whitespace-normal font-medium text-[color:var(--tx)]">{finding.title}</span>
        {finding.where ? <span className="truncate font-mono text-xs text-[color:var(--tx3)]">{finding.where}</span> : null}
        <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 @3xl:hidden">
          {withTracks && finding.track ? <span className="hidden sm:inline"><TrackPill track={finding.track} /></span> : null}
          {list === 'new' ? (
            <span className="text-xs text-[color:var(--tx2)]">
              {finding.confidence === 'unchecked' ? words.confidence('unchecked')
                : t('findings.confidenceValue', { confidence: words.confidence(finding.confidence) })}
            </span>
          ) : <FindingTicket finding={finding} />}
        </span>
      </div>
    ) },
    ...(withTracks ? [{
      key: 'track', header: t('reports.track'), hideWhenNarrow: true, width: '9.5rem',
      render: (finding: FindingSummary) => finding.track ? <TrackPill track={finding.track} /> : null,
    }] : []),
    last,
  ]
  return (
    <DataTable
      columns={columns}
      empty={empty}
      expandable={false}
      label={t('findings.label')}
      layout="fixed"
      onRowClick={(finding) => onOpen(finding.id)}
      rowActionLabel={(finding) => t('findings.open', { title: finding.title })}
      rowKey={(finding) => finding.id}
      rows={rows}
    />
  )
}
