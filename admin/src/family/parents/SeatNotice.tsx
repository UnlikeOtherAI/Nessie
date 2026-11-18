import { useTranslation } from 'react-i18next'

import { useUoaOrganisationBilling } from '../../facades/billing/organisation'

/**
 * Two grown-ups are in every family plan; children are free
 * (docs/plans/2026-11-17-family-teams/overview.md#plans-and-usage).
 */
export const INCLUDED_GROWN_UPS = 2

/**
 * What inviting one more grown-up costs, said before the invitation is sent.
 * The amount is shown only when the billing display model the identity
 * service authors says what one more seat costs (a per-seat plan): Nessie
 * writes no price of its own and keeps no commercial state
 * (docs/standards/customer-billing.md).
 */
export const useSeatPrice = (): string | null => {
  const billing = useUoaOrganisationBilling()
  const section = billing.data?.sections.subscription
  if (section?.state !== 'confirmed') return null
  const monthly = section.data.plan.monthly_subscription
  return monthly.charge_basis === 'per_seat' && monthly.amount_role === 'per_seat_unit' ? monthly.display : null
}

/** `adults`: the parents and other grown-ups the family has, or will have once its invitations are accepted. */
export const SeatNotice = ({ adults, name }: { adults: number; name: string | null }) => {
  const { t } = useTranslation('family-parents')
  const price = useSeatPrice()
  const who = name?.trim() || t('seat.thisPerson')
  if (adults < INCLUDED_GROWN_UPS) {
    return <p className="fpar-seat" data-testid="fpar-seat-notice" data-seat="included">{t('seat.included', { name: who })}</p>
  }
  return (
    <p className="fpar-seat" data-testid="fpar-seat-notice" data-seat="paid">
      {price ? t('seat.paidWithPrice', { name: who, price }) : t('seat.paid', { name: who })}
    </p>
  )
}
