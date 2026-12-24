/** The line before each file: `=== content/pages/home.yaml`. No YAML line reads like it. */
const FILE_LINE = /^=== +(\S.*?)[ \t]*$/

export type WrittenFile = { path: string; content: string }

/**
 * Several whole files in one text, each after a line that names it.
 *
 * A design is watched while its call is written, and model services differ in
 * what they pass on early: many hold a list or an object back until it is
 * complete, and all of them stream a string. So whole files travel in one.
 *
 * With `unfinished`, a last line that may still become a file line is left
 * out, so the text of a file only ever grows.
 */
export const readWrittenFiles = (
  text: string, { unfinished = false } = {},
): { files: WrittenFile[]; before: string } => {
  const lines = text.split('\n')
  if (unfinished && lines.at(-1)!.startsWith('=')) lines[lines.length - 1] = ''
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
