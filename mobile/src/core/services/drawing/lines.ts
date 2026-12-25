import type { DrawnAlign, DrawnBox, DrawnRun } from '@nessie/mobile-ui'
import { lineOf, runOf, wordsOf } from './box-looks'
import type { Style } from './cascade'

/** What stands in a line: words, a box among them, or the end of the line. */
export type Bit =
  | { kind: 'words'; run: DrawnRun; line: number }
  | { kind: 'box'; box: DrawnBox }
  | { kind: 'break' }

const cased = (text: string, style: Style): string => {
  switch (style.word('text-transform')) {
    case 'uppercase': return text.toUpperCase()
    case 'lowercase': return text.toLowerCase()
    case 'capitalize': return text.replace(/(^|[\s(\-"'])(\S)/g, (_, before: string, letter: string) => before + letter.toUpperCase())
    default: return text
  }
}

/** Gathers what a paragraph holds, with its spaces as a browser would leave them. */
export class LineMaker {
  private readonly bits: Bit[] = []
  /** Whether the next space would stand at the start of a line or after another one. */
  private spaced = true

  words(text: string, style: Style, extra: Partial<DrawnRun> = {}): void {
    const space = style.word('white-space', 'normal')
    const kept = space.startsWith('pre') || space === 'break-spaces'
    let words = cased(text, style).replace(/\r\n?/g, '\n')
    if (space === 'pre-line') words = words.replace(/[ \t\f]*\n[ \t\f]*/g, '\n').replace(/[ \t\f]+/g, ' ')
    else if (!kept) {
      words = words.replace(/[ \t\n\f]+/g, ' ')
      if (this.spaced && words.startsWith(' ')) words = words.slice(1)
    } else words = words.replace(/\t/g, '    ')
    if (!words) return
    this.spaced = !kept && words.endsWith(' ')
    this.bits.push({ kind: 'words', run: { text: words, ...runOf(style), ...extra }, line: lineOf(style) })
  }

  box(box: DrawnBox): void {
    this.bits.push({ kind: 'box', box })
    this.spaced = false
  }

  end(): void {
    this.trim()
    this.bits.push({ kind: 'break' })
    this.spaced = true
  }

  private trim(): void {
    const last = this.bits[this.bits.length - 1]
    if (last?.kind !== 'words' || !this.spaced) return
    last.run.text = last.run.text.replace(/ $/, '')
    if (!last.run.text) this.bits.pop()
  }

  /** The lines as one box, or null when nothing is left of them. */
  finish(style: Style): DrawnBox | null {
    this.trim()
    // A break at the end of a paragraph starts no line.
    if (this.bits.some(bit => bit.kind !== 'break') && this.bits[this.bits.length - 1]?.kind === 'break') this.bits.pop()
    if (this.bits.length === 0) return null
    const words = wordsOf(style)
    const single = /^(?:nowrap|pre)$/.test(style.word('white-space')) || undefined
    const strut = lineOf(style)
    if (this.bits.every(bit => bit.kind !== 'box')) return leaf(this.bits, strut, words, single, style)
    const justify = words === 'center' ? 'center' as const : words === 'end' ? 'end' as const : undefined
    if (single && this.bits.every(bit => bit.kind !== 'break')) {
      return { layout: 'row', align: 'baseline', ...(justify ? { justify } : {}), children: pieces(this.bits, strut, false) }
    }
    return { layout: 'line', line: strut, ...(justify ? { justify } : {}), children: pieces(this.bits, strut, true) }
  }
}

const leaf = (bits: Bit[], strut: number, words: DrawnBox['words'], single: true | undefined, style: Style): DrawnBox => {
  const runs: DrawnRun[] = []
  let line = strut
  for (const bit of bits) {
    const last = runs[runs.length - 1]
    if (bit.kind === 'words') {
      runs.push({ ...bit.run })
      line = Math.max(line, bit.line)
    } else if (last) last.text += '\n'
    else runs.push({ text: '\n', ...runOf(style) })
  }
  const cut = single && style.word('text-overflow') === 'ellipsis' ? { cut: true } : {}
  return { runs, line, ...(words ? { words } : {}), ...(single ? { single } : {}), ...cut }
}

/** Words and boxes one by one. Words that `wrap` stand alone, so that a line may end after any of them. */
const pieces = (bits: Bit[], strut: number, wrap: boolean): DrawnBox[] => {
  const found: DrawnBox[] = []
  let open: DrawnBox | null = null
  const space = (size: number): void => {
    const last = found[found.length - 1]
    if (last) {
      const [top = 0, right = 0, bottom = 0, left = 0] = last.margin ?? []
      last.margin = [top, typeof right === 'number' ? right + size : right, bottom, left]
    }
    open = null
  }
  for (const bit of bits) {
    if (bit.kind === 'box') {
      found.push(bit.box)
      open = null
      continue
    }
    if (bit.kind === 'break') {
      const last = found[found.length - 1]
      if (last) last.breaks = true
      open = null
      continue
    }
    const gap = bit.run.size * 0.27 + (bit.run.spacing ?? 0)
    const parts = bit.run.text.split(wrap ? /( |\n)/ : /(^ | $)/)
    for (const part of parts) {
      if (part === '') continue
      if (part === ' ') space(gap)
      else if (part === '\n') {
        const last = found[found.length - 1]
        if (last) last.breaks = true
        open = null
      } else {
        const run = { ...bit.run, text: part }
        if (open) {
          const box: DrawnBox = open
          box.runs!.push(run)
          box.line = Math.max(box.line ?? 0, bit.line)
        } else {
          open = { runs: [run], line: Math.max(strut, bit.line), ...(wrap ? {} : { single: true }) }
          found.push(open)
        }
      }
    }
  }
  return found
}

const STANDS: Record<string, DrawnAlign> = {
  middle: 'center', top: 'start', 'text-top': 'start', bottom: 'end', 'text-bottom': 'end',
}

/** How a box stands in the line it is part of. */
export const standOf = (style: Style): DrawnAlign | undefined => STANDS[style.word('vertical-align')]

/** How far words of a `sub` or `sup` are off their line. */
export const riseOf = (style: Style): number | undefined => {
  const value = style.own('vertical-align')?.toLowerCase()
  const around = style.parent?.font ?? style.font
  return value === 'super' ? around * 0.35 : value === 'sub' ? around * -0.15 : undefined
}
