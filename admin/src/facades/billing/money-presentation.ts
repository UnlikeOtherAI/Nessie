/** Format UOA-authored minor units exactly; never rate or total a charge here. */
export const formatBillingMinorAmount = (locale: string, minor: string, currency: string): string => {
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency })
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2
  const scale = 10n ** BigInt(digits)
  const amount = BigInt(minor)
  const fraction = new Intl.NumberFormat(locale, { useGrouping: false, minimumIntegerDigits: Math.max(1, digits) })
    .format(Number(amount % scale))
  return format.formatToParts(amount / scale).map(part => part.type === 'fraction' ? fraction : part.value).join('')
}
