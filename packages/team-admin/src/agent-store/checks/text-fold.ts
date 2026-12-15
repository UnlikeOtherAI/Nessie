/**
 * Text folded for comparison, with the way back.
 *
 * The identifier inventory matches "case-insensitively on NFC-normalised text
 * at word boundaries" (docs/plans/2026-10-05-agent-store/02-preparation-and-
 * checks.md → "2 — The private-identifier inventory"), and the judge's quotes
 * are found the same way. Folding changes lengths — a decomposed `é` is two
 * code units and one after NFC, `ß` folds to `ss`, a run of whitespace becomes
 * one space, an invisible format character disappears — so every folded code
 * unit remembers the stretch of the original it came from. A match found in
 * the folded text then reports its place in the text the publisher reads, in
 * UTF-16 code units, as `preparedText` indexes them.
 *
 * Folding is per segment: one code point and the combining marks that follow
 * it, which is the span NFC composes within for every script that uses marks.
 */

export type FoldedText = {
  text: string
  /** For each code unit of `text`, the original offset where its segment starts. */
  starts: readonly number[]
  /** For each code unit of `text`, the original offset where its segment ends. */
  ends: readonly number[]
}

const MARK = /\p{M}/u
const SPACE = /\s/u
const FORMAT = /\p{Cf}/u

const ASCII_SPACES = new Set([9, 10, 11, 12, 13, 32])

const codePointLength = (codePoint: number): number => (codePoint > 0xffff ? 2 : 1)

/** Lower, upper, lower: so `ẞ`, `ß` and `SS` all meet as `ss`, and `ﬁ` as `fi`. */
const foldSegment = (segment: string): string =>
  segment.normalize('NFC').toLowerCase().toUpperCase().toLowerCase().normalize('NFC')

export const foldTextForMatching = (text: string): FoldedText => {
  const units: string[] = []
  const starts: number[] = []
  const ends: number[] = []
  const push = (folded: string, start: number, end: number): void => {
    for (let unit = 0; unit < folded.length; unit += 1) {
      units.push(folded.charAt(unit))
      starts.push(start)
      ends.push(end)
    }
  }
  const pushSpace = (start: number, end: number): void => {
    if (units.at(-1) === ' ') {
      ends[ends.length - 1] = end
      return
    }
    push(' ', start, end)
  }

  let index = 0
  while (index < text.length) {
    const start = index
    const first = text.codePointAt(index) ?? 0
    index += codePointLength(first)
    // No combining mark sits below U+0300, so most text never tests one.
    while (index < text.length) {
      const next = text.codePointAt(index) ?? 0
      if (next < 0x300 || !MARK.test(String.fromCodePoint(next))) break
      index += codePointLength(next)
    }
    if (first < 0x80 && index === start + 1) {
      if (ASCII_SPACES.has(first)) pushSpace(start, index)
      else push(String.fromCharCode(first).toLowerCase(), start, index)
      continue
    }
    const base = String.fromCodePoint(first)
    if (FORMAT.test(base)) continue
    if (SPACE.test(base)) {
      pushSpace(start, index)
      continue
    }
    push(foldSegment(text.slice(start, index)), start, index)
  }
  return { ends, starts, text: units.join('') }
}

/** A string folded the same way, its ends trimmed: what an inventory entry or a quote is compared as. */
export const foldForMatching = (text: string): string => foldTextForMatching(text).text.trim()

/** The original span of a folded match `[start, end)`. */
export const originalSpan = (
  folded: FoldedText,
  start: number,
  end: number,
): { start: number; end: number } => ({
  end: folded.ends[end - 1] ?? folded.starts[start] ?? 0,
  start: folded.starts[start] ?? 0,
})
