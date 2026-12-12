import { useTranslation } from 'react-i18next'
import type { OutreachBatchSummary } from '@nessie/schemas'

import { Pill } from '../../../primitives/Pill'
import { DataTable } from '../../../shared/DataTable'
import { formatCount } from '../newsletter/newsletter-format'
import { STATUS_TONE, statusSentence } from './outreach-model'

/** The status word alone, for the chip; the sentence with its moment sits beside it. */
export const BatchStatusPill = ({ status }: { status: OutreachBatchSummary['status'] }) => {
  const { t } = useTranslation('commsOutreach')
  return <Pill height="control" radius="chip" tone={STATUS_TONE[status]}>{t(`status.${status}`)}</Pill>
}

/**
 * The batches, newest first. The name is the team's handle and the channel is
 * where it goes out from; status carries its moment, or how far a send has
 * got; To says how many it reaches once that is known; Replied is what a
 * person compares batches by. A row opens the batch.
 */
export const BatchesTable = ({ batches, loading = false, onOpen }: {
  batches: OutreachBatchSummary[]
  loading?: boolean
  onOpen: (id: string) => void
}) => {
  const { i18n, t } = useTranslation('commsOutreach')
  const locale = i18n.language
  const where = (batch: OutreachBatchSummary) => (batch.endpoint
    ? t('table.via', { channel: t(`channels.${batch.channel}`), label: batch.endpoint.label })
    : t('table.channelGone', { channel: t(`channels.${batch.channel}`) }))
  // Until the audience is fixed there is no count to give.
  const reaches = (batch: OutreachBatchSummary) =>
    (batch.counts.recipients > 0 ? t('table.people', { count: batch.counts.recipients }) : '—')
  const replied = (batch: OutreachBatchSummary) =>
    (batch.status === 'sent' || batch.status === 'sending' || batch.status === 'paused'
      ? formatCount(batch.counts.replied, locale) : '—')
  return (
    <DataTable
      columns={[
        {
          header: t('table.batch'),
          key: 'name',
          render: (batch) => (
            <div className="min-w-0">
              <div className="truncate font-medium">{batch.name}</div>
              <div className="truncate text-xs text-[color:var(--tx2)]">{where(batch)}</div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[color:var(--tx3)] @3xl:hidden">
                <BatchStatusPill status={batch.status} />
                <span>{statusSentence(batch, t, locale)}</span>
              </div>
            </div>
          ),
        },
        {
          header: t('table.status'),
          hideWhenNarrow: true,
          key: 'status',
          render: (batch) => (
            <div className="flex flex-col items-start gap-1">
              <BatchStatusPill status={batch.status} />
              <span className="text-xs text-[color:var(--tx3)]">{statusSentence(batch, t, locale)}</span>
            </div>
          ),
        },
        { align: 'right', header: t('table.to'), hideWhenNarrow: true, key: 'to', render: reaches },
        { align: 'right', header: t('table.replied'), hideWhenNarrow: true, key: 'replied', render: replied },
      ]}
      expandable={false}
      label={t('table.label')}
      layout="fixed"
      loading={loading}
      onRowClick={(batch) => onOpen(batch.id)}
      rowActionLabel={(batch) => t('table.open', { name: batch.name })}
      rowKey={(batch) => batch.id}
      rows={batches}
    />
  )
}
