import type { BillingCreditAmount, BillingCreditsManagerV1,
  BillingCreditsV1 } from '@unlikeotherai/billing-statement-protocol'
import { formatCreditCount } from './credit-display'

type CreditOffer = BillingCreditsManagerV1['funding_policy']['offers'][number]
type ReloadOption = BillingCreditsManagerV1['automatic_top_up']['options'][number]
type Translate = (key: 'credits.about' | 'buy.offerTerms' | 'buy.rate' | 'autoTopUp.option',
  values: Record<string, string>) => string

/**
 * Credits to three significant figures, for a figure that is only "about" what it says: 57,320 is 57,300 and
 * 48,312 is 48,300. Rounding changes how UOA's own credits read; it converts nothing into credits.
 */
export const aboutCredits = (credits: string): number => {
  const value = Number(credits)
  if (!Number.isFinite(value) || value === 0) return 0
  const step = 10 ** Math.max(0, Math.floor(Math.log10(Math.abs(value))) - 2)
  return Math.round(value / step) * step
}

/**
 * UOA's credits as they read: exact as UOA displays them, or, when they follow today's rate (a GBP or EUR
 * figure, credits protocol 2.1.0), about what they are, in the reader's number format.
 */
export const creditsFigure = (amount: Pick<BillingCreditAmount, 'credits' | 'display'>, approximate: boolean,
  t: Translate, locale?: string): string => approximate
  ? t('credits.about', { credits: new Intl.NumberFormat(locale).format(Math.abs(aboutCredits(amount.credits))) })
  : amount.display

/**
 * How an offer reads: UOA's price, then its credits — "€50.00 — about 57,300 credits" for a GBP or EUR offer,
 * whose credits are fixed only when its checkout is created, and "US$20.00 — 20,000 credits" for a USD one.
 * No dollar figure stands beside a region currency.
 */
export const creditOfferTerms = (offer: Pick<CreditOffer, 'payment_amount' | 'credits_received' | 'credit_rate'>,
  t: Translate, locale?: string): string => t('buy.offerTerms', { price: offer.payment_amount.display,
  credits: creditsFigure(offer.credits_received, Boolean(offer.credit_rate), t, locale) })

/**
 * Today's rate for the region-currency offers, stated once: "Today's rate: €1 ≈ 1,146 credits", or null while
 * every offer is in USD. UOA's offer rate carries USD per unit and its fixed credits per USD, and nothing that
 * reads in credits, so the figure is their product — the same arithmetic UOA's own `credits_per_unit` is.
 */
export const creditOfferRate = (offers: readonly Pick<CreditOffer, 'credit_rate'>[], creditsPerUsd: string,
  t: Translate, locale?: string): string | null => {
  const rate = offers.find((offer) => offer.credit_rate)?.credit_rate
  if (!rate) return null
  const unit = new Intl.NumberFormat(locale, { style: 'currency', currency: rate.currency,
    minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(1)
  const credits = Math.round(Number(rate.usd_per_unit) * Number(creditsPerUsd))
  return t('buy.rate', { unit, credits: new Intl.NumberFormat(locale).format(credits) })
}

/**
 * One automatic reload option as one sentence: when credits fall below UOA's threshold (a GBP or EUR option's
 * own value, which UOA compares with what the balance is worth; a USD option's exact credits), the refill UOA
 * charges, the credits it buys (about them in GBP or EUR), and the monthly cap. Every figure is UOA's.
 */
export const reloadOptionSentence = (option: Pick<ReloadOption, 'threshold' | 'threshold_value'
  | 'refill_payment_amount' | 'refill_credits_received' | 'credit_rate' | 'monthly_cap'>,
t: Translate, locale?: string): string => t('autoTopUp.option', {
  threshold: option.threshold_value?.display ?? formatCreditCount(option.threshold.credits, locale),
  price: option.refill_payment_amount.display,
  credits: creditsFigure(option.refill_credits_received, Boolean(option.credit_rate), t, locale),
  cap: option.monthly_cap.display,
})

/**
 * A credits view's region-currency value (credits protocol 2.3.0: the balance or an entry), or null when there is
 * none to show. A USD region's is credits at 1,000 per dollar, which the view already says, so it stays as it
 * was; only GBP and EUR are shown.
 */
export const regionCurrencyValue = <T extends { currency: string }>(value: T | null | undefined): T | null =>
  value && value.currency !== 'USD' ? value : null

export const isManagerCredits = (credits: BillingCreditsV1): credits is BillingCreditsManagerV1 =>
  credits.viewer.role === 'billing_manager'
