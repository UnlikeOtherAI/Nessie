import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BillingCreditsManagerV1 } from '@unlikeotherai/billing-statement-protocol'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import { creditOfferRate, creditOfferTerms } from '../../../facades/billing/credit-offers'

import { useUoaBillingCreditTopUp } from '../../../facades/billing/hooks'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { Dialog } from '../../shared/Dialog'

/**
 * The prototype's "Buy credits" modal, mapped onto the real funding offers
 * and the real `useUoaBillingCreditTopUp()` redirect — moved out of
 * `UoaBillingCreditsPanel`'s always-open section into a modal the balance
 * row's "Buy credits" button opens, matching the prototype's interaction.
 */
export const UoaBillingBuyCreditsDialog = ({
  credits,
  onClose,
  open,
}: {
  credits: BillingCreditsManagerV1
  onClose: () => void
  open: boolean
}) => {
  const { t } = useTranslation('billing')
  const topUp = useUoaBillingCreditTopUp()
  const offers = credits.funding_policy.offers
  const [selectedId, setSelectedId] = useState(
    offers.find((offer) => offer.available && offer.action.enabled)?.id
      ?? offers.find((offer) => offer.available)?.id ?? '',
  )
  const selected = offers.find(
    (offer) => offer.id === selectedId && offer.available,
  ) ?? offers.find((offer) => offer.available && offer.action.enabled)
    ?? offers.find((offer) => offer.available)
  // A UK or Europe organisation buys in its region's currency at today's rate, which UOA states once.
  const rate = creditOfferRate(offers)
  const termsOf = (offer: (typeof offers)[number]) => {
    const terms = creditOfferTerms(offer)
    return t(terms.key, terms.values)
  }
  const choices = offers.map((offer) => ({
    value: offer.id,
    label: offer.name,
    description: [
      offer.description,
      termsOf(offer),
      !offer.available
        ? t('buy.unavailableReason', {
            reason: offer.unavailable_reason ?? t('buy.unavailable'),
          })
        : null,
    ].filter(Boolean).join(' '),
    disabled: !offer.available,
  }))

  return (
    <Dialog
      description={credits.funding_policy.description}
      dismissDisabled={topUp.isPending}
      onClose={onClose}
      open={open}
      title={credits.funding_policy.title}
    >
      <ChoiceGroup
        label={t('buy.offers')}
        labelHidden
        onChange={setSelectedId}
        options={choices}
        value={selected?.id ?? ''}
        variant="card"
      />

      {rate && <p className="mt-3 text-xs text-[color:var(--tx3)]">{rate}</p>}

      {selected && !selected.action.enabled && selected.action.disabled_reason && (
        <p className="mt-3 text-sm text-[color:var(--tx2)]">
          {t('buy.unavailableReason', { reason: selected.action.disabled_reason })}
        </p>
      )}

      <div className="mt-5 flex gap-2">
        <button
          className="admin-button admin-button-primary flex-1"
          disabled={!selected || !selected.action.enabled || topUp.isPending}
          onClick={() => {
            if (!selected) return
            topUp.mutate(selected.id, { onSuccess: onClose })
          }}
          type="button"
        >
          {topUp.isPending
            ? t('buy.redirecting')
            : selected
              ? selected.action.label
              : t('buy.noAvailableOffers')}
        </button>
      </div>

      {topUp.error instanceof Error && (
        <div className="mt-3 text-xs text-[color:var(--danger-text)]">
          {billingActionErrorMessage(topUp.error)}
        </div>
      )}
    </Dialog>
  )
}
