import type { NessieRichRun } from '../theme/NessieRichText'

export type NessieTextChangeKind = 'same' | 'removed' | 'added' | 'formatting'
/** One stretch of a text that was compared with another. */
export type NessieTextChange = { kind: NessieTextChangeKind; run: NessieRichRun }
/** What the marks of a comparison are called, on screen and to a screen reader. */
export type NessieTextDiffNames = { removed: string; added: string; formatting?: string }

/** `isSigned`: the sign stands once before a changed passage, and again on each of its lines. */
export type TextDiffPart = NessieTextChange & { isSigned: boolean }

/** Stands for a line break that was added or removed where no changed word beside it shows that. */
const lineBreak = '↵'

export function textDiffLines(changes: readonly NessieTextChange[]): TextDiffPart[][] {
  const lines: TextDiffPart[][] = []
  let parts: TextDiffPart[] = []
  let standing: NessieTextChangeKind = 'same'
  for (const { kind, run } of changes) {
    run.text.split('\n').forEach((text, index) => {
      if (index > 0) {
        if ((kind === 'removed' || kind === 'added') && parts.at(-1)?.kind !== kind) {
          parts.push({ kind, run: { text: lineBreak }, isSigned: true })
        }
        lines.push(parts)
        parts = []
        standing = 'same'
      }
      if (!text) return
      parts.push({ kind, run: { ...run, text }, isSigned: kind !== 'same' && kind !== standing })
      // Spaces between two changed words do not end the passage.
      if (kind !== 'same' || text.trim()) standing = kind
    })
  }
  if (parts.length) lines.push(parts)
  return lines
}

/** "Due on, Removed: Monday, Added: Tuesday". */
export function spokenTextDiff(parts: readonly TextDiffPart[], names: NessieTextDiffNames): string {
  const phrases: { kind: NessieTextChangeKind; words: string }[] = []
  for (const { kind, run } of parts) {
    const words = run.text === lineBreak ? '' : run.text
    const last = phrases.at(-1)
    if (last && (last.kind === kind || (kind === 'same' && !words.trim()))) last.words += words
    else phrases.push({ kind, words })
  }
  return phrases
    .map(({ kind, words }) => [kind === 'same' ? '' : names[kind], words.trim()].filter(Boolean).join(': '))
    .filter(Boolean)
    .join(', ')
}
