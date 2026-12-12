/** Keep UOA's decimal digits, including microcredits, without floating point conversion. */
export const modelCreditFigure = (credits: string, locale: string): string => {
  const [whole = '0', fraction] = credits.split('.')
  const format = new Intl.NumberFormat(locale)
  const integer = format.format(BigInt(whole))
  const separator = format.formatToParts(1.1).find((part) => part.type === 'decimal')?.value ?? '.'
  return fraction ? `${integer}${separator}${fraction}` : integer
}
