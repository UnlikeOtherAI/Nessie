import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { BillingRecoveryNotice } from '../billing/BillingRecoveryNotice'
import type { ReplyDraft } from './reply-draft-state'

export type ComposerError = { message: string; endpointId: string | null; billingRecovery?: boolean }

/**
 * The lines under the reply card (docs/plans/2026-09-28-comms/inbox.md §5):
 * what became of a sent reply with the one way forward — retry a failed send,
 * check an uncertain one — then a refusal with its remedy, or the short
 * confirmation that clears on the next keystroke.
 */
export const CommsReplyStatus = ({
  checking, error, notice, onCheck, onRetry, savedCreditRefusal, submitted,
}: {
  checking: boolean
  error: ComposerError | null
  notice: string
  onCheck: () => void
  onRetry: () => void
  /** A failed send already shows the credit refusal in the timeline. */
  savedCreditRefusal: boolean
  submitted: ReplyDraft['submitted']
}) => {
  const { t } = useTranslation('comms')
  return <>
    {submitted ? (
      <div className="comms-compose-status">
        <span className="text-[color:var(--tx3)]">{t(`reader.delivery.${submitted.deliveryState ?? 'pending'}`)}</span>
        {submitted.deliveryState === 'failed' ? (
          <button className="admin-button admin-button-secondary admin-button-compact" onClick={onRetry} type="button">
            {t('reader.retryFailed')}
          </button>
        ) : (
          <button className="admin-button admin-button-secondary admin-button-compact" disabled={checking}
            onClick={onCheck} type="button">
            {t('reader.checkDelivery')}
          </button>
        )}
      </div>
    ) : null}
    {error?.billingRecovery ? savedCreditRefusal ? null : <BillingRecoveryNotice sms /> : error ? (
      <p role="alert" className="comms-compose-status text-[color:var(--danger-text)]">
        {error.message}
        {error.endpointId ? (
          <>
            {' '}
            <Link className="underline" to={`/comms/accounts/${encodeURIComponent(error.endpointId)}`}>
              {t('reader.openChannel')}
            </Link>
          </>
        ) : null}
      </p>
    ) : null}
    {notice ? <p role="status" className="comms-compose-status text-[color:var(--tx3)]">{notice}</p> : null}
  </>
}
