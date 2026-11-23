import { NEWSLETTER_ALIGNS, NEWSLETTER_RICH_TEXT, escapeNewsletterHtml, type NewsletterAlign } from './newsletter-email.js'

/**
 * The words of a Text block as the newsletter designer writes and reads them
 * (docs/standards/newsletter.md → "Agents"): a small markup a model writes
 * reliably, converted here — and nowhere else — to the rich text an email may
 * hold, and back, so the model is shown text in the form it answers in.
 *
 *   A paragraph. A second line of it.
 *
 *   - a list item          1. a numbered item        > a quotation
 *   **bold**, *italic*, [the words](https://the.address)
 *
 * It produces only what `NEWSLETTER_RICH_TEXT` allows. Anything else a model
 * writes — a tag, an address with another scheme — arrives as plain words.
 */

type LineKind = 'bullet' | 'number' | 'quote' | 'text'
type Line = { kind: LineKind; raw: string; text: string; ordinal?: number }
type Group = { kind: LineKind; lines: Line[] }

const BULLET = /^\s*[-*•]\s+(.*)$/
const NUMBER = /^\s*(\d{1,3})[.)]\s+(.*)$/
const QUOTE = /^\s*>\s?(.*)$/
const LINK = /\[([^\]\n]+)\]\(([^)\s]+)\)/g
const BOLD = /\*\*(?=\S)([^\n]*?\S)\*\*/g
const ITALIC = /(^|[^*\w])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![*\w])/g
const UNDERLINE = /(^|[^_\w])__(?=[^\s_])([^\n]*?[^\s_])__(?![_\w])/g
const STRUCK = /~~(?=\S)([^\n]*?\S)~~/g
/** Stands for a link while bold and italic are read, so an address is never taken for markup. */
const HELD = '\u0000'
const HELD_LINK = new RegExp(`${HELD}(\\d+)${HELD}`, 'g')

const SCHEMES = new RegExp(`^(?:${NEWSLETTER_RICH_TEXT.schemes
  .map((scheme) => (scheme.startsWith('http') ? `${scheme}://` : `${scheme}:`)).join('|')})\\S+$`, 'i')

/** Whether an address may be linked: a web, mail or phone address, as a block's own link. */
export const isNewsletterLinkAddress = (address: string): boolean => SCHEMES.test(address.trim())

const classify = (raw: string): Line => {
  const bullet = BULLET.exec(raw)
  if (bullet) return { kind: 'bullet', raw, text: bullet[1] ?? '' }
  const number = NUMBER.exec(raw)
  if (number) return { kind: 'number', raw, text: number[2] ?? '', ordinal: Number(number[1]) }
  const quote = QUOTE.exec(raw)
  if (quote) return { kind: 'quote', raw, text: quote[1] ?? '' }
  return { kind: 'text', raw, text: raw.trim() }
}

/**
 * A numbered list counts from one and has a second item. "10. října otevíráme"
 * and "1. Januar: wir öffnen" are sentences that begin with a date, and a list
 * would swallow the number: a run of numbered lines that is no list is prose.
 */
const proseNotLists = (lines: ReadonlyArray<Line | null>): Array<Line | null> => {
  const read = [...lines]
  for (let start = 0; start < read.length;) {
    let end = start
    while (read[end]?.kind === 'number') end += 1
    const run = read.slice(start, end)
    if (run.length > 0 && !(run.length >= 2 && run.every((line, index) => line?.ordinal === index + 1))) {
      for (let at = start; at < end; at += 1) {
        const line = read[at]
        if (line) read[at] = { kind: 'text', raw: line.raw, text: line.raw.trim() }
      }
    }
    start = Math.max(end, start + 1)
  }
  return read
}

const marks = (text: string): string => text.replace(BOLD, '<strong>$1</strong>').replace(ITALIC, '$1<em>$2</em>')
  .replace(UNDERLINE, '$1<u>$2</u>').replace(STRUCK, '<s>$1</s>')

/** One line's words: escaped first, then links, then bold and italic. */
const inline = (text: string): string => {
  const links: string[] = []
  const held = escapeNewsletterHtml(text.replaceAll(HELD, '')).replace(LINK, (_whole, words: string, address: string) => {
    // The address was escaped with the line, which is how an attribute holds it.
    if (!isNewsletterLinkAddress(address.replaceAll('&amp;', '&'))) return words
    links.push(`<a href="${address}">${marks(words)}</a>`)
    return `${HELD}${links.length - 1}${HELD}`
  })
  return marks(held).replace(HELD_LINK, (_whole, index: string) => links[Number(index)] ?? '')
}

const paragraph = (lines: readonly string[], align: NewsletterAlign | undefined): string =>
  `<p${align && align !== 'left' ? ` style="text-align: ${align}"` : ''}>${lines.map(inline).join('<br>')}</p>`

const items = (lines: readonly Line[]): string => lines.map((line) => `<li>${inline(line.text)}</li>`).join('')

/**
 * Markup to rich text. `align` sets where every paragraph sits; lists and
 * quotations keep to the left, as `NEWSLETTER_RICH_TEXT` has it.
 */
export const newsletterMarkupToHtml = (markup: string, align?: NewsletterAlign): string => {
  const groups: Group[] = []
  let open: Group | null = null
  const lines = markup.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n')
    .map((raw) => (raw.trim() ? classify(raw) : null))
  // A blank line ends whatever was open; so does a line of another kind.
  for (const line of proseNotLists(lines)) {
    if (!line) {
      open = null
      continue
    }
    if (!open || open.kind !== line.kind) {
      open = { kind: line.kind, lines: [] }
      groups.push(open)
    }
    open.lines.push(line)
  }
  return groups.map((group) => {
    const words = group.lines.map((line) => line.text)
    if (group.kind === 'bullet') return `<ul>${items(group.lines)}</ul>`
    if (group.kind === 'number') return `<ol>${items(group.lines)}</ol>`
    if (group.kind === 'quote') return `<blockquote>${paragraph(words, undefined)}</blockquote>`
    return paragraph(words, align)
  }).join('')
}

const ENTITIES: Record<string, string> = { amp: '&', apos: "'", gt: '>', lt: '<', nbsp: ' ', quot: '"' }

const decode = (text: string): string =>
  text.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith('#x') || name.startsWith('#X')) return String.fromCodePoint(Number.parseInt(name.slice(2), 16))
    if (name.startsWith('#')) return String.fromCodePoint(Number(name.slice(1)))
    return ENTITIES[name.toLowerCase()] ?? whole
  })

const TOKEN = /<(\/?)([a-z][a-z0-9]*)\b([^>]*)>|([^<]+)/gi
const HREF = /href="([^"]*)"/i

/** Lines as they were broken, each trimmed, with runs of spaces closed up. */
const tidy = (text: string): string =>
  text.split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).join('\n').trim()

/**
 * Rich text to markup: what the designer is shown, with a mark for every way
 * a person can set words (bold, italic, underline, struck, a link), so an
 * email that is read and written back keeps them. A paragraph's own alignment
 * has no mark: the block's `align` says where its paragraphs sit.
 */
export const newsletterHtmlToMarkup = (html: string): string => {
  const blocks: string[] = []
  let buffer = ''
  let listItems: string[] = []
  const lists: Array<{ ordered: boolean; count: number }> = []
  let quoted = false
  let href = ''
  const flush = () => {
    const text = tidy(buffer)
    buffer = ''
    if (text) blocks.push(quoted ? text.split('\n').map((line) => `> ${line}`).join('\n') : text)
  }
  const item = () => {
    const text = tidy(buffer).replaceAll('\n', ' ')
    buffer = ''
    const list = lists[lists.length - 1]
    if (text && list) listItems.push(`${list.ordered ? `${list.count}.` : '-'} ${text}`)
  }
  for (const token of html.matchAll(TOKEN)) {
    const [, closing, name, attributes, text] = token
    if (text !== undefined) {
      buffer += decode(text)
      continue
    }
    const tag = (name ?? '').toLowerCase()
    const closes = closing === '/'
    if (tag === 'br') buffer += '\n'
    else if (tag === 'strong' || tag === 'b') buffer += '**'
    else if (tag === 'em' || tag === 'i') buffer += '*'
    else if (tag === 'u') buffer += '__'
    else if (tag === 's') buffer += '~~'
    else if (tag === 'a' && !closes) {
      href = decode(HREF.exec(attributes ?? '')?.[1] ?? '')
      if (href) buffer += '['
    } else if (tag === 'a') {
      if (href) buffer += `](${href})`
      href = ''
    } else if (tag === 'ul' || tag === 'ol') {
      if (!closes) {
        // A list inside an item continues the one list: the markup has one level.
        if (lists.length === 0) flush()
        else item()
        lists.push({ ordered: tag === 'ol', count: 0 })
      } else {
        lists.pop()
        if (lists.length === 0 && listItems.length > 0) {
          blocks.push(listItems.join('\n'))
          listItems = []
        }
      }
    } else if (tag === 'li') {
      const list = lists[lists.length - 1]
      if (!closes && list) {
        buffer = ''
        list.count += 1
      } else if (closes) item()
    } else if (tag === 'blockquote') {
      flush()
      quoted = !closes
    } else if (tag === 'p' && lists.length === 0) flush()
    else if (tag === 'p' && buffer.trim()) buffer += ' '
  }
  flush()
  return blocks.join('\n\n')
}

const PARAGRAPH = /<p\b([^>]*)>/gi
const ALIGNED = /text-align:\s*(left|center|right)/i

/** Where a Text block's paragraphs sit when they all sit in one place; else nothing. */
export const newsletterRichTextAlign = (html: string): NewsletterAlign | null => {
  const places = [...html.matchAll(PARAGRAPH)].map((match) => {
    const place = ALIGNED.exec(match[1] ?? '')?.[1]?.toLowerCase()
    return NEWSLETTER_ALIGNS.find((align) => align === place) ?? 'left'
  })
  const [first, ...rest] = places
  return first !== undefined && rest.every((place) => place === first) ? first : null
}
