import type { NessieRichRun } from '../theme/NessieRichText'

/**
 * A passage of a text that something hangs on, such as a note. `start` and `end` count characters of the runs' text,
 * `label` says what opens: "View note". `isQuiet` is for a mark that needs nothing any more.
 */
export type NessieTextMark = { id: string; start: number; end: number; label: string; isQuiet?: boolean }

/** The mark drawn last is the one that is seen. */
const markAt = (offset: number, marks: readonly NessieTextMark[]) =>
  marks.filter(mark => offset >= mark.start && offset < mark.end).at(-1)

/** What a tap opens: a link by its address, or a mark. A link inside a mark still leads where it leads. */
export function textTarget(offset: number, runs: readonly NessieRichRun[], marks: readonly NessieTextMark[]) {
  let end = 0
  for (const { text, target } of runs) {
    end += text.length
    if (offset >= end) continue
    if (target !== undefined) return { id: target, isMark: false }
    break
  }
  const mark = markAt(offset, marks)
  return mark && { id: mark.id, isMark: true }
}

/** The runs cut where a mark starts or ends. */
export function markedPieces(runs: readonly NessieRichRun[], marks: readonly NessieTextMark[]) {
  const pieces: { run: NessieRichRun; mark?: NessieTextMark }[] = []
  const edges = marks.flatMap(mark => [mark.start, mark.end])
  let start = 0
  for (const run of runs) {
    const end = start + run.text.length
    const cuts = [...new Set([start, ...edges.filter(edge => edge > start && edge < end), end])].sort((a, b) => a - b)
    for (const [index, from] of cuts.slice(0, -1).entries()) {
      const text = run.text.slice(from - start, (cuts[index + 1] ?? end) - start)
      pieces.push({ run: { ...run, text }, mark: markAt(from, marks) })
    }
    start = end
  }
  return pieces
}
