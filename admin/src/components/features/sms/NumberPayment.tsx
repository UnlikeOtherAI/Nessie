import { useTranslation } from 'react-i18next'
import { Section } from '../../shared/PageBody'
import { useSmsNumberPayment } from '../../../facades/sms/payment'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import { SmsError, SmsQuery } from './SmsPage'
import { WizardActions } from './WizardActions'

export const NumberPayment = ({ operationId, active = true, onDone }: {
  operationId: string; active?: boolean; onDone?: (numberId: string) => void
}) => {
  const { t } = useTranslation('sms')
  const { query, refresh, openPayment, complete } = useSmsNumberPayment(operationId, active)
  const result = query.data
  const busy = openPayment.isPending || complete.isPending
  const acquired = result?.state === 'succeeded'
  const canPay = result?.paymentState === 'payment_required' && Boolean(result.checkoutUrl)
  const canContinue = result?.state === 'awaiting_payment' && result.paymentState === 'paid'
  const error = billingActionErrorMessage(openPayment.error ?? complete.error)
  return <Section title={t('payment.title')}>
    <SmsQuery query={query}>{() => <>
      <p role="status">{t(acquired ? 'payment.acquired'
        : `payment.states.${result?.paymentState ?? 'unavailable'}`)}</p>
      <p className="text-sm text-[color:var(--tx2)]">{t('prepaidMessages')}</p>
      <SmsError error={error ?? undefined} />
      <WizardActions busy={busy} active={active}>
        <button type="button" className="admin-button admin-button-secondary"
          disabled={busy || query.isFetching} onClick={refresh}>{t('checkStatus')}</button>
        {canPay && <button type="button" className="admin-button admin-button-primary" disabled={busy}
          onClick={() => openPayment.mutate()}>{t('payment.pay')}</button>}
        {canContinue && <button type="button" className="admin-button admin-button-primary" disabled={busy}
          onClick={() => complete.mutate(undefined, { onSuccess: (value) => {
            if (value.state === 'succeeded' && value.id) onDone?.(value.id)
          } })}>{t('payment.continue')}</button>}
        {acquired && result.id && onDone && <button type="button" className="admin-button admin-button-primary"
          onClick={() => onDone(result.id!)}>{t('done')}</button>}
      </WizardActions>
    </>}</SmsQuery>
  </Section>
}
