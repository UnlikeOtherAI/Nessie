import type { CashValues } from './form'

const moneyFields = ['amount', 'currency', 'vatAmount']

/** A scan can fill the merchant and date without mixing totals from two currencies. */
export function receiptScanUpdates(values: CashValues, edited: ReadonlySet<string>, facts: CashValues): CashValues {
  const preserveMoney = Boolean(values.currency && values.currency !== facts.currency
    && moneyFields.some(key => edited.has(key)))
  return Object.fromEntries(Object.entries(facts).filter(([key, value]) =>
    value && !edited.has(key) && !(preserveMoney && moneyFields.includes(key))))
}
