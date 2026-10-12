import { useCallback, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { NumberPayment } from './NumberPayment'
import { WizardActions, WizardFooter } from './WizardActions'

/**
 * Paying for the numbers just chosen: one payment per number, as billing takes it, stacked. A single number is the
 * ordinary payment screen; several are rows that each pay on their own, with one Done once every row has settled.
 */
export const NumberPayments = ({ operationIds, active, notice, onNumber, onAll, onCancelled, begun }: {
  operationIds: string[]; active: boolean; notice?: ReactNode
  /** Payments whose purchase began in this session. */
  begun: ReadonlySet<string>
  /** One number was paid for and added: its page. */
  onNumber: (numberId: string) => void
  /** Several have settled. */
  onAll: () => void
  /** Every payment ended without a number: back to choosing. */
  onCancelled: () => void
}) => {
  const { t } = useTranslation('sms')
  const [settled, setSettled] = useState<Record<string, string | null>>({})
  const settle = useCallback((operationId: string, numberId: string | null) => setSettled((current) =>
    current[operationId] === numberId ? current : { ...current, [operationId]: numberId }), [])
  if (operationIds.length === 1) return <>{notice}
    <NumberPayment operationId={operationIds[0]!} active={active} onDone={onNumber} onCancelled={onCancelled}
      begun={begun.has(operationIds[0]!)} /></>
  const done = operationIds.every((id) => id in settled)
  const added = operationIds.some((id) => settled[id])
  return <div className="grid gap-6">
    {notice}
    {/* Each row keeps its own actions beside it; the footer holds only the one Done. */}
    <WizardFooter.Provider value={undefined}>
      {operationIds.map((id) => <NumberPayment key={id} operationId={id} active={active} onSettled={settle}
        begun={begun.has(id)} />)}
    </WizardFooter.Provider>
    <WizardActions active={active}>
      {done && <button type="button" className="admin-button admin-button-primary"
        onClick={added ? onAll : onCancelled}>{t(added ? 'done' : 'chooseNumber')}</button>}
    </WizardActions>
  </div>
}
