/**
 * Arbitrary-precision base-10 decimal arithmetic backed by BigInt.
 * Shared across finance money, country tax calculators, and CFO verification.
 */

export type Decimal = { readonly coeff: bigint; readonly scale: number }

export const ZERO_DECIMAL: Decimal = Object.freeze({ coeff: 0n, scale: 0 })
const MAX_DIV_SCALE = 18

export const pow10 = (n: number): bigint => 10n ** BigInt(n)

export function normalizeDecimal(coeff: bigint, scale: number): Decimal {
  if (coeff === 0n) return ZERO_DECIMAL
  let c = coeff
  let s = scale
  while (s > 0 && c % 10n === 0n) {
    c /= 10n
    s -= 1
  }
  return { coeff: c, scale: s }
}

export function parseDecimalString(raw: string): Decimal {
  const trimmed = raw.trim().toLowerCase()
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/.test(trimmed)) {
    throw new RangeError(`Invalid decimal literal: "${raw}"`)
  }
  const sign = trimmed.startsWith('-') ? -1n : 1n
  const unsigned = trimmed.startsWith('-') || trimmed.startsWith('+') ? trimmed.slice(1) : trimmed
  const [mantissa = '0', expPart] = unsigned.split('e')
  const exp = expPart ? Number.parseInt(expPart, 10) : 0
  const dotIdx = mantissa.indexOf('.')
  const fracLen = dotIdx >= 0 ? mantissa.length - dotIdx - 1 : 0
  const digits = dotIdx >= 0 ? mantissa.slice(0, dotIdx) + mantissa.slice(dotIdx + 1) : mantissa
  let coeff = sign * BigInt(digits || '0')
  let scale = fracLen - exp
  if (scale < 0) {
    coeff *= pow10(-scale)
    scale = 0
  }
  return normalizeDecimal(coeff, scale)
}

export function decimalFromNumber(value: number): Decimal {
  if (!Number.isFinite(value)) throw new RangeError('Non-finite numeric value')
  return value === 0 ? ZERO_DECIMAL : parseDecimalString(String(value))
}

export function decimalAdd(a: Decimal, b: Decimal): Decimal {
  const scale = Math.max(a.scale, b.scale)
  const ac = a.scale === scale ? a.coeff : a.coeff * pow10(scale - a.scale)
  const bc = b.scale === scale ? b.coeff : b.coeff * pow10(scale - b.scale)
  return normalizeDecimal(ac + bc, scale)
}

export const decimalNeg = (d: Decimal): Decimal =>
  (d.coeff === 0n ? ZERO_DECIMAL : { coeff: -d.coeff, scale: d.scale })

export const decimalSub = (a: Decimal, b: Decimal): Decimal => decimalAdd(a, decimalNeg(b))

export const decimalMul = (a: Decimal, b: Decimal): Decimal =>
  normalizeDecimal(a.coeff * b.coeff, a.scale + b.scale)

export const decimalAbs = (d: Decimal): Decimal => (d.coeff < 0n ? decimalNeg(d) : d)

/** Symmetric half-away-from-zero integer division for exact decimal rounding. */
export function divRoundHalfUp(num: bigint, den: bigint): bigint {
  if (den === 0n) throw new RangeError('Division by zero')
  const neg = (num < 0n) !== (den < 0n)
  const absNum = num < 0n ? -num : num
  const absDen = den < 0n ? -den : den
  let q = absNum / absDen
  if ((absNum % absDen) * 2n >= absDen) q += 1n
  return neg ? -q : q
}

export function decimalDiv(a: Decimal, b: Decimal, maxScale = MAX_DIV_SCALE): Decimal {
  if (b.coeff === 0n) throw new RangeError('Division by zero')
  const targetScale = Math.max(maxScale, a.scale, b.scale)
  const shift = b.scale - a.scale + targetScale
  const num = shift >= 0 ? a.coeff * pow10(shift) : a.coeff
  const den = shift >= 0 ? b.coeff : b.coeff * pow10(-shift)
  return normalizeDecimal(divRoundHalfUp(num, den), targetScale)
}

export function decimalRoundHalfUp(d: Decimal, digits: number): Decimal {
  if (!Number.isInteger(digits) || digits < 0) {
    throw new RangeError(`Rounding precision must be a non-negative integer; received ${digits}`)
  }
  if (d.coeff === 0n || d.scale <= digits) return d
  return normalizeDecimal(divRoundHalfUp(d.coeff, pow10(d.scale - digits)), digits)
}

/** Mathematical floor toward negative infinity. */
export function decimalFloor(d: Decimal): bigint {
  if (d.coeff === 0n) return 0n
  if (d.scale === 0) return d.coeff
  const divisor = pow10(d.scale)
  const q = d.coeff / divisor
  const r = d.coeff % divisor
  return r < 0n ? q - 1n : q
}

export function decimalCompare(a: Decimal, b: Decimal): -1 | 0 | 1 {
  const diff = decimalSub(a, b).coeff
  return diff < 0n ? -1 : diff > 0n ? 1 : 0
}

export function decimalToNumber(d: Decimal): number {
  if (d.coeff === 0n) return 0
  if (d.scale === 0) return Number(d.coeff)
  const neg = d.coeff < 0n
  const digits = (neg ? -d.coeff : d.coeff).toString()
  const str = digits.length > d.scale
    ? `${digits.slice(0, digits.length - d.scale)}.${digits.slice(digits.length - d.scale)}`
    : `0.${'0'.repeat(d.scale - digits.length)}${digits}`
  const num = Number(neg ? `-${str}` : str)
  return Object.is(num, -0) ? 0 : num
}

/** Exact half-away-from-zero decimal rounding of a finite JS number, normalizing -0 to 0. */
export function roundDecimalHalfUpNumber(value: number, decimals = 2): number {
  if (!Number.isFinite(value)) return value
  if (value === 0) return 0
  return decimalToNumber(decimalRoundHalfUp(decimalFromNumber(value), decimals))
}

/** Exact decimal percentage (base * ratePercent / 100) rounded half-away-from-zero. */
export function exactPercentNumber(base: number, ratePercent: number, decimals = 2): number {
  if (!Number.isFinite(base) || !Number.isFinite(ratePercent)) return Number.NaN
  const a = decimalFromNumber(base)
  const b = decimalFromNumber(ratePercent)
  const raw = normalizeDecimal(a.coeff * b.coeff, a.scale + b.scale + 2)
  return decimalToNumber(decimalRoundHalfUp(raw, decimals))
}

/** Exact decimal multiplication rounded half-away-from-zero. */
export function exactProductNumber(a: number, b: number, decimals = 2): number {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.NaN
  return decimalToNumber(decimalRoundHalfUp(decimalMul(decimalFromNumber(a), decimalFromNumber(b)), decimals))
}

/** Exact decimal addition rounded half-away-from-zero. */
export function exactAddNumber(a: number, b: number, decimals = 2): number {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.NaN
  return decimalToNumber(decimalRoundHalfUp(decimalAdd(decimalFromNumber(a), decimalFromNumber(b)), decimals))
}

/** Exact decimal subtraction rounded half-away-from-zero. */
export function exactSubNumber(a: number, b: number, decimals = 2): number {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.NaN
  return decimalToNumber(decimalRoundHalfUp(decimalSub(decimalFromNumber(a), decimalFromNumber(b)), decimals))
}
