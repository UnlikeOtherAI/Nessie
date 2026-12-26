/** Someone else's words, or output: a quoted line, or code. */
const QUOTED = /^\s*>|```|~~~/mu
/** A paragraph that belongs to what stands above it: a list item, or one that is indented under it. */
const CONTINUES = /^(?:\s|[-*+•]|\d+[.)])/u
/** Finished with a full stop or the like, closing quotes, brackets and emphasis included. A colon finishes nothing. */
const FINISHED = /\p{Sentence_Terminal}[\p{Pe}\p{Pf}"'*_]*\s*$/u

const flat = (text: string): string => text.replace(/\s+/gu, ' ').trim()

/**
 * What is kept of a person's comment that a quote points at (`ticket-rule.ts`).
 *
 * Part of what somebody wrote can say the opposite of it, so nothing is cut
 * out finely: a comment of up to `whole` characters is kept as it stands, and
 * of a longer one the whole paragraph, with everything above that leads into
 * it and everything below that goes on with it. Null when the comment does not
 * say the words, says them in more than one paragraph, or quotes something,
 * which would pass for the person's.
 */
export const passageHolding = (body: string, quote: string, whole: number): string | null => {
  const text = body.normalize('NFC')
  const wanted = flat(quote.normalize('NFC'))
  if (!wanted || QUOTED.test(text) || !flat(text).includes(wanted)) return null
  if (flat(text).length <= whole) return flat(text)
  // Only blank lines part paragraphs; the indentation of the next one stays, because it says where that belongs.
  const paragraphs = text.split(/\r?\n(?:[^\S\n]*\n)+/u).filter((paragraph) => flat(paragraph))
  const words = paragraphs.map(flat).join(' ')
  const paragraphAt = (place: number): number => {
    let index = 0
    for (let end = flat(paragraphs[0]!).length; end < place; end += flat(paragraphs[index]!).length + 1) index += 1
    return index
  }
  const belongsTogether = (above: string, below: string): boolean => CONTINUES.test(below) || !FINISHED.test(above)
  const [start, again] = [words.indexOf(wanted), words.lastIndexOf(wanted)]
  let first = paragraphAt(start)
  let last = paragraphAt(start + wanted.length)
  if (paragraphAt(again) !== first || paragraphAt(again + wanted.length) !== last) return null
  while (first > 0 && belongsTogether(paragraphs[first - 1]!, paragraphs[first]!)) first -= 1
  while (last < paragraphs.length - 1 && belongsTogether(paragraphs[last]!, paragraphs[last + 1]!)) last += 1
  return paragraphs.slice(first, last + 1).map(flat).join(' ')
}
