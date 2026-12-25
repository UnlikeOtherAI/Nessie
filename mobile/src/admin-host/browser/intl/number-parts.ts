/** Every language of the app writes these. */
const DIGIT = /[0-9]/
const MINUS = /[-\u2212]/
const PLUS = '+'

/**
 * Splits a formatted number. Hermes on iOS formats numbers with NSNumberFormatter, which gives no parts.
 * `separator` is the decimal separator of the locale. Any other mark between digits is a group.
 */
export const splitNumber = (text: string, separator: string): Intl.NumberFormatPart[] => {
  const characters = [...text]
  const digits = characters.flatMap((character, index) => DIGIT.test(character) ? [index] : [])
  const first = digits[0] ?? -1
  const last = digits.at(-1) ?? -1
  const decimal = characters.lastIndexOf(separator, last)
  const parts: Intl.NumberFormatPart[] = []
  const add = (type: Intl.NumberFormatPartTypes, value: string) => {
    const previous = parts.at(-1)
    if (previous?.type === type && type !== 'group') previous.value += value
    else parts.push({ type, value })
  }
  characters.forEach((character, index) => {
    if (DIGIT.test(character)) add(decimal > first && index > decimal ? 'fraction' : 'integer', character)
    else if (index > first && index < last) add(index === decimal ? 'decimal' : 'group', character)
    else if (MINUS.test(character)) add('minusSign', character)
    else if (character === PLUS) add('plusSign', character)
    else if (character === '%') add('percentSign', character)
    else add(/\s/.test(character) ? 'literal' : 'currency', character)
  })
  return parts
}

const hasParts = (): boolean => {
  try {
    return new Intl.NumberFormat('en-US').formatToParts(1.1).some(part => part.type === 'decimal')
  } catch {
    return false
  }
}

export const installNumberParts = (): void => {
  if (hasParts()) return
  Object.defineProperty(Intl.NumberFormat.prototype, 'formatToParts', {
    configurable: true,
    writable: true,
    value: function formatToParts(this: Intl.NumberFormat, value: number | bigint): Intl.NumberFormatPart[] {
      const sample = new Intl.NumberFormat(this.resolvedOptions().locale, { minimumFractionDigits: 1 }).format(1.1)
      return splitNumber(this.format(value), [...sample].find(character => !DIGIT.test(character)) ?? '.')
    },
  })
}
