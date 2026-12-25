/** The line before each file: `=== content/pages/home.yaml`. No YAML line reads like it. */
const FILE_LINE = /^=== +(\S.*?)[ \t]*$/

export type WrittenFile = { path: string; content: string }

/**
 * The path of a text that begins without its file line. A wireframe document
 * opens with what it is and its id, and those two name its place.
 */
const placeOf = (lines: readonly string[]): string | null => {
  const type = /^documentType: *(\w+) *$/.exec(lines[0] ?? '')?.[1]
  const id = lines.slice(1, 4).map((line) => /^id: *"?([\w-]+)"? *$/.exec(line)?.[1]).find(Boolean)
  if (!type || !id) return null
  if (type === 'page') return `content/pages/${id}.yaml`
  return ['manifest', 'sitemap', 'templates', 'components'].includes(type) ? `content/${type}.yaml` : null
}

/**
 * Several whole files in one text, each after a line that names it.
 *
 * A design is watched while its call is written, and model services differ in
 * what they pass on early: many hold a list or an object back until it is
 * complete, and all of them stream a string. So whole files travel in one.
 *
 * The line of the first file may be missing (`placeOf`). With `unfinished`, a
 * last line that may still become a file line is left out, so the text of a file
 * only ever grows.
 */
export const readWrittenFiles = (
  text: string, { unfinished = false } = {},
): { files: WrittenFile[]; before: string } => {
  const lines = text.split('\n')
  if (unfinished && lines.at(-1)!.startsWith('=')) lines[lines.length - 1] = ''
  // The line being written may still say something else.
  const place = placeOf(unfinished ? lines.slice(0, -1) : lines)
  if (place) lines.unshift(`=== ${place}`)
  const starts = lines.flatMap((line, index) => FILE_LINE.test(line) ? [index] : [])
  return {
    before: lines.slice(0, starts[0]).join('\n'),
    files: starts.map((start, index) => {
      const next = starts[index + 1]
      const own = lines.slice(start + 1, next).join('\n')
      const ended = next === undefined && (unfinished || own.endsWith('\n'))
      return { path: FILE_LINE.exec(lines[start]!)![1]!, content: ended ? own : `${own}\n` }
    }),
  }
}
