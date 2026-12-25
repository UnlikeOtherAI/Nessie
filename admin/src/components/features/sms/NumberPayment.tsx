import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { smsPaymentPreparing, useSmsNumberPayment } from '../../../facades/sms/payment'
import { Icon } from '../../primitives/icons'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import { smsMoney } from '../../../facades/sms/display'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { SmsError, SmsQuery } from './SmsPage'

/**
 * One number's payment, as one row: the number and its monthly price, a line only when something is happening,
 * and the one press it needs — Pay, or Don't add this number. Its status refreshes by itself; once billing
 * confirms the payment the number is added without another press, and the row reads "Added" (or "Not added").
 * While nothing can have been paid, not adding the number needs no confirmation; once a payment is being
 * processed it does, since that payment has to be refunded.
 */
export type PaymentProps = {
  operationId: string; active: boolean
  /** The purchase began in this session: a payment page not readable yet is being prepared, not interrupted. */
  begun: boolean
  /** It has settled: added (its number) or ended without one (null). */
  onSettled: (operationId: string, numberId: string | null) => void
  /** A lone number's page: opened once it is added by itself, and where an unfinished setup continues. */
  onOpen?: (numberId: string) => void
}

export const useNumberPayment = ({ operationId, active, begun, onSettled, onOpen }: PaymentProps) => {
  const { t, i18n } = useTranslation('sms')
  const { query, openPayment, complete, cancel } = useSmsNumberPayment(operationId, active, { preparing: begun })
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
  const unpaid = result?.state === 'payment_not_started'
    || (result?.state === 'awaiting_payment' && result.paymentState === 'payment_required')
  const canStop = (result?.state === 'awaiting_payment' || result?.state === 'payment_not_started')
    || (cancelling && cancel.isError)
  const error = billingActionErrorMessage(openPayment.error ?? complete.error ?? cancel.error)
  // Once billing confirms the payment, the number is added without another press; a failure leaves the retry.
  // The request's own promise carries the result, so a remount while it runs cannot lose it.
  const finishing = useRef<string | null>(null)
  const finish = useRef(complete.mutateAsync)
  finish.current = complete.mutateAsync
  const open = useRef(onOpen)
  open.current = onOpen
  useEffect(() => {
    if (!active || !canContinue || finishing.current === operationId) return
    finishing.current = operationId
    void Promise.resolve().then(() => finish.current()).then((value) => {
      if (value.id && value.state !== 'awaiting_payment' && value.state !== 'payment_not_started') open.current?.(value.id)
    }).catch(() => undefined)
  }, [active, canContinue, operationId])
  const settle = useRef(onSettled)
  settle.current = onSettled
  useEffect(() => {
    if (acquired || cancelled) settle.current(operationId, acquired ? result?.id ?? null : null)
  }, [acquired, cancelled, operationId, result?.id])
  const stop = () => cancel.mutate(undefined, { onSuccess: () => setConfirmCancel(false) })
  // A line only when it carries news: nothing while the row waits for its Pay press.
  const status = preparing ? 'payment.preparing' : cancelled ? null : cancelling
    ? result?.paymentState === 'refund_required' ? 'payment.states.refund_required' : 'payment.states.ending'
    : acquired || canPay ? null : needsPaymentStart ? 'operationReady'
    : needsNumberRecovery ? result?.state === 'acquisition_billing_pending'
      ? 'payment.states.refund_required' : 'operationPending'
    : `payment.states.${result?.paymentState ?? 'unavailable'}`
  const resume = () => complete.mutate(undefined, { onSuccess: (value) => {
    if (value.id && value.state !== 'awaiting_payment' && value.state !== 'payment_not_started') onOpen?.(value.id)
  } })
  const requestCancel = () => { cancel.reset(); if (unpaid) stop(); else setConfirmCancel(true) }
  return {
    t, i18n, query, openPayment, cancel, result, busy, acquired, cancelled, canPay, preparing, needsPaymentStart,
    canContinue, needsNumberRecovery, canStop, error, status, stop, confirmCancel, setConfirmCancel, resume,
    requestCancel,
  }
}

export const NumberPayment = (props: PaymentProps) => {
  const { operationId, onOpen } = props
  const {
    t, i18n, query, openPayment, cancel, result, busy, acquired, cancelled, canPay, preparing, needsPaymentStart,
    canContinue, needsNumberRecovery, canStop, error, status, stop, confirmCancel, setConfirmCancel, resume,
    requestCancel,
  } = useNumberPayment(props)
  return <li className="grid gap-2 px-3 py-3" data-sms-payment={operationId}>
    <SmsQuery query={query}>{() => <>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p className="min-w-0 break-words font-medium">
          {result?.phoneNumber}{result?.paymentQuote && <span className="font-normal text-[color:var(--tx2)]">
            {' · '}{t('payment.monthly', { price: smsMoney(result.paymentQuote.amount, result.paymentQuote.currency,
              i18n.resolvedLanguage) })}</span>}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {acquired && <span className="inline-flex items-center gap-1.5 text-sm font-medium
            text-[color:var(--success-text)]"><Icon name="check" size="sm" />{t('payment.added')}</span>}
          {cancelled && <span className="text-sm text-[color:var(--tx2)]">{t('payment.notAdded')}</span>}
          {canStop && <button type="button" className="admin-button admin-button-secondary" disabled={busy}
            onClick={requestCancel}>
            {t('payment.cancel')}</button>}
          {canPay && <button type="button" className="admin-button admin-button-primary" disabled={busy}
            onClick={() => openPayment.mutate()}>{t('payment.pay')}</button>}
          {(canContinue || needsPaymentStart) && <button type="button" className="admin-button admin-button-primary"
            disabled={busy} onClick={resume}>{t(needsPaymentStart ? 'payment.next' : 'payment.continue')}</button>}
          {needsNumberRecovery && result?.id && onOpen && <button type="button"
            className="admin-button admin-button-primary" onClick={() => onOpen(result.id!)}>{t('numberDetails')}</button>}
        </div>
      </div>
      {status && <p role="status" className="flex items-center gap-2 text-sm text-[color:var(--tx2)]">
        {preparing && <Icon name="loader" size="sm" className="motion-safe:animate-spin" />}{t(status)}</p>}
      <SmsError error={error ?? undefined} />
    </>}</SmsQuery>
    <ConfirmDialog blocking open={confirmCancel} title={t('payment.cancelTitle')}
      body={<><p>{t('payment.cancelConfirm')}</p><SmsError error={billingActionErrorMessage(cancel.error) ?? undefined} /></>}
      confirmLabel={t('payment.cancel')} cancelLabel={t('back')} pending={cancel.isPending}
      onCancel={() => setConfirmCancel(false)} onConfirm={stop} />
  </li>
}
