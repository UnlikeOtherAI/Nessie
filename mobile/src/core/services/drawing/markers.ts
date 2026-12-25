import type { DrawnBox } from '@nessie/mobile-ui'
import { lineOf, runOf } from './box-looks'
import type { Style } from './cascade'
import type { HtmlElement } from './html'

/** What stands before an entry of a list. */

const BULLETS: Record<string, string> = {
  disc: '•', circle: '◦', square: '▪', 'disclosure-closed': '▸', 'disclosure-open': '▾',
}

const letters = (count: number): string => {
  let left = count
  let words = ''
  while (left > 0) {
    words = String.fromCharCode(97 + (left - 1) % 26) + words
    left = Math.floor((left - 1) / 26)
  }
  return words
}

const ROMAN: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'],
  [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]

const roman = (count: number): string => {
  let left = count
  let words = ''
  for (const [value, word] of ROMAN) {
    while (left >= value) {
      words += word
      left -= value
    }
  }
  return words
}

export const countWords = (kind: string, count: number): string => {
  if (count < 1) return String(count)
  switch (kind) {
    case 'lower-alpha': case 'lower-latin': return letters(count)
    case 'upper-alpha': case 'upper-latin': return letters(count).toUpperCase()
    case 'lower-roman': return count < 4000 ? roman(count) : String(count)
    case 'upper-roman': return count < 4000 ? roman(count).toUpperCase() : String(count)
    case 'decimal-leading-zero': return String(count).padStart(2, '0')
    default: return String(count)
  }
}

/** The number of an entry among those of its list. */
const placeOf = (element: HtmlElement): number => {
  const list = element.parent
  let count = Number(list?.get('start') ?? 1) - 1
  if (!Number.isFinite(count)) count = 0
  for (const item of list?.elements ?? [element]) {
    if (item.tag !== 'li') continue
    count = item.has('value') ? Number(item.get('value')) || 0 : count + 1
    if (item === element) break
  }
  return count
}

export const markerOf = (element: HtmlElement, style: Style): DrawnBox | null => {
  const kind = style.word('list-style-type', 'disc')
  if (kind === 'none') return null
  const written = /^["'](.*)["']$/.exec(style.get('list-style-type') ?? '')?.[1]
  const bullet = written ?? BULLETS[kind]
  const text = bullet ?? `${countWords(kind, placeOf(element))}.`
  return { runs: [{ text, ...runOf(style) }], line: lineOf(style), single: true, ...(bullet ? { silent: true } : {}) }
}
