type Format = (value: number | bigint) => string

/** Formats a BigInt with an engine that only takes a number. One a number cannot hold exactly is written ungrouped. */
export const formattingWhole = (format: Format): Format => value => {
  if (typeof value !== 'bigint') return format(value)
  return BigInt.asIntN(53, value) === value ? format(Number(value)) : value.toString()
}

const takesWhole = (): boolean => {
  try {
    return new Intl.NumberFormat('en-US').format(10n) === '10'
  } catch {
    return false
  }
}

/**
 * Credits, money and message prices reach the formatter as BigInt, so that no amount is rounded. Hermes throws
 * on one, which took the whole screen away.
 */
export const installWholeNumbers = (): void => {
  if (takesWhole()) return
  const prototype = Intl.NumberFormat.prototype
  const own = Object.getOwnPropertyDescriptor(prototype, 'format')
  if (!own) return
  Object.defineProperty(prototype, 'format', {
    configurable: true,
    get(this: Intl.NumberFormat): Format {
      return formattingWhole(own.get ? own.get.call(this) as Format : (own.value as Format).bind(this))
    },
  })
}
