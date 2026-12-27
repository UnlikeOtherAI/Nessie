import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '../../primitives/Button'
import { DataTable } from '../../shared/DataTable'
import { REVIEW_TRACKS, type FindingSummary, type ReviewPartKind } from '../../../lib/deep-test-model'
import { SeverityPill, TicketPill, TrackPill, useDeepTestWords } from './deep-test-words'

type FindingsTableProps = {
  empty: ReactNode
  findings: FindingSummary[]
  onOpen: (findingId: string) => void
}

/** The finding's ticket: its key on the board and where the fix stands. */
export const FindingTicket = ({ finding }: { finding: FindingSummary }) => {
  const { t } = useTranslation('deepTest')
  if (!finding.ticket) return <span className="text-xs text-[color:var(--tx3)]">{t('findings.ticketPending')}</span>
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="font-mono text-xs text-[color:var(--tx2)]">{finding.ticket.key}</span>
      <TicketPill progress={finding.ticket.progress} />
    </span>
  )
}

/**
 * What a review found, worst first. Includes track badges and a track filter
 * when findings come from multiple parallel review tracks.
 */
export const FindingsTable = ({ empty, findings, onOpen }: FindingsTableProps) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  const [trackFilter, setTrackFilter] = useState<'all' | ReviewPartKind>('all')

  const presentTracks = useMemo(() => {
    const set = new Set<ReviewPartKind>()
    for (const f of findings) {
      if (f.track) set.add(f.track)
    }
    return REVIEW_TRACKS.filter((tr) => set.has(tr))
  }, [findings])

  const filtered = useMemo(
    () => (trackFilter === 'all' ? findings : findings.filter((f) => f.track === trackFilter)),
    [findings, trackFilter],
  )

  return (
    <div className="grid gap-3">
      {presentTracks.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="deep-test-findings-track-filter">
          <Button
            compact
            onClick={() => setTrackFilter('all')}
            variant={trackFilter === 'all' ? 'primary' : undefined}
          >
            {t('reports.allTracks')} ({findings.length})
          </Button>
          {presentTracks.map((track) => {
            const count = findings.filter((f) => f.track === track).length
            return (
              <Button
                key={track}
                compact
                onClick={() => setTrackFilter(track)}
                variant={trackFilter === track ? 'primary' : undefined}
              >
                {words.track(track).label} ({count})
              </Button>
            )
          })}
        </div>
      ) : null}

      <DataTable
        columns={[
          {
            key: 'severity',
            header: t('findings.severity'),
            hideBelow: 'sm',
            width: '6.5rem',
            render: (finding) => <SeverityPill severity={finding.severity} />,
          },
          {
            key: 'finding',
            header: t('findings.finding'),
            render: (finding) => (
              <div className="grid min-w-0 gap-0.5">
                <span className="mb-1 flex flex-wrap items-center gap-1.5 sm:hidden">
                  <SeverityPill severity={finding.severity} />
                  {finding.track ? <TrackPill track={finding.track} /> : null}
                </span>
                <span className="whitespace-normal font-medium text-[color:var(--tx)]">{finding.title}</span>
                <span className="truncate font-mono text-xs text-[color:var(--tx3)]">{finding.where}</span>
                <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 @3xl:hidden">
                  {finding.track ? <TrackPill track={finding.track} /> : null}
                  <span className="text-xs text-[color:var(--tx2)]">{words.confidence(finding.confidence)}</span>
                  <FindingTicket finding={finding} />
                </span>
              </div>
            ),
          },
          {
            key: 'track',
            header: t('reports.track'),
            hideWhenNarrow: true,
            width: '9.5rem',
            render: (finding) =>
              finding.track ? <TrackPill track={finding.track} /> : <span className="text-xs text-[color:var(--tx3)]">—</span>,
          },
          {
            key: 'confidence',
            header: t('findings.confidence'),
            hideWhenNarrow: true,
            width: '8.5rem',
            render: (finding) => <span className="text-sm text-[color:var(--tx2)]">{words.confidence(finding.confidence)}</span>,
          },
          {
            key: 'ticket',
            header: t('findings.ticket'),
            hideWhenNarrow: true,
            width: '14rem',
            render: (finding) => <FindingTicket finding={finding} />,
          },
        ]}
        empty={empty}
        expandable={false}
        label={t('findings.label')}
        layout="fixed"
        onRowClick={(finding) => onOpen(finding.id)}
        rowActionLabel={(finding) => t('findings.open', { title: finding.title })}
        rowKey={(finding) => finding.id}
        rows={filtered}
      />
    </div>
  )
}
