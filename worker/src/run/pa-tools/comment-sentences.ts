/**
 * The whole sentences of a person's comment that a quote touches
 * (`ticket-rule.ts`). Half a sentence can say the opposite, so a quote is
 * never kept as it was cut: "deploy on Fridays" brings its "never" along, from
 * the line above or from the line that opens its list.
 */

type Block = { indent: number; item: boolean; text: string }

const FENCE = /^\s*(?:```|~~~)/u
const HEADING = /^#{1,6}\s/u
const ITEM = /^(?:[-*+•]|\d+[.)])\s+/u
/** A sentence that is over, closing quotes, brackets and emphasis included. A colon is not an end. */
const ENDED = /\p{Sentence_Terminal}[\p{Pe}\p{Pf}"'*_]*$/u

/** Paragraphs, headings and list items, each on one line. Quoted lines and code are not the person's own words. */
const blocksOf = (body: string): Block[] => {
  const blocks: Block[] = []
  let open = false
  let fenced = false
  for (const line of body.normalize('NFC').split(/\r\n?|\n/u)) {
    const text = line.replace(/\s+/gu, ' ').trim()
    if (FENCE.test(line)) fenced = !fenced
    if (fenced || FENCE.test(line) || !text || text.startsWith('>')) {
      open = false
      continue
    }
    const item = ITEM.test(text)
    const heading = HEADING.test(text)
    // A line break inside a paragraph is only where the line was full.
    if (open && !item && !heading) blocks.at(-1)!.text += ` ${text}`
    else blocks.push({ indent: line.length - line.trimStart().length, item, text })
    open = !heading
  }
  return blocks
}

/** The block an unfinished sentence leads on from: what opens a list, or a paragraph that ends with a colon. */
const openerOf = (blocks: readonly Block[], index: number): number | null => {
  const block = blocks[index]!
  if (!block.item) return index > 0 && /[:：]$/u.test(blocks[index - 1]!.text) ? index - 1 : null
  for (let at = index - 1; at >= 0; at -= 1) {
    const above = blocks[at]!
    if (above.item && above.indent >= block.indent) continue
    return ENDED.test(above.text) ? null : at
  }
  return null
}

/** Null when the comment does not say it, or says it in more than one place. */
export const sentencesHolding = (body: string, quote: string): string | null => {
  const wanted = quote.normalize('NFC').replace(/\s+/gu, ' ').trim()
  if (!wanted) return null
  const blocks = blocksOf(body)
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' })
  const sentences: { block: number; from: number; text: string; to: number }[] = []
  let length = 0
  blocks.forEach(({ text }, block) => {
    for (const { segment } of segmenter.segment(text)) {
      sentences.push({ block, from: length, text: segment.trim(), to: length + segment.length })
      length += segment.length
    }
    length += 1
  })
  const words = blocks.map(({ text }) => text).join(' ')
  const said = new Set<string>()
  for (let start = words.indexOf(wanted); start >= 0; start = words.indexOf(wanted, start + 1)) {
    const held = new Set(sentences.flatMap(({ from, to }, index) =>
      from < start + wanted.length && to > start ? [index] : []))
    // A set also visits what is added to it on the way, so an opener brings its own.
    for (const index of held) {
      const opener = openerOf(blocks, sentences[index]!.block)
      if (opener !== null) held.add(sentences.findLastIndex(({ block }) => block === opener))
    }
    said.add([...held].sort((a, b) => a - b).map((index) => sentences[index]!.text).join(' ')
      .replace(HEADING, '').replace(ITEM, ''))
  }
  return said.size === 1 ? [...said][0]! : null
}
