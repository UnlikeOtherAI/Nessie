import type { BillingCreditsManagerV1 } from '@unlikeotherai/billing-statement-protocol'

type CreditOffer = BillingCreditsManagerV1['funding_policy']['offers'][number]

/**
 * How an offer's price and credits read. A USD offer's credits are exact. A GBP or EUR offer's follow today's
 * rate (credits protocol 2.1.0) and are fixed only when its checkout is created, so they read as about what the
 * payment buys, beside the dollars they are worth. Every figure is UOA's own display.
 */
export const creditOfferTerms = (offer: Pick<CreditOffer, 'payment_amount' | 'credits_received' | 'credit_rate'>) =>
  offer.credit_rate
    ? { key: 'buy.regionOfferTerms', values: { price: offer.payment_amount.display,
      credits: offer.credits_received.display, usd: offer.credits_received.usd_equivalent.display } } as const
    : { key: 'buy.offerTerms', values: { price: offer.payment_amount.display,
      credits: offer.credits_received.display } } as const

/** The live rate the region-currency offers follow, in UOA's words; null while every offer is in USD. */
export const creditOfferRate = (offers: readonly Pick<CreditOffer, 'credit_rate'>[]): string | null =>
  offers.find((offer) => offer.credit_rate)?.credit_rate?.display ?? null
