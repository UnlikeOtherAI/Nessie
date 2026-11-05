import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { OutreachBatch } from '@nessie/schemas'

import { useResumeOutreachBatch } from '../../../../facades/comms/outreach'
import { Notice } from '../../../primitives/Notice'
import { FormError } from '../../../shared/FormActions'
import { PageBody, Section } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { DeliveryProgress, deliveryShare } from '../delivery/DeliveryProgress'
import { formatCount, formatHour, formatMoment } from '../newsletter/newsletter-format'
import { BatchStatusPill } from './BatchesTable'
import { CancelBatchDialog } from './CancelBatchDialog'
import { useOutreachRefusal } from './outreach-errors'
import { isCancellable } from './outreach-model'
import { OutreachRecipientsTab } from './OutreachRecipientsTab'

/** Where the money for texts is topped up. */
const BILLING_PATH = '/admin/billing'

/** Why a paused batch waits, what happens next, and the one thing a person can do about it. */
const PauseNotice = ({ batch }: { batch: OutreachBatch }) => {
  const { i18n, t } = useTranslation('commsOutreach')
  const refusal = useOutreachRefusal()
  const resume = useResumeOutreachBatch()
  const [error, setError] = useState('')
  const pause = batch.paused
  if (!pause) return null
  const waitsForPerson = pause.reason === 'credits' || pause.reason === 'authorization'
  return (
    <Notice role="status" tone="warning">
      <p>
        {t(`delivery.paused.${pause.reason}`, { when: pause.until ? formatHour(pause.until, i18n.language) : '' })}
        {pause.reason === 'credits' ? (
          <>{' '}<Link className="underline" to={BILLING_PATH}>{t('delivery.topUp')}</Link></>
        ) : pause.reason === 'senderUnavailable' && batch.endpoint ? (
          <>{' '}<Link className="underline" to={`/comms/accounts/${encodeURIComponent(batch.endpoint.id)}`}>
            {t('delivery.openChannel')}</Link></>
        ) : null}
      </p>
      {waitsForPerson ? (
        <div className="mt-3 grid gap-2">
          <div>
            <button className="admin-button admin-button-primary admin-button-compact" disabled={resume.isPending}
              onClick={() => {
                setError('')
                resume.mutateAsync(batch.id).catch((failure: unknown) => setError(refusal(failure, t('delivery.resumeFailed'))))
              }} type="button">
              {t('delivery.resume')}
            </button>
          </div>
          <FormError>{error}</FormError>
        </div>
      ) : null}
    </Notice>
  )
}

/**
 * A batch that has gone, or is going: how far it has got and, when it has
 * stopped for now, why; then every person it went to. One that ended without
 * going — cancelled before Send, or an agent's proposal nobody approved — says
 * so and lists nobody. The numbers people care about (replies, failures) are
 * the batch's own counts, so they do not move with the page of rows on screen.
 */
export const BatchDelivery = ({ batch, onBack, onOpen }: {
  batch: OutreachBatch
  onBack: () => void
  onOpen: (path: string) => void
}) => {
  const { i18n, t } = useTranslation('commsOutreach')
  const locale = i18n.language
  const [cancelling, setCancelling] = useState(false)
  const { counts } = batch
  const going = batch.status === 'sending' || batch.status === 'paused'
  const ended = batch.status === 'cancelled' || batch.status === 'rejected'
  const label = t('status.sentSoFar', { sent: formatCount(counts.sent, locale), total: formatCount(counts.recipients, locale) })
  const actions: PageHeaderAction[] = isCancellable(batch) ? [
    { id: 'more', items: [{ id: 'cancel', label: t(going ? 'cancel.stop' : 'actions.cancelBatch'),
      onSelect: () => setCancelling(true) }], kind: 'menu', label: t('actions.more'), priority: 10 },
  ] : []
  const tally = [
    t('delivery.tally.sent', { count: counts.sent }),
    counts.replied > 0 ? t('delivery.tally.replied', { count: counts.replied }) : null,
    counts.failed > 0 ? t('delivery.tally.failed', { count: counts.failed }) : null,
    counts.unknown > 0 ? t('delivery.tally.unknown', { count: counts.unknown }) : null,
    counts.skipped > 0 ? t('delivery.tally.skipped', { count: counts.skipped }) : null,
  ].filter((line): line is string => line !== null)
  return (
    <>
      <ScreenHeader actions={actions} onBack={onBack} title={batch.name} />
      <PageBody className="gap-5">
        <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx2)]">
          <BatchStatusPill status={batch.status} />
          {batch.sentAt ? <span>{t(batch.status === 'sent' ? 'status.sentOn' : 'status.startedOn', {
            when: formatMoment(batch.sentAt, locale) })}</span> : null}
        </div>
        {going ? (
          <DeliveryProgress label={label} share={deliveryShare(counts)}>
            <PauseNotice batch={batch} />
            {batch.cancelRequested ? <p className="text-sm text-[color:var(--tx2)]">{t('delivery.stopping')}</p>
              : batch.status === 'sending' ? <p className="text-sm text-[color:var(--tx2)]">{t('delivery.goingOut')}</p> : null}
          </DeliveryProgress>
        ) : ended ? (
          <p className="text-sm text-[color:var(--tx2)]">{t(`delivery.ended.${batch.status}`)}</p>
        ) : null}
        {!ended || counts.recipients > 0 ? (
          <>
            <p className="text-sm text-[color:var(--tx)]">{tally.join(' · ')}</p>
            {counts.unknown > 0 ? <p className="text-sm text-[color:var(--tx2)]">{t('delivery.unknownExplained')}</p> : null}
            <Section title={t('recipients.title')}>
              <OutreachRecipientsTab batchId={batch.id} counts={counts} onOpen={onOpen} />
            </Section>
          </>
        ) : null}
      </PageBody>
      <CancelBatchDialog batch={cancelling ? batch : null} onClose={() => setCancelling(false)} />
    </>
  )
}
