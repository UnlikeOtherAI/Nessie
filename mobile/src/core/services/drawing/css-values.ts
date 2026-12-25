import type { DrawnLength } from '@nessie/mobile-ui'

/** Words split at the top level: `rgb(1, 2)` and `"a b"` stay whole. */
export const splitWords = (text: string, separator: ' ' | ',' | '/'): string[] => {
  const parts: string[] = []
  let depth = 0
  let quote = ''
  let word = ''
  for (const letter of text) {
    if (quote) {
      if (letter === quote) quote = ''
    } else if (letter === '"' || letter === "'") quote = letter
    else if (letter === '(') depth += 1
    else if (letter === ')') depth -= 1
    else if (depth === 0 && (letter === separator || (separator === ' ' && /\s/.test(letter)))) {
      if (word.trim()) parts.push(word.trim())
      word = ''
      continue
    }
    word += letter
  }
  if (word.trim()) parts.push(word.trim())
  return parts
}

/** What a length may be measured by. Everything is in the page's own units. */
export type Measure = {
  /** The size of the letters here and at the root, and how much larger than written the reader has them. */
  font: number
  root: number
  scale: number
  width: number
  height: number
  /** How wide the nearest box is that its contents are measured by; the window where none is. */
  container?: number
}

const isPart = (length: DrawnLength): length is { part: number; plus?: number } =>
  typeof length === 'object' && 'part' in length

const plain = (part: number, plus: number): DrawnLength => part === 0 ? plus : plus === 0 ? { part } : { part, plus }

const each = (length: DrawnLength, change: (item: DrawnLength) => DrawnLength): DrawnLength => {
  if (typeof length === 'number' || isPart(length)) return change(length)
  return 'least' in length ? { least: length.least.map(change) } : { most: length.most.map(change) }
}

const sum = (one: DrawnLength, two: DrawnLength): DrawnLength => {
  if (typeof one === 'object' && !isPart(one)) return each(one, item => sum(item, two))
  if (typeof two === 'object' && !isPart(two)) return each(two, item => sum(one, item))
  const parts = [one, two].map(item => typeof item === 'number' ? { part: 0, plus: item } : { plus: 0, ...item })
  return plain(parts[0]!.part + parts[1]!.part, (parts[0]!.plus ?? 0) + (parts[1]!.plus ?? 0))
}

const times = (length: DrawnLength, factor: number): DrawnLength => {
  if (typeof length === 'number') return length * factor
  if (isPart(length)) return plain(length.part * factor, (length.plus ?? 0) * factor)
  const items = ('least' in length ? length.least : length.most).map(item => times(item, factor))
  // Turning the sign turns the least into the most.
  return ('least' in length) === (factor >= 0) ? { least: items } : { most: items }
}

const pick = (kind: 'min' | 'max', items: DrawnLength[]): DrawnLength => {
  const numbers = items.filter((item): item is number => typeof item === 'number')
  const known = numbers.length > 0 ? [kind === 'min' ? Math.min(...numbers) : Math.max(...numbers)] : []
  const all = [...items.filter(item => typeof item !== 'number'), ...known]
  if (all.length === 1) return all[0]!
  return kind === 'min' ? { least: all } : { most: all }
}

const UNITS: Record<string, (measure: Measure) => number> = {
  px: () => 1, pt: () => 96 / 72, pc: () => 16, in: () => 96, cm: () => 96 / 2.54, mm: () => 9.6 / 2.54,
  em: measure => measure.font, rem: measure => measure.root, ex: measure => measure.font * 0.5,
  ch: measure => measure.font * 0.55, lh: measure => measure.font * 1.2, vw: measure => measure.width / 100,
  vh: measure => measure.height / 100, vmin: measure => Math.min(measure.width, measure.height) / 100,
  vmax: measure => Math.max(measure.width, measure.height) / 100,
  cqi: measure => (measure.container ?? measure.width) / 100,
  cqw: measure => (measure.container ?? measure.width) / 100,
}
for (const unit of ['vw', 'vh', 'vmin', 'vmax']) {
  for (const kind of ['s', 'l', 'd']) UNITS[kind + unit] = UNITS[unit]!
}

const NUMBER = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)([a-z%]*)$/i

/** A length, or undefined for words that are none (`auto`, `none`, a colour). */
export const readLength = (text: string, measure: Measure): DrawnLength | undefined => {
  const words = text.trim().toLowerCase()
  const number = NUMBER.exec(words)
  if (number) {
    const value = Number(number[1])
    if (!Number.isFinite(value)) return undefined
    if (number[2] === '%') return value === 0 ? { part: 0 } : { part: value / 100 }
    if (number[2] === '') return value === 0 ? 0 : undefined
    const unit = UNITS[number[2]!]
    return unit && value * unit(measure)
  }
  const inside = /^(-?)(?:-webkit-)?(calc|min|max|clamp)\((.*)\)$/s.exec(words)
  if (!inside) return undefined
  const value = inside[2] === 'calc' ? readSum(inside[3]!, measure)
    : readChoice(inside[2]!, splitWords(inside[3]!, ',').map(item => readSum(item, measure)))
  if (value === undefined || typeof value === 'string') return undefined
  return inside[1] ? times(value, -1) : value
}

const readChoice = (kind: string, items: (Term | undefined)[]): DrawnLength | undefined => {
  const lengths = items.map(item => typeof item === 'string' ? Number(item) : item)
  if (lengths.length === 0 || lengths.some(item => item === undefined)) return undefined
  const known = lengths as DrawnLength[]
  if (kind !== 'clamp') return pick(kind as 'min' | 'max', known)
  if (known.length !== 3) return undefined
  return pick('max', [known[0]!, pick('min', [known[1]!, known[2]!])])
}

/** A length, or a plain number written as words. */
type Term = DrawnLength | string

const tokens = (text: string): string[] => {
  const found: string[] = []
  let at = 0
  const words = text.trim()
  while (at < words.length) {
    const rest = words.slice(at)
    const space = /^\s+/.exec(rest)
    if (space) {
      at += space[0].length
      continue
    }
    const before = found[found.length - 1]
    const number = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?[a-z%]*/i.exec(rest)
    const signed = /^[+-]/.test(rest)
    if (number && (!signed || before === undefined || /^[-+*/]$/.test(before))) {
      found.push(number[0])
      at += number[0].length
      continue
    }
    const group = /^(?:-?[a-z-]+)?\(/i.exec(rest)
    if (group) {
      let depth = 0
      let end = 0
      for (; end < rest.length; end += 1) {
        if (rest[end] === '(') depth += 1
        if (rest[end] === ')' && --depth === 0) break
      }
      found.push(rest.slice(0, end + 1))
      at += end + 1
      continue
    }
    found.push(rest[0]!)
    at += 1
  }
  return found
}

const readTerm = (word: string, measure: Measure): Term | undefined => {
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(word)) return word
  if (word.startsWith('(')) return readSum(word.slice(1, -1), measure)
  if (word === 'pi') return String(Math.PI)
  return readLength(word, measure)
}

const readSum = (text: string, measure: Measure): Term | undefined => {
  const words = tokens(text)
  let at = 0
  const product = (): Term | undefined => {
    let value = readTerm(words[at++] ?? '', measure)
    while (value !== undefined && (words[at] === '*' || words[at] === '/')) {
      const sign = words[at]
      const next = readTerm(words[at + 1] ?? '', measure)
      at += 2
      if (next === undefined) return undefined
      if (typeof value === 'string' && typeof next === 'string') {
        value = String(sign === '*' ? Number(value) * Number(next) : Number(value) / Number(next))
      } else if (typeof next === 'string') {
        value = times(value as DrawnLength, sign === '*' ? Number(next) : 1 / Number(next))
      } else if (typeof value === 'string' && sign === '*') value = times(next, Number(value))
      else return undefined
    }
    return value
  }
  let total = product()
  while (total !== undefined && (words[at] === '+' || words[at] === '-')) {
    const sign = words[at++] === '+' ? 1 : -1
    const next = product()
    if (next === undefined) return undefined
    if (typeof total === 'string' && typeof next === 'string') total = String(Number(total) + sign * Number(next))
    else total = sum(Number(total) === 0 ? 0 : total as DrawnLength, typeof next === 'string' ? 0 : times(next, sign))
  }
  return at < words.length ? undefined : total
}

/** What a length comes to where the whole it is a part of is known. */
export const lengthAt = (length: DrawnLength | undefined, whole: number): number | undefined => {
  if (length === undefined || typeof length === 'number') return length
  if (isPart(length)) return whole * length.part + (length.plus ?? 0)
  const items = ('least' in length ? length.least : length.most).map(item => lengthAt(item, whole)!)
  return 'least' in length ? Math.min(...items) : Math.max(...items)
}

/** A fixed length, or undefined for a part of something. */
export const readFixed = (text: string | undefined, measure: Measure): number | undefined => {
  const length = text === undefined ? undefined : readLength(text, measure)
  return typeof length === 'number' ? length : undefined
}

export const readAngle = (text: string): number | undefined => {
  const match = /^([+-]?[\d.]+)(deg|rad|turn|grad)?$/i.exec(text.trim())
  if (!match) return undefined
  const value = Number(match[1])
  if (!Number.isFinite(value)) return undefined
  const unit = (match[2] ?? 'deg').toLowerCase()
  return unit === 'rad' ? value * 180 / Math.PI : unit === 'turn' ? value * 360 : unit === 'grad' ? value * 0.9 : value
}
