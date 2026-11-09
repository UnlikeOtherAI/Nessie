import type { ReportScope } from './settings-model'

export const financeReportCurrencies = ['GBP', 'EUR', 'USD', 'CZK', 'KWD', 'JPY'] as const
export const financeYearMonths = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December']
export const validYearStart = (month: string, day: number): boolean => {
  const index = financeYearMonths.indexOf(month)
  // An annual start must exist every year; no implicit leap-day adjustment policy.
  return index >= 0 && Number.isInteger(day) && day >= 1 && day <= new Date(Date.UTC(2027, index + 1, 0)).getUTCDate()
}
export const reportFinancialYear = (scope: ReportScope): { from: string; to: string } | null => {
  const month = String(financeYearMonths.indexOf(scope.yearStart) + 1).padStart(2, '0')
  const boundary = `${month}-${String(scope.yearStartDay ?? 1).padStart(2, '0')}`
  const year = Number(scope.from.slice(0, 4)) - (scope.from.slice(5) < boundary ? 1 : 0)
  const end = new Date(`${year + 1}-${boundary}T00:00:00Z`)
  end.setUTCDate(end.getUTCDate() - 1)
  const to = end.toISOString().slice(0, 10)
  return scope.to <= to ? { from: `${year}-${boundary}`, to } : null
}
/** Decimal input stays exact through integer-minor rounding, including half-unit boundaries. */
export const convertReportMinor = (minor: number, fromDigits: number, toDigits: number,
  rate: string): number => {
  const [whole, fraction = ''] = rate.split('.')
  const numerator = BigInt(`${whole}${fraction}`) * 10n ** BigInt(toDigits)
  const denominator = 10n ** BigInt(fraction.length + fromDigits)
  const product = BigInt(Math.abs(minor)) * numerator
  const rounded = (product * 2n + denominator) / (2n * denominator)
  return Math.sign(minor) * Number(rounded)
}
