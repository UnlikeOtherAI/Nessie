import { useTranslation } from 'react-i18next'

import { Pill, type PillTone } from '../../../primitives/Pill'
import { DataTable } from '../../../shared/DataTable'
import { formatMoment } from './newsletter-format'
import type { RecipientActivity, RecipientOutcome } from './newsletter-model'

const OUTCOME_TONE: Record<RecipientOutcome, PillTone> = {
  bounced: 'danger', clicked: 'success', opened: 'info', unopened: 'muted', unsubscribed: 'warning',
}

/**
 * The people a campaign went to, one row each: who they are, what they did,
 * how often, and when they last did it. Someone who left says from where
 * and, when they said so, why. A row opens the contact, where the rest of
 * their history is.
 */
export const RecipientsTable = ({ onOpenContact, rows }: {
  onOpenContact: (contactId: string) => void
  rows: RecipientActivity[]
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const locale = i18n.language
  const did = (row: RecipientActivity): string => {
    if (row.outcome !== 'unsubscribed' || !row.unsubscribe) return ''
    const scope = t(`recipients.scope.${row.unsubscribe.scope}`)
    return row.unsubscribe.reason ? `${scope} · ${t(`reasons.${row.unsubscribe.reason}`)}` : scope
  }
  return (
    <DataTable
      columns={[
        {
          header: t('recipients.person'),
          key: 'person',
          render: (row) => (
            <div className="min-w-0">
              <div className="truncate font-medium">{row.name}</div>
              <div className="truncate text-xs text-[color:var(--tx2)]">{row.email}</div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[color:var(--tx3)] @3xl:hidden">
                <Pill height="control" radius="chip" tone={OUTCOME_TONE[row.outcome]}>{t(`outcomes.${row.outcome}`)}</Pill>
                {did(row) ? <span>{did(row)}</span> : null}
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
              <Pill height="control" radius="chip" tone={OUTCOME_TONE[row.outcome]}>{t(`outcomes.${row.outcome}`)}</Pill>
              {did(row) ? <span className="text-xs text-[color:var(--tx3)]">{did(row)}</span> : null}
              {row.bounce ? <span className="text-xs text-[color:var(--tx3)]">{t(`recipients.bounce.${row.bounce}`)}</span> : null}
            </div>
          ),
        },
        { align: 'right', header: t('recipients.opens'), hideWhenNarrow: true, key: 'opens', render: (row) => row.opens || '—' },
        { align: 'right', header: t('recipients.clicks'), hideWhenNarrow: true, key: 'clicks', render: (row) => row.clicks || '—' },
        {
          header: t('recipients.lastActivity'),
          hideWhenNarrow: true,
          key: 'last',
          render: (row) => row.lastActivityAt ? formatMoment(row.lastActivityAt, locale) : '—',
        },
      ]}
      expandable={false}
      label={t('recipients.label')}
      onRowClick={(row) => onOpenContact(row.contactId)}
      rowActionLabel={(row) => t('recipients.openContact', { name: row.name })}
      rowKey={(row) => row.contactId}
      rows={rows}
    />
  )
}
