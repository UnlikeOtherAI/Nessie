import { FINANCE_CURRENCY_PRECISION, type FinanceMoney } from '@nessie/schemas/finance-money'

/** Preserve exact decimal digits while applying the locale's grouping, digits and sign. */
export function formatFinanceDisplayMoney({ amount, currency }: FinanceMoney, locale: string): string {
  return formatExactCurrency(amount, currency, FINANCE_CURRENCY_PRECISION[currency], locale)
}

export function formatExactCurrency(amount: string, currency: string, precision: number, locale: string): string {
  const [whole = '0', fraction = ''] = amount.split('.')
  const integer = BigInt(whole)
  const formatter = new Intl.NumberFormat(locale, {
    minimumFractionDigits: precision, maximumFractionDigits: precision,
  })
  const digits = new Intl.NumberFormat(locale, { useGrouping: false })
  const localizedFraction = Array.from(fraction.padEnd(precision, '0'), digit => digits.format(BigInt(digit))).join('')
  const parts = formatter.formatToParts(integer === 0n && whole.startsWith('-') ? -0 : integer)
  return parts.map(part => part.type === 'fraction' ? localizedFraction : part.value).join('') + ' ' + currency
}
