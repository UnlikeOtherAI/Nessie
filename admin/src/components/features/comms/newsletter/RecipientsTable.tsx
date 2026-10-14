import { useTranslation } from 'react-i18next'
import { NEWSLETTER_SEND_FAILURES, type NewsletterRecipient, type NewsletterRecipientOutcome } from '@nessie/schemas'

import { Pill, type PillTone } from '../../../primitives/Pill'
import { DataTable } from '../../../shared/DataTable'
import { formatMoment } from './newsletter-format'

export const OUTCOME_TONE: Record<NewsletterRecipientOutcome, PillTone> = {
  bounced: 'danger', clicked: 'success', failed: 'danger', opened: 'info', unopened: 'muted', unsubscribed: 'warning',
  waiting: 'outline',
}

/**
 * The people a campaign went to, one row each: who the email was addressed
 * to, what became of it, how often, and when they last did something.
 * Someone who left says from where and, when they said so, why; an email the
 * mail server refused says why in the server's own words. A row opens the
 * person's record in the CRM, where the rest of their history is.
 */
const FAILURE_WORDS = new Map<string, string>(
  Object.entries(NEWSLETTER_SEND_FAILURES).map(([key, code]) => [code, key]),
)

export const RecipientsTable = ({ loading = false, onOpen, rows }: {
  loading?: boolean
  onOpen: (row: NewsletterRecipient) => void
  rows: NewsletterRecipient[]
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const locale = i18n.language
  // The line under the outcome: where and why somebody left, what kind of bounce, or the server's refusal.
  const detail = (row: NewsletterRecipient): string => {
    if (row.outcome === 'unsubscribed' && row.unsubscribe) {
      const scope = t(`recipients.scope.${row.unsubscribe.scope}`)
      return row.unsubscribe.reason ? `${scope} · ${t(`reasons.${row.unsubscribe.reason}`)}` : scope
    }
    if (row.outcome === 'bounced' && row.bounce) return t(`recipients.bounce.${row.bounce}`)
    if (row.outcome === 'failed') {
      // Nessie's own reasons are worded here; anything else is the mail server's reply, shown as it said it.
      const own = row.failure ? FAILURE_WORDS.get(row.failure) : undefined
      return own ? t(`recipients.failures.${own}`) : row.failure ?? ''
    }
    return ''
  }
  const outcome = (row: NewsletterRecipient) => (
    <Pill height="control" radius="chip" tone={OUTCOME_TONE[row.outcome]}>{t(`outcomes.${row.outcome}`)}</Pill>
  )
  return (
    <DataTable
      columns={[
        {
          header: t('recipients.person'),
          key: 'person',
          render: (row) => (
            <div className="min-w-0">
              <div className="truncate font-medium">{row.name || row.email}</div>
              {row.name ? <div className="truncate text-xs text-[color:var(--tx2)]">{row.email}</div> : null}
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[color:var(--tx3)] @3xl:hidden">
                {outcome(row)}
                {detail(row) ? <span>{detail(row)}</span> : null}
              </div>
            </div>
          ),
        },
        {
          header: t('recipients.did'),
          hideWhenNarrow: true,
          key: 'did',
          render: (row) => (
            <div className="flex flex-col items-start gap-1">
              {outcome(row)}
              {detail(row) ? <span className="text-xs text-[color:var(--tx3)]">{detail(row)}</span> : null}
            </div>
          ),
        },
        { align: 'right', header: t('recipients.opens'), hideWhenNarrow: true, key: 'opens', render: (row) => row.opens || '—' },
        { align: 'right', header: t('recipients.clicks'), hideWhenNarrow: true, key: 'clicks', render: (row) => row.clicks || '—' },
        {
          header: t('recipients.lastActivity'),
          hideWhenNarrow: true,
          key: 'last',
          render: (row) => (row.lastActivityAt ? formatMoment(row.lastActivityAt, locale) : '—'),
        },
      ]}
      expandable={false}
      label={t('recipients.label')}
      loading={loading}
      onRowClick={onOpen}
      rowActionLabel={(row) => t('recipients.openContact', { name: row.name || row.email })}
      rowKey={(row) => row.id}
      rows={rows}
    />
  )
}
