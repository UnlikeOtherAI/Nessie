import { useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { BillingOrganisationFundingV1 } from '@unlikeotherai/billing-statement-protocol'
import { billingActionErrorMessage, isBillingContextError } from '../../../facades/billing/action-errors'
import { creditOfferRate, creditOfferTerms } from '../../../facades/billing/credit-offers'

import { useUoaBillingCreditTopUp } from '../../../facades/billing/hooks'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { Dialog } from '../../shared/Dialog'

/**
 * The prototype's "Buy credits" modal, mapped onto the real funding offers
 * and the real `useUoaBillingCreditTopUp(checkoutWindow)` redirect — moved out of
 * `UoaBillingCreditsPanel`'s always-open section into a modal the balance
 * row's "Buy credits" button opens, matching the prototype's interaction.
 */
type BuyCreditsProps = {
  checkoutWindow?: RefObject<Window | null>
  credits: BillingOrganisationFundingV1
  onClose: () => void
  open: boolean
}

export const UoaBillingBuyCreditsDialog = (props: BuyCreditsProps) => props.open
  ? <BuyCreditsSession {...props} /> : null

/** A background refresh cannot change the terms or binding of an open choice. */
export function useBuyCredits({ credits: current, checkoutWindow, onClose }: Omit<BuyCreditsProps, 'open'>) {
  const [credits] = useState(() => structuredClone(current))
  const { t, i18n } = useTranslation('billing')
  const locale = i18n.resolvedLanguage
  const topUp = useUoaBillingCreditTopUp(checkoutWindow)
  const stale = isBillingContextError(topUp.error)
  const offers = credits.funding_policy.offers
  const [selectedId, setSelectedId] = useState(
    offers.find((offer) => offer.available && offer.action.enabled)?.id
      ?? offers.find((offer) => offer.available)?.id ?? '',
  )
  const selected = offers.find(
    (offer) => offer.id === selectedId && offer.available,
  ) ?? offers.find((offer) => offer.available && offer.action.enabled)
    ?? offers.find((offer) => offer.available)
  // A UK or Europe organisation buys in its region's currency at today's rate, stated once, in credits.
  const rate = creditOfferRate(offers, credits.conversion.credits_per_usd, (key, values) => t(key, values), locale)
  const choices = offers.map((offer) => ({
    value: offer.id,
    label: creditOfferTerms(offer, (key, values) => t(key, values), locale),
    description: [
      offer.description,
      !offer.available
        ? t('buy.unavailableReason', {
            reason: offer.unavailable_reason ?? t('buy.unavailable'),
          })
        : null,
    ].filter(Boolean).join(' '),
    disabled: !offer.available,
  }))

  const buy = () => {
    if (!selected || !selected.action.enabled || topUp.isPending || stale) return
    if (checkoutWindow) checkoutWindow.current = window.open('about:blank', '_blank')
    topUp.mutate({ offerId: selected.id, billing_context: selected.action.request.body.billing_context },
      { onSuccess: onClose, onError: () => checkoutWindow?.current?.close() })
  }
  return { credits, t, topUp, stale, setSelectedId, selected, rate, choices, buy }
}

const BuyCreditsSession = ({ credits: current, checkoutWindow, onClose, open }: BuyCreditsProps) => {
  const { credits, t, topUp, stale, setSelectedId, selected, rate, choices, buy } = useBuyCredits({
    credits: current, checkoutWindow, onClose,
  })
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

      {rate && <p className="mt-3 text-sm text-[color:var(--tx2)]" data-testid="billing-offer-rate">{rate}</p>}

      {selected && !selected.action.enabled && selected.action.disabled_reason && (
        <p className="mt-3 text-sm text-[color:var(--tx2)]">
          {t('buy.unavailableReason', { reason: selected.action.disabled_reason })}
        </p>
      )}

      <div className="mt-5 flex gap-2">
        <button
          className="admin-button admin-button-primary flex-1"
          disabled={!selected || !selected.action.enabled || topUp.isPending || stale}
          onClick={buy}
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
        <div className="mt-3 text-xs text-[color:var(--danger-text)]" role="alert">
          {billingActionErrorMessage(topUp.error)}
        </div>
      )}
      {stale && <button className="admin-button admin-button-secondary mt-3 w-full" type="button"
        onClick={onClose}>{t('credits.reviewUpdatedOptions')}</button>}
    </Dialog>
  )
}
