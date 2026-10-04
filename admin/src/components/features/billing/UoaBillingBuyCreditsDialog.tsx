import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BillingCreditsManagerV1 } from '@unlikeotherai/billing-statement-protocol'
import { formErrorMessage } from '../../../facades/forms/form-errors'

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
    offers.find((offer) => offer.available)?.id ?? '',
  )
  const selected = offers.find(
    (offer) => offer.id === selectedId && offer.available,
  ) ?? offers.find((offer) => offer.available)
  const choices = offers.map((offer) => ({
    value: offer.id,
    label: offer.name,
    description: [
      offer.description,
      t('buy.offerTerms', {
        price: offer.payment_amount.display,
        credits: offer.credits_received.display,
      }),
      !offer.available
        ? t('buy.unavailableReason', {
            reason: offer.unavailable_reason ?? t('buy.unavailable'),
          })
        : null,
    ].filter(Boolean).join(' · '),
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
            topUp.mutate(selected.id, {
              onSuccess: (result) => {
                window.location.assign(result.redirect_url)
              },
            })
          }}
          type="button"
        >
          {topUp.isPending
            ? t('buy.redirecting')
            : selected
              ? t('buy.buyAmount', { amount: selected.credits_received.display })
              : t('buy.noAvailableOffers')}
        </button>
      </div>

      {topUp.error instanceof Error && (
        <div className="mt-3 text-xs text-[color:var(--danger-text)]">
          {formErrorMessage(topUp.error, t('statement.actionError'))}
        </div>
      )}
    </Dialog>
  )
}
