/** Region names follow the person's locale, including countries outside the initial review fixtures. */
export const smsCountryName = (country: string, locale?: string): string =>
  new Intl.DisplayNames(locale, { type: 'region' }).of(country) ?? country

/** Format an authoritative decimal without converting it to floating point or rounding a paid segment to zero. */
export const smsPriceAmount = (amount: string, locale?: string): string => {
  const [integer = '0', fraction = ''] = amount.split('.')
  const whole = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(BigInt(integer))
  const separator = new Intl.NumberFormat(locale).formatToParts(1.1).find((part) => part.type === 'decimal')?.value ?? '.'
  return whole + separator + fraction.padEnd(2, '0')
}
