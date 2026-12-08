/** The one stretch of a text a change replaced: before `from` and from `to` on, nothing changed. */
export type TextEdit = { from: number; to: number; insert: string }

/**
 * What turned `base` into `next`, read as one replaced stretch between the
 * longest unchanged start and the longest unchanged end. Null when nothing changed.
 */
export const textEdit = (base: string, next: string): TextEdit | null => {
  if (base === next) return null
  const limit = Math.min(base.length, next.length)
  let start = 0
  while (start < limit && base.charCodeAt(start) === next.charCodeAt(start)) start += 1
  let end = 0
  while (end < limit - start
    && base.charCodeAt(base.length - 1 - end) === next.charCodeAt(next.length - 1 - end)) end += 1
  return { from: start, to: base.length - end, insert: next.slice(start, next.length - end) }
}

/**
 * Puts two changes to one text together: `mine` and `theirs` were both made
 * from `base`. Each is read as the one stretch of `base` it replaced; when the
 * two stretches are apart, both are kept. When they meet there is no telling
 * whose words should stand, and the answer is null.
 */
export const mergeTextEdits = (base: string, mine: string, theirs: string): string | null => {
  if (mine === theirs) return theirs
  const own = textEdit(base, mine)
  const other = textEdit(base, theirs)
  if (!own) return theirs
  if (!other) return mine
  const [first, second] = own.from <= other.from ? [own, other] : [other, own]
  if (first.to >= second.from) return null
  return base.slice(0, first.from) + first.insert + base.slice(first.to, second.from) + second.insert
    + base.slice(second.to)
}
