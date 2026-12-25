import type { DevTicketUsage } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { formatCompactNumber } from '../../../../i18n/formatters'
import { DataTable } from '../../../shared/DataTable'

type Row = DevTicketUsage['rows'][number]

/**
 * What the ticket's T3 Code sessions used, by role, model and effort, so a
 * costly model, a review or a run of retries stands out. A count nobody
 * reported says so; one that is only part of the work is marked as a minimum.
 */
export const DevTicketUsageTable = ({ usage }: { usage: DevTicketUsage }) => {
  const { t, i18n } = useTranslation('dev')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const amount = (row: Row, value: number | null) => {
    if (value === null) return t('ticket.usage.notReported')
    const compact = formatCompactNumber(value, locale)
    return row.incompleteRuns ? t('ticket.usage.atLeast', { amount: compact }) : compact
  }
  const counted = (row: Row, value: number | null) => (
    <span className="tabular-nums" title={value === null ? undefined : value.toLocaleString(locale)}>
      {amount(row, value)}
    </span>
  )
  return (
    <div className="grid gap-2" data-testid="dev-ticket-usage">
      <DataTable
        columns={[
          { key: 'session', header: t('ticket.columns.session'), render: row => (
            <span className="grid min-w-0 gap-0.5 py-1">
              <span className="text-xs text-[color:var(--tx3)]">{t(`sessionRole.${row.role}`)}</span>
              <strong className="min-w-0 break-words font-semibold">
                {[row.models.join(', ') || t('ticket.usage.unknownModel'), row.effort].filter(Boolean).join(' · ')}
              </strong>
              <span className="text-xs text-[color:var(--tx2)]">
                {[
                  t('ticket.usage.runs', { amount: row.runs }),
                  row.failedRuns ? t('ticket.usage.failed', { amount: row.failedRuns }) : null,
                  row.restarts ? t('ticket.usage.restarts', { amount: row.restarts }) : null,
                ].filter(Boolean).join(' · ')}
              </span>
              <span className="text-xs text-[color:var(--tx2)] @3xl:hidden">
                {[
                  t('ticket.usage.line.input', { amount: amount(row, row.inputTokens) }),
                  t('ticket.usage.line.cached', { amount: amount(row, row.cacheReadTokens) }),
                  t('ticket.usage.line.output', { amount: amount(row, row.outputTokens) }),
                ].join(' · ')}
              </span>
            </span>
          ) },
          { key: 'input', header: t('ticket.usage.input'), align: 'right', hideWhenNarrow: true,
            render: row => counted(row, row.inputTokens) },
          { key: 'cached', header: t('ticket.usage.cached'), align: 'right', hideWhenNarrow: true,
            render: row => counted(row, row.cacheReadTokens) },
          { key: 'output', header: t('ticket.usage.output'), align: 'right', hideWhenNarrow: true,
            render: row => counted(row, row.outputTokens) },
        ]}
        empty={t('ticket.usage.none')}
        expandable={false}
        label={t('ticket.usage.title')}
        rowKey={row => JSON.stringify([row.role, row.models, row.effort])}
        rows={usage.rows}
        stackBelowSm
      />
      {usage.missingRuns ? (
        <p className="text-sm text-[color:var(--tx2)]">{t('ticket.usage.missing', { amount: usage.missingRuns })}</p>
      ) : null}
    </div>
  )
}
