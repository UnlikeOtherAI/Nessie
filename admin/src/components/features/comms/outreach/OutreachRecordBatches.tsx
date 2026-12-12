import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { OutreachBatchSummary } from '@nessie/schemas'

import { formatDay } from '../newsletter/newsletter-format'
import { BatchStatusPill } from './BatchesTable'
import { outreachBatchPath } from '../../../../facades/comms/outreach-paths'

/** How many of a person's recent batches their record lists; the rest are on each batch's page. */
export const RECORD_BATCHES_SHOWN = 5

/**
 * The outreach batches that reached one person, on their record's
 * *Marketing & messages* section: which, on what channel, and when, each
 * opening its batch. The list is the server's, read as the person looking.
 */
export const OutreachRecordBatches = ({ batches }: { batches: readonly OutreachBatchSummary[] }) => {
  const { i18n, t } = useTranslation('commsOutreach')
  if (batches.length === 0) return null
  return (
    <div className="grid gap-2">
      <p className="text-sm text-[color:var(--tx2)]">{t('doorways.recentBatches')}</p>
      <ul className="grid gap-2">
        {batches.slice(0, RECORD_BATCHES_SHOWN).map((batch) => (
          <li className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" key={batch.id}>
            <Link className="min-w-0 truncate text-[color:var(--lnk)] hover:underline" to={outreachBatchPath(batch.id)}>
              {batch.name}
            </Link>
            <span className="text-xs text-[color:var(--tx3)]">{t(`channels.${batch.channel}`)}</span>
            <BatchStatusPill status={batch.status} />
            {batch.sentAt ? <span className="text-xs text-[color:var(--tx3)]">{formatDay(batch.sentAt, i18n.language)}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  )
}
