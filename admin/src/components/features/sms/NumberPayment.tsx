import { useTranslation } from 'react-i18next'
import { Section } from '../../shared/PageBody'
import { useSmsNumberPayment } from '../../../facades/sms/payment'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import { SmsError, SmsQuery } from './SmsPage'
import { WizardActions } from './WizardActions'
import { smsPriceAmount } from '../../../facades/sms/display'

export const NumberPayment = ({ operationId, active = true, onDone }: {
  operationId: string; active?: boolean; onDone?: (numberId: string) => void
}) => {
  const { t, i18n } = useTranslation('sms')
  const { query, refresh, openPayment, complete } = useSmsNumberPayment(operationId, active)
  const result = query.data
  const busy = openPayment.isPending || complete.isPending
  const acquired = result?.state === 'succeeded'
  const canPay = result?.paymentState === 'payment_required' && Boolean(result.checkoutUrl)
  const needsPaymentStart = result?.state === 'payment_not_started'
    || (result?.state === 'awaiting_payment' && result.paymentState === 'payment_required' && !result.checkoutUrl)
  const canContinue = result?.state === 'awaiting_payment' && result.paymentState === 'paid'
  const needsNumberRecovery = Boolean(result?.id && !acquired && result.state !== 'awaiting_payment'
    && result.state !== 'payment_not_started')
  const error = billingActionErrorMessage(openPayment.error ?? complete.error)
  const title = acquired ? 'payment.completeTitle' : canContinue ? 'payment.paidTitle'
    : result?.paymentState === 'payment_pending' ? 'payment.pendingTitle' : 'payment.title'
  return <Section title={t(needsNumberRecovery ? 'continueSetup' : title)}>
    <SmsQuery query={query}>{() => <>
      {result?.phoneNumber && <p className="font-medium">{result.phoneNumber}</p>}
      {result?.paymentQuote && <p className="font-medium">{t('monthlyFinalPrice', {
        currency: result.paymentQuote.currency,
        price: smsPriceAmount(result.paymentQuote.amount, i18n.resolvedLanguage),
      })}</p>}
      <p role="status">{t(acquired ? 'payment.acquired' : needsPaymentStart ? 'operationReady'
        : needsNumberRecovery ? result?.state === 'acquisition_billing_pending'
          ? 'payment.states.refund_required' : 'operationPending'
        : `payment.states.${result?.paymentState ?? 'unavailable'}`)}</p>
      <p className="text-sm text-[color:var(--tx2)]">{t('payment.teamAfterPurchase')}</p>
      <SmsError error={error ?? undefined} />
      <WizardActions busy={busy} active={active}>
        {!canContinue && !acquired && <button type="button" className="admin-button admin-button-secondary"
          disabled={busy || query.isFetching} onClick={refresh}>
          {t(canPay ? 'payment.alreadyPaid' : 'checkStatus')}</button>}
        {canPay && <button type="button" className="admin-button admin-button-primary" disabled={busy}
          onClick={() => openPayment.mutate()}>{t('payment.pay')}</button>}
        {(canContinue || needsPaymentStart) && <button type="button" className="admin-button admin-button-primary" disabled={busy}
          onClick={() => complete.mutate(undefined, { onSuccess: (value) => {
            if (value.id && value.state !== 'awaiting_payment' && value.state !== 'payment_not_started') onDone?.(value.id)
          } })}>{t(needsPaymentStart ? 'payment.next' : 'payment.continue')}</button>}
        {needsNumberRecovery && result?.id && onDone && <button type="button"
          className="admin-button admin-button-primary" onClick={() => onDone(result.id!)}>{t('numberDetails')}</button>}
        {acquired && result.id && onDone && <button type="button" className="admin-button admin-button-primary"
          onClick={() => onDone(result.id!)}>{t('done')}</button>}
      </WizardActions>
    </>}</SmsQuery>
  </Section>
}
