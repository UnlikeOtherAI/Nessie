/** Unsigned decimal input, represented exactly; no binary multiplication occurs before rounding. */
export const receiptDecimal = (text: string,
  places: number): { numerator: bigint; denominator: bigint } | undefined => {
  if (!/^\d+(?:\.\d+)?$/.test(text)) return undefined
  const [whole, fraction = ''] = text.split('.')
  if (fraction.length > places) return undefined
  return { numerator: BigInt(`${whole}${fraction}`), denominator: 10n ** BigInt(fraction.length) }
}

/** Positive half-up at a currency minor-unit boundary; refuse values outside the record's safe integer contract. */
export const roundReceiptMinor = (numerator: bigint, denominator: bigint): number | undefined => {
  if (numerator < 0n || denominator <= 0n) return undefined
  const rounded = (2n * numerator + denominator) / (2n * denominator)
  return rounded <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(rounded) : undefined
}

export const receiptMinorText = (minor: number, places: number): string => {
  const text = String(minor).padStart(places + 1, '0')
  return places ? `${text.slice(0, -places)}.${text.slice(-places)}` : text
}
