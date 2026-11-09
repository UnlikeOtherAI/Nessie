/** Localise a validated decimal credit count without rounding or converting it to a float. */
export const formatCreditCount = (value: string, locale?: string): string => {
  const [whole, fraction] = value.split('.')
  const negative = whole!.startsWith('-')
  const formatter = new Intl.NumberFormat(locale)
  const integer = formatter.format(BigInt(negative ? whole!.slice(1) : whole!))
  // The sample supplies only the locale's sign and decimal punctuation, never a source amount.
  return formatter.formatToParts(negative ? -1.1 : 1.1).map((part) => {
    if (part.type === 'integer') return integer
    if (part.type === 'fraction') return fraction ?? ''
    if (part.type === 'decimal') return fraction === undefined ? '' : part.value
    return part.value
  }).join('')
}
