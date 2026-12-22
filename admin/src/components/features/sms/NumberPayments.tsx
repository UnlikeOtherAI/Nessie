import { useCallback, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { smsMoney } from '../../../facades/sms/display'
import { useSmsDirectory } from '../../../facades/sms/hooks'
import { useSmsPaymentsQuote } from '../../../facades/sms/payment'
import { Section } from '../../shared/PageBody'
import { RowList } from '../../shared/RowList'
import { NumberPayment } from './NumberPayment'
import { WizardActions } from './WizardActions'

const noneBegun: ReadonlySet<string> = new Set()

/**
 * Paying for numbers, one payment per number as billing takes it: one line saying so, then one row per number
 * that pays, settles and refreshes on its own. In Add number a Done follows once every row has settled, and a
 * lone number opens its page as soon as it is added; elsewhere (a number's own page) the row is all there is.
 */
export type PaymentsProps = {
  operationIds: string[]; active?: boolean; notice?: ReactNode
  /** Payments whose purchase began in this session. */
  begun?: ReadonlySet<string>
  /** One number was paid for and added: its page. */
  onNumber?: (numberId: string) => void
  /** Several have settled. */
  onAll?: () => void
  /** Every payment ended without a number: back to choosing. */
  onCancelled?: () => void
}

export const useNumberPayments = ({ operationIds, onNumber, onAll, onCancelled }: PaymentsProps) => {
  const { t, i18n } = useTranslation('sms')
  const [settled, setSettled] = useState<Record<string, string | null>>({})
  const settle = useCallback((operationId: string, numberId: string | null) => setSettled((current) =>
    current[operationId] === numberId ? current : { ...current, [operationId]: numberId }), [])
  const quote = useSmsPaymentsQuote(operationIds)
  const directory = useSmsDirectory()
  const texts = directory.data?.numbers.some((row) => row.smsCapable && row.operation
    && operationIds.includes(row.operation.id))
  const single = operationIds.length === 1
  const done = operationIds.every((id) => id in settled)
  const added = operationIds.map((id) => settled[id]).filter((id): id is string => Boolean(id))
  const finish = !added.length ? onCancelled : single ? onNumber && (() => onNumber(added[0]!)) : onAll
  return { t, i18n, settle, quote, texts, single, done, added, finish }
}

export const NumberPayments = (props: PaymentsProps) => {
  const { operationIds, active = true, notice, onNumber, begun = noneBegun } = props
  const { t, i18n, settle, quote, texts, single, done, added, finish } = useNumberPayments(props)
  return <Section title={t('payment.title', { count: operationIds.length })}>
    <div className="grid min-w-0 gap-4">
      {notice}
      {quote && <p className="text-sm text-[color:var(--tx2)]">{t('payment.summary', { count: operationIds.length,
        price: smsMoney(quote.amount, quote.currency, i18n.resolvedLanguage) })}
        {texts && ' ' + t('payment.textFunding')}</p>}
      <RowList>
        {operationIds.map((id) => <NumberPayment key={id} operationId={id} active={active} begun={begun.has(id)}
          onSettled={settle} onOpen={single ? onNumber : undefined} />)}
      </RowList>
    </div>
    {done && finish && <WizardActions active={active}>
      <button type="button" className="admin-button admin-button-primary" onClick={finish}>
        {t(added.length ? 'done' : 'chooseNumber')}</button>
    </WizardActions>}
  </Section>
}
