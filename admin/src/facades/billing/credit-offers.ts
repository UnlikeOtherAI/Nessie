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

type ReloadOption = BillingCreditsManagerV1['automatic_top_up']['options'][number]
type ReloadTranslate = (key: 'autoTopUp.regionThreshold' | 'autoTopUp.regionCredits',
  values: Record<string, string>) => string

/**
 * How an automatic reload option's threshold and credits read. A USD option's are exact credits. A GBP or EUR
 * option (credits protocol 2.2.0) reloads when the balance is worth less than its threshold in its currency, and
 * its credits follow today's rate, so the threshold reads as that value beside about the credits it is, and the
 * credits as about what the refill buys. Every figure is UOA's own display.
 */
export const reloadOptionTerms = (option: Pick<ReloadOption, 'threshold' | 'threshold_value'
  | 'refill_credits_received' | 'credit_rate'>, t: ReloadTranslate) => ({
  threshold: option.threshold_value
    ? t('autoTopUp.regionThreshold', { value: option.threshold_value.display, credits: option.threshold.display })
    : option.threshold.display,
  credits: option.credit_rate
    ? t('autoTopUp.regionCredits', { credits: option.refill_credits_received.display })
    : option.refill_credits_received.display,
  rate: option.credit_rate?.display ?? null,
})

/**
 * A credits view's region-currency value (credits protocol 2.3.0: the balance or an entry), or null when there is
 * none to show. A USD region's is credits at 1,000 per dollar, which the view already says, so it stays as it
 * was; only GBP and EUR are shown, and the next credits' rate beside them.
 */
export const regionCurrencyValue = <T extends { currency: string }>(value: T | null | undefined): T | null =>
  value && value.currency !== 'USD' ? value : null
