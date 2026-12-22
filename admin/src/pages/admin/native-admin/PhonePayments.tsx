import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import { smsMoney } from '../../../facades/sms/display'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useNumberPayment, type PaymentProps } from '../../../components/features/sms/NumberPayment'
import { useNumberPayments, type PaymentsProps } from '../../../components/features/sms/NumberPayments'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { useSmsErrors } from './NumberRouting'

export function PhonePayments({ context, ...frame }: AccountFrame & { context: PaymentsProps }) {
  const { operationIds, begun, onNumber } = context
  const { t, i18n, settle, quote, texts, single, done, added, finish } = useNumberPayments(context)
  const count = operationIds.length
  const items: AdminItem[] = [...frame.items, { id: 'payments', kind: 'row', label: t('payment.title', { count }),
    detail: quote ? t('payment.summary', { count, price: smsMoney(quote.amount, quote.currency, i18n.resolvedLanguage) })
      + (texts ? ' ' + t('payment.textFunding') : '') : undefined }]
  const tail: AdminItem[] = done && finish ? [{ id: 'finish', kind: 'button',
    label: t(added.length ? 'done' : 'chooseNumber'), primary: true, run: finish }] : []
  const rows = operationIds.map(operationId => ({
    operationId, active: true, begun: begun?.has(operationId) ?? false, onSettled: settle,
    onOpen: single ? onNumber : undefined,
  }))
  if (!count) return <AdminContent {...frame} items={items} />
  return <PaymentRow key={operationIds[0]} {...frame} rows={rows} items={items} tail={tail} />
}

function PaymentRow({ rows, tail, ...frame }: AccountFrame & { rows: PaymentProps[]; tail: AdminItem[] }) {
  const [row, ...rest] = rows
  const { operationId: id, onOpen } = row!
  const { t, i18n, query, openPayment, cancel, result, busy, acquired, cancelled, canPay, needsPaymentStart,
    canContinue, needsNumberRecovery, canStop, error, status, stop, confirmCancel, setConfirmCancel, resume,
    requestCancel } = useNumberPayment(row!)
  const { state } = useAdminList()
  const errors = useSmsErrors()
  const items = [...frame.items]
  let sheet = frame.sheet
  const pending = state(query, t('loadFailed'), id + '-')
  if (pending) items.push(...pending)
  else if (result) {
    const price = result.paymentQuote
    items.push({ id, kind: 'row', label: result.phoneNumber ?? t('numberDetails'),
      detail: price ? t('payment.monthly', { price: smsMoney(price.amount, price.currency, i18n.resolvedLanguage) }) : undefined,
      meta: acquired ? t('payment.added') : cancelled ? t('payment.notAdded') : status ? t(status) : undefined })
    items.push(...errors(id + '-error', error))
    if (canStop) items.push({ id: id + '-cancel', kind: 'button', disabled: busy,
      label: t('payment.cancel'), run: requestCancel })
    if (canPay) items.push({ id: id + '-pay', kind: 'button', disabled: busy, primary: true,
      label: t('payment.pay'), run: () => openPayment.mutate() })
    if (canContinue || needsPaymentStart) items.push({ id: id + '-continue', kind: 'button', disabled: busy,
      primary: true, label: t(needsPaymentStart ? 'payment.next' : 'payment.continue'), run: resume })
    if (needsNumberRecovery && result.id && onOpen) items.push({ id: id + '-open', kind: 'button',
      label: t('numberDetails'), run: () => onOpen(result.id!) })
    if (confirmCancel) {
      const close = () => { if (!cancel.isPending) setConfirmCancel(false) }
      sheet = { title: t('payment.cancelTitle'), close, items: [
        { id: 'warning', kind: 'notice', tone: 'warning', label: t('payment.cancelConfirm') },
        ...errors('error', billingActionErrorMessage(cancel.error)),
        { id: 'confirm', kind: 'button', label: t('payment.cancel'), danger: true, disabled: busy, run: stop },
        { id: 'back', kind: 'button', label: t('back'), disabled: busy, run: close },
      ] }
    }
  }
  if (rest.length) return <PaymentRow {...frame} key={rest[0]!.operationId} rows={rest} items={items}
    sheet={sheet} tail={tail} />
  return <AdminContent {...frame} items={[...items, ...tail]} sheet={sheet} />
}
