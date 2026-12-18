import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTable } from '../../shared/DataTable'
import type { FindingSummary } from './deep-test-model'
import { SeverityPill, TicketPill, useDeepTestWords } from './deep-test-words'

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
 * What a review found, worst first. A row answers "what do we fix next, and
 * is anybody on it?": how bad, what and where, how sure DeepTest is, and the
 * ticket that tracks the fix. It opens the finding on its own page.
 */
export const FindingsTable = ({ empty, findings, onOpen }: FindingsTableProps) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  return (
    <DataTable
      columns={[
        { key: 'severity', header: t('findings.severity'), hideBelow: 'sm', width: '6.5rem',
          render: (finding) => <SeverityPill severity={finding.severity} /> },
        { key: 'finding', header: t('findings.finding'), render: (finding) => (
          <div className="grid min-w-0 gap-0.5">
            {/* A phone has no room for a column that holds one word: the severity leads the finding instead. */}
            <span className="mb-1 sm:hidden"><SeverityPill severity={finding.severity} /></span>
            <span className="whitespace-normal font-medium text-[color:var(--tx)]">{finding.title}</span>
            <span className="truncate font-mono text-xs text-[color:var(--tx3)]">{finding.where}</span>
            <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 @3xl:hidden">
              <span className="text-xs text-[color:var(--tx2)]">{words.confidence(finding.confidence)}</span>
              <FindingTicket finding={finding} />
            </span>
          </div>
        ) },
        { key: 'confidence', header: t('findings.confidence'), hideWhenNarrow: true, width: '8.5rem',
          render: (finding) => <span className="text-sm text-[color:var(--tx2)]">{words.confidence(finding.confidence)}</span> },
        { key: 'ticket', header: t('findings.ticket'), hideWhenNarrow: true, width: '14rem',
          render: (finding) => <FindingTicket finding={finding} /> },
      ]}
      empty={empty}
      expandable={false}
      label={t('findings.label')}
      layout="fixed"
      onRowClick={(finding) => onOpen(finding.id)}
      rowActionLabel={(finding) => t('findings.open', { title: finding.title })}
      rowKey={(finding) => finding.id}
      rows={findings}
    />
  )
}
