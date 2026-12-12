import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { NewsletterRecordStanding } from '@nessie/schemas'

import {
  useNewsletterRecordStanding,
  useRemoveNewsletterSuppression,
} from '../../../../facades/comms-newsletter/hooks'
import { useOutreachBatches } from '../../../../facades/comms/outreach'
import { outreachBatchPath } from '../../../../facades/comms/outreach-paths'
import { Button } from '../../../primitives/Button'
import { Pill } from '../../../primitives/Pill'
import { Section } from '../../../shared/PageBody'
import { BatchStatusPill } from '../outreach/BatchesTable'
import { PublicFormConfirmDialog } from '../public-forms/PublicFormDialogs'
import { useNewsletterRefusal } from './newsletter-errors'
import { formatDay } from './newsletter-format'
import { newsletterCampaignPath } from './newsletter-model'
import { OUTCOME_TONE } from './RecipientsTable'
import { ConsentBlock } from './signup/ConsentBlock'

type Skip = NewsletterRecordStanding['skipped'][number]

/** Which of the three ways an address came to be skipped: its words and its way back differ. */
const skipKind = (skip: Skip): 'all' | 'bounced' | 'list' =>
  (skip.kind === 'bounced' ? 'bounced' : skip.list ? 'list' : 'all')

/**
 * *Marketing & messages* on one person's record: whether an address of
 * theirs is skipped and why — they unsubscribed from a list, or from every
 * newsletter, or their mail bounced — each with the one action that undoes
 * it, what they did with the last campaigns they got, and the outreach
 * batches that reached them. It is drawn only when there is something to say;
 * a person nothing ever reached, whose consent the CRM cannot state, has no
 * section at all. Whether they may be sent marketing at all comes first
 * (`ConsentBlock`), because it decides newsletters and marketing batches alike.
 */
export const NewsletterRecordBlock = ({ recordId }: { recordId: string }) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const { t: tOutreach } = useTranslation('commsOutreach')
  const locale = i18n.language
  const refusal = useNewsletterRefusal()
  const standing = useNewsletterRecordStanding(recordId)
  const remove = useRemoveNewsletterSuppression()
  const outreach = useOutreachBatches({ recordId })
  const batches = outreach.data?.pages[0]?.rows ?? []
  const [undoing, setUndoing] = useState<Skip | null>(null)

  if (standing.isError) {
    return (
      <Section title={t('record.title')}>
        <p className="text-sm text-[color:var(--danger-text)]">
          {t('record.loadFailed')}{' '}
          <button className="underline" onClick={() => void standing.refetch()} type="button">{t('actions.retry')}</button>
        </p>
      </Section>
    )
  }
  const data = standing.data
  if (!data || (data.consent === null && data.skipped.length === 0 && data.recent.length === 0
    && batches.length === 0)) return null

  const reasonOf = (skip: Skip) => (skip.reason ? ` ${t('record.reason', { reason: t(`reasons.${skip.reason}`) })}` : '')
  return (
    <Section title={t('record.title')}>
      <ConsentBlock consent={data.consent} recordId={recordId} />
      {data.skipped.length > 0 ? (
        <ul className="grid gap-2">
          {data.skipped.map((skip) => (
            <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm" key={skip.id}>
              <span className="min-w-0 text-[color:var(--tx)]">
                {t(`record.skipped.${skipKind(skip)}`, {
                  email: skip.email, list: skip.list?.name ?? '', when: formatDay(skip.at, locale),
                })}
                {reasonOf(skip)}
              </span>
              <Button compact onClick={() => setUndoing(skip)}>
                {t(skip.kind === 'bounced' ? 'record.undo.bounced' : 'record.undo.unsubscribed')}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {data.recent.length > 0 ? (
        <div className="grid gap-2">
          <p className="text-sm text-[color:var(--tx2)]">{t('record.recent')}</p>
          <ul className="grid gap-2">
            {data.recent.map((row) => (
              <li className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" key={row.campaignId}>
                <Link className="min-w-0 truncate text-[color:var(--lnk)] hover:underline" to={newsletterCampaignPath(row.campaignId)}>
                  {row.name}
                </Link>
                <Pill radius="chip" size="sm" tone={OUTCOME_TONE[row.outcome]} uppercase={false}>
                  {t(`outcomes.${row.outcome}`)}
                </Pill>
                {row.sentAt ? <span className="text-xs text-[color:var(--tx3)]">{formatDay(row.sentAt, locale)}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {batches.length > 0 ? (
        <div className="grid gap-2">
          <p className="text-sm text-[color:var(--tx2)]">{tOutreach('doorways.recentBatches')}</p>
          <ul className="grid gap-2">
            {batches.slice(0, 5).map((batch) => (
              <li className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" key={batch.id}>
                <Link className="min-w-0 truncate text-[color:var(--lnk)] hover:underline" to={outreachBatchPath(batch.id)}>
                  {batch.name}
                </Link>
                <span className="text-xs text-[color:var(--tx3)]">{tOutreach(`channels.${batch.channel}`)}</span>
                <BatchStatusPill status={batch.status} />
                {batch.sentAt ? <span className="text-xs text-[color:var(--tx3)]">{formatDay(batch.sentAt, locale)}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <PublicFormConfirmDialog
        body={t(undoing?.kind === 'bounced' ? 'record.confirm.bouncedBody' : 'record.confirm.unsubscribedBody')}
        cancelLabel={t('actions.cancel')}
        confirmLabel={t(undoing?.kind === 'bounced' ? 'record.undo.bounced' : 'record.undo.unsubscribed')}
        destructive={false}
        errorFallback={t('record.undoFailed')}
        formatError={refusal}
        mutation={remove}
        onClose={() => setUndoing(null)}
        onSuccess={() => setUndoing(null)}
        open={undoing !== null}
        title={t(undoing?.kind === 'bounced' ? 'record.confirm.bouncedTitle' : 'record.confirm.unsubscribedTitle',
          { email: undoing?.email ?? '' })}
        variables={undoing?.id ?? null}
      />
    </Section>
  )
}
