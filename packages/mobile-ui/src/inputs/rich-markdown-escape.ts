/**
 * Typed text stays the text that was typed. A character gets a backslash only where Markdown would
 * otherwise read it as formatting: "Hello." and "e-mail" are stored as they are, "- item" is not.
 * `RichMarkdownEscape.swift` and `RichMarkdownEscape.kt` hold the same rule.
 */
const wordCharacter = /[\p{L}\p{N}]/u

/** A web address is linked as a whole. A backslash inside it would cut the link short. */
function isAddress(line: string): boolean {
  const word = /\S*$/.exec(line)?.[0] ?? ''
  return word.includes('://') || word.startsWith('www.')
}

function isFormatting(char: string, line: string, next: string, isTyped: boolean, inLink: boolean): boolean {
  const previous = Array.from(line.slice(-2)).pop() ?? ''
  switch (char) {
    case '\\': case '*': case '`': return true
    // Inside a word it is only a character: first_name. After one it can still close an open one.
    case '_': return !isAddress(line) && (!wordCharacter.test(previous) || /(?<![\p{L}\p{N}_\\])_(?=\S)/u.test(line))
    case '~': return !isAddress(line) && (previous === '~' || next === '~')
    case '[': return inLink
    case ']': return inLink || (next !== '' && '([:'.includes(next))
    case '(': return previous === ']'
    case ':': return previous === ']' && /^[ \t]*\[/.test(line)
    case '!': return next === '['
    // The next character may still be typed, so an open bracket is trusted only inside a paste.
    case '<': return !(isTyped && /\s/.test(next))
    case ';': return !isAddress(line) && /&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*)$/i.test(line)
    default: return false
  }
}

/**
 * `before` and `after` are the stored text on the same line around the place that is typed into.
 * Inside the words of a link both square brackets would end or break it.
 */
export function escapeTyped(input: string, before: string, after: string, inLink = false): string {
  const typed = Array.from(input)
  let line = before
  return typed.map((char, index) => {
    const isTyped = index + 1 < typed.length
    const next = typed[index + 1] ?? after.charAt(0)
    const words = (isFormatting(char, line, next, isTyped, inLink) ? '\\' : '') + char
    line = char === '\n' ? '' : line + words
    return words
  }).join('')
}

/**
 * Where a backslash turns the line back into plain text, when it would read as a heading, a quote,
 * a list, a rule or a table.
 */
function marker(line: string): number | undefined {
  const lead =
    /^[ \t]*(?:\d{1,9}(?=[.)](?:[ \t]|$))|(?=#{1,6}(?:[ \t]|$)|>|[-*+](?:[ \t]|$)|-{2,}[ \t]*$|=+[ \t]*$|\|))/
  return lead.exec(line)?.[0].length
}

/** The line as plain text, whatever it begins with. */
export function escapeLine(line: string): string {
  const place = marker(line)
  return place === undefined ? line : `${line.slice(0, place)}\\${line.slice(place)}`
}

const containers = /^(?:[ \t]*(?:>|[-*+][ \t]|\d{1,9}[.)][ \t]))+[ \t]*/
/** "-" alone is a list, "-5" is not: the backslash the first character needed goes when the second one comes. */
const releasable = /^[ \t]*(?:\\[-+#=]|\d{1,9}\\[.)])$/

/**
 * Markdown also reads what a line begins with. The lines an edit made or changed are looked at as a
 * whole, so "1." is escaped at the moment it starts a list and "3.50" never is. A list, a quote or a
 * heading that already stood before the edit stays one.
 */
export function settleLines(
  source: string, start: number, end: number, text: string, caretAt: number,
): { source: string; caret: number } {
  const first = start === 0 ? 0 : source.lastIndexOf('\n', start - 1) + 1
  const last = end === 0 ? 0 : source.lastIndexOf('\n', end - 1) + 1
  const close = source.indexOf('\n', end)
  const stop = close === -1 ? source.length : close
  const before = source.slice(first, start)
  const after = source.slice(end, stop)
  let caret = caretAt - first
  let offset = 0
  const lines = (before + text + after).split('\n')
  const settled = lines.map((typed, index) => {
    let line = typed
    const skipped = index === 0 ? containers.exec(before)?.[0].length ?? 0 : 0
    const head = index === 0 ? before.slice(skipped) : ''
    if (index === 0 && releasable.test(head)) {
      const bare = line.slice(0, before.length - 2) + line.slice(before.length - 1)
      if (marker(bare.slice(skipped)) === undefined) {
        line = bare
        caret--
      }
    }
    const stood = index === 0 &&
      (marker((source.slice(first).split('\n')[0] ?? '').slice(skipped)) ?? Infinity) < head.length
    const follows = index === lines.length - 1 && line.slice(0, line.length - after.length).trim() === '' &&
      last + (marker(source.slice(last, stop)) ?? -Infinity) >= end
    const place = stood || follows ? undefined : marker(line.slice(skipped))
    if (place !== undefined) {
      line = `${line.slice(0, skipped + place)}\\${line.slice(skipped + place)}`
      if (offset + skipped + place < caret) caret++
    }
    offset += line.length + 1
    return line
  })
  return { source: source.slice(0, first) + settled.join('\n') + source.slice(stop), caret: first + caret }
}
