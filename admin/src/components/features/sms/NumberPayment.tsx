import { useTranslation } from 'react-i18next'
import { Section } from '../../shared/PageBody'
import { smsPaymentPreparing, useSmsNumberPayment } from '../../../facades/sms/payment'
import { Icon } from '../../primitives/icons'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import { SmsError, SmsQuery } from './SmsPage'
import { WizardActions } from './WizardActions'
import { smsPriceAmount } from '../../../facades/sms/display'
import { useEffect, useRef, useState } from 'react'
import { ConfirmDialog } from '../../shared/ConfirmDialog'

/**
 * One number's payment. `onSettled` makes it one row among several: its actions stay inside it, it offers no
 * Done or Choose number of its own, and it says when it has settled, acquired or ended.
 */
export const NumberPayment = ({ operationId, active = true, onDone, onCancelled, onSettled, begun = false }: {
  operationId: string; active?: boolean; onDone?: (numberId: string) => void; onCancelled?: () => void
  onSettled?: (operationId: string, numberId: string | null) => void
  /** The purchase began in this session: a payment page not readable yet is being prepared, not interrupted. */
  begun?: boolean
}) => {
  const { t, i18n } = useTranslation('sms')
  const { query, refresh, openPayment, complete, cancel } = useSmsNumberPayment(operationId, active,
    { preparing: begun })
  const [confirmCancel, setConfirmCancel] = useState(false)
  const result = query.data
  const busy = openPayment.isPending || complete.isPending || cancel.isPending
  const acquired = result?.state === 'succeeded'
  const cancelled = result?.state === 'cancelled'
    || (result?.state === 'failed' && result.paymentState === 'ended')
  const cancelling = result?.state === 'payment_cancellation_pending'
  const canPay = result?.state === 'awaiting_payment' && result.paymentState === 'payment_required' && Boolean(result.checkoutUrl)
  // Just begun, billing's payment page appears by itself in a moment; only a resumed attempt is an interruption.
  const preparing = begun && smsPaymentPreparing(result)
  const needsPaymentStart = !preparing && smsPaymentPreparing(result)
  const canContinue = result?.state === 'awaiting_payment' && result.paymentState === 'paid'
  const needsNumberRecovery = Boolean(result?.id && !acquired && !cancelled && !cancelling && result.state !== 'awaiting_payment'
    && result.state !== 'payment_not_started')
  const error = billingActionErrorMessage(openPayment.error ?? complete.error ?? cancel.error)
  // Once billing confirms the payment, the number is added without another press; a failure leaves the retry.
  // The request's own promise carries the result, so a remount while it runs cannot lose it.
  const finishing = useRef<string | null>(null)
  const finish = useRef(complete.mutateAsync)
  finish.current = complete.mutateAsync
  const done = useRef(onDone)
  done.current = onDone
  useEffect(() => {
    if (!active || !canContinue || finishing.current === operationId) return
    finishing.current = operationId
    void Promise.resolve().then(() => finish.current()).then((value) => {
      if (value.id && value.state !== 'awaiting_payment' && value.state !== 'payment_not_started') done.current?.(value.id)
    }).catch(() => undefined)
  }, [active, canContinue, operationId])
  const settled = useRef(onSettled)
  settled.current = onSettled
  useEffect(() => {
    if (acquired || cancelled) settled.current?.(operationId, acquired ? result?.id ?? null : null)
  }, [acquired, cancelled, operationId, result?.id])
  const stacked = Boolean(onSettled)
  const title = cancelling ? 'payment.cancellingTitle' : cancelled ? 'payment.cancelledTitle'
    : acquired ? 'payment.completeTitle' : canContinue ? 'payment.paidTitle'
    : result?.paymentState === 'payment_pending' ? 'payment.pendingTitle' : 'payment.title'
  return <Section title={t(needsNumberRecovery ? 'continueSetup' : title)}>
    <SmsQuery query={query}>{() => <>
      {result?.phoneNumber && <p className="font-medium">{result.phoneNumber}</p>}
      {result?.paymentQuote && <p className="font-medium">{t('monthlyFinalPrice', {
        currency: result.paymentQuote.currency,
        price: smsPriceAmount(result.paymentQuote.amount, i18n.resolvedLanguage),
      })}</p>}
      {preparing ? <p role="status" className="flex items-center gap-2"><Icon name="loader" size="sm"
        className="motion-safe:animate-spin" />{t('payment.preparing')}</p>
        : <p role="status">{t(cancelled ? 'payment.states.ended' : cancelling
        ? result?.paymentState === 'refund_required' ? 'payment.states.refund_required' : 'payment.states.ending'
        : acquired ? 'payment.acquired' : needsPaymentStart ? 'operationReady'
        : needsNumberRecovery ? result?.state === 'acquisition_billing_pending'
          ? 'payment.states.refund_required' : 'operationPending'
        : `payment.states.${result?.paymentState ?? 'unavailable'}`)}</p>}
      {!cancelled && !cancelling && <p className="text-sm text-[color:var(--tx2)]">{t('payment.teamAfterPurchase')}</p>}
      {(result?.state === 'awaiting_payment' || needsPaymentStart)
        && <p className="text-sm text-[color:var(--tx2)]">{t('payment.cancelExplanation')}</p>}
      <SmsError error={error ?? undefined} />
      <WizardActions busy={busy} active={active}>
        {!canContinue && !canPay && !acquired && !cancelled && !cancelling && !preparing && <button type="button"
          className="admin-button admin-button-secondary" disabled={busy || query.isFetching} onClick={refresh}>
          {t('checkStatus')}</button>}
        {cancelling && <button type="button" className="admin-button admin-button-secondary" disabled={busy}
          onClick={() => cancel.mutate()}>{t('checkStatus')}</button>}
        {(result?.state === 'awaiting_payment' || result?.state === 'payment_not_started')
          && <button type="button" className="admin-button admin-button-secondary" disabled={busy}
            onClick={() => { cancel.reset(); setConfirmCancel(true) }}>{t('payment.cancel')}</button>}
        {canPay && <button type="button" className="admin-button admin-button-primary" disabled={busy}
          onClick={() => openPayment.mutate()}>{t('payment.pay')}</button>}
        {(canContinue || needsPaymentStart) && <button type="button" className="admin-button admin-button-primary" disabled={busy}
          onClick={() => complete.mutate(undefined, { onSuccess: (value) => {
            if (value.id && value.state !== 'awaiting_payment' && value.state !== 'payment_not_started') onDone?.(value.id)
          } })}>{t(needsPaymentStart ? 'payment.next' : 'payment.continue')}</button>}
        {needsNumberRecovery && result?.id && onDone && <button type="button"
          className="admin-button admin-button-primary" onClick={() => onDone(result.id!)}>{t('numberDetails')}</button>}
        {!stacked && acquired && result.id && onDone && <button type="button" className="admin-button admin-button-primary"
          onClick={() => onDone(result.id!)}>{t('done')}</button>}
        {!stacked && cancelled && onCancelled && <button type="button" className="admin-button admin-button-primary"
          onClick={onCancelled}>{t('chooseNumber')}</button>}
      </WizardActions>
    </>}</SmsQuery>
    <ConfirmDialog blocking open={confirmCancel} title={t('payment.cancel')}
      body={<><p>{t('payment.cancelConfirm')}</p><SmsError error={billingActionErrorMessage(cancel.error) ?? undefined} /></>}
      confirmLabel={t('payment.cancel')} cancelLabel={t('back')} pending={cancel.isPending}
      onCancel={() => setConfirmCancel(false)} onConfirm={() => cancel.mutate(undefined,
        { onSuccess: () => setConfirmCancel(false) })} />
  </Section>
}
