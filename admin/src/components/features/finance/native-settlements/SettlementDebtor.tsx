import type { FinanceDestination } from '../../../../facades/finance-presentation'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'

export const SettlementDebtor = ({ destination, canUse }: {
  destination: FinanceDestination<'debtor'>; canUse: () => boolean
}) => {
  const open = useOpenRoute()
  return <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11"
    disabled={destination.disabled || !canUse()} onClick={event => {
      event.stopPropagation(); if (canUse()) void open(destination.path)
    }}>
    {destination.label}
  </button>
}
