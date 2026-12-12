import MarkdownIt from 'markdown-it'
import Token from 'markdown-it/lib/token.mjs'
import { inspectEmailBodyMedia, mediaMarkdown } from './email-body-media.js'
import { replaceMediaSpans, type RenderableEmailBodyMedia } from './email-body-drawing.js'
import { sanitizeEmailHtml } from '@nessie/agent-mail'

/**
 * An email's body as it leaves (docs/standards/email-signatures.md → "The
 * body"). The shared email composer writes Markdown, and an agent may too:
 * bold, italics, lists, links, quotes and headings become the HTML part, and
 * the text part reads the same words without the markup. A body that is only
 * paragraphs of text — what every email was before the composer formatted
 * anything — goes out exactly as written, as plain text.
 *
 * Two Markdown rules are left out because plain prose trips them: an indented
 * line is not code and a line of dashes under a sentence is not a heading.
 */

/** How a body is read: Markdown, or plain text written in a field that offers no formatting (a Gmail draft). */
export type EmailBodyFormat = 'markdown' | 'plain'

export type RenderedEmailBody = {
  /** The text part, without Markdown punctuation. */
  text: string
  /** The HTML part, sanitized; null when the body is plain text and stays that way. */
  html: string | null
}

const configure = (linkify: boolean): MarkdownIt => new MarkdownIt({ html: false, linkify, breaks: true })
  .disable(['code', 'lheading', 'table', 'image'])

/** Renders links an author wrote and addresses they typed alike. */
const renderer = configure(true)
/** Decides plainness without counting a bare address as formatting. */
const reader = configure(false)

const PLAIN_INLINE = new Set(['text', 'softbreak', 'hardbreak'])
const PLAIN_BLOCK = new Set(['paragraph_open', 'paragraph_close'])
const ESCAPE = /\\[!-/:-@[-`{-~]/
const ENTITY = /&(?:#\d+|#x[\da-f]+|[a-z][\da-z]*);/i

/** Paragraphs of text and line breaks, with no escape or entity Markdown would rewrite. */
export const isPlainEmailBody = (body: string): boolean => !ESCAPE.test(body) && !ENTITY.test(body)
  && reader.parse(body, {}).every((token) => PLAIN_BLOCK.has(token.type)
    || (token.type === 'inline' && (token.children ?? []).every((child) => PLAIN_INLINE.has(child.type))))

const inlineText = (tokens: readonly Token[]): string => {
  let out = ''
  let href: string | null = null
  let label = ''
  for (const token of tokens) {
    if (token.type === 'link_open') {
      href = token.attrGet('href')
      label = ''
      continue
    }
    if (token.type === 'link_close') {
      const target = (href ?? '').replace(/^mailto:/i, '')
      const shown = label.trim()
      out += !shown || shown === target ? target || shown : `${shown} (${target})`
      href = null
      continue
    }
    const piece = token.type === 'softbreak' || token.type === 'hardbreak' ? '\n'
      : token.type === 'text' || token.type === 'code_inline' ? token.content : ''
    if (href !== null) label += piece
    else out += piece
  }
  return out
}

/** The text part: each block on its own, lists keep their markers and quotes their `>`. */
const markdownText = (tokens: readonly Token[]): string => {
  const blocks: { text: string; list: number | null }[] = []
  const lists: { id: number; ordered: boolean; next: number }[] = []
  let listCount = 0
  let quote = 0
  let marker: string | null = null
  const push = (text: string) => {
    const indent = '   '.repeat(Math.max(0, lists.length - 1))
    const prefix = '> '.repeat(quote)
    const lines = text.split('\n').map((line, index) =>
      `${prefix}${indent}${index === 0 && marker ? marker : marker ? ' '.repeat(marker.length) : ''}${line}`)
    marker = null
    blocks.push({ text: lines.join('\n'), list: lists[0]?.id ?? null })
  }
  for (const token of tokens) {
    switch (token.type) {
      case 'bullet_list_open': lists.push({ id: listCount++, ordered: false, next: 0 }); break
      case 'ordered_list_open':
        lists.push({ id: listCount++, ordered: true, next: Number(token.attrGet('start') ?? 1) })
        break
      case 'bullet_list_close': case 'ordered_list_close': lists.pop(); break
      case 'list_item_open': {
        const list = lists.at(-1)
        marker = list?.ordered ? `${list.next++}. ` : '- '
        break
      }
      case 'blockquote_open': quote += 1; break
      case 'blockquote_close': quote -= 1; break
      // The rule as its author drew it: a marketing footer's `----------` stays ten dashes.
      case 'hr': push(token.markup || '---'); break
      case 'fence': case 'code_block': push(token.content.replace(/\n$/, '')); break
      case 'inline': push(inlineText(token.children ?? [])); break
      default: break
    }
  }
  // Items of one list sit on consecutive lines; every other block is its own paragraph.
  return blocks.reduce((text, block, index) => {
    if (index === 0) return block.text
    const tight = block.list !== null && block.list === blocks[index - 1]!.list
    return `${text}${tight ? '\n' : '\n\n'}${block.text}`
  }, '').trim()
}

/** One body, both parts. */
export const renderEmailBody = (
  body: string, format: EmailBodyFormat = 'markdown', media?: RenderableEmailBodyMedia | false,
): RenderedEmailBody => {
  if (format === 'plain') return { text: body, html: null }
  if (media !== false && body.includes('[')) {
    const parsed = inspectEmailBodyMedia(body)
    if (parsed.blocks.some((spans) => spans.length > 0)) {
      const textTokens = parsed.tokens.map((token, index) => {
        const spans = parsed.blocks[index]!
        if (!spans.length || !token.children) return token
        return Object.assign(new Token(token.type, token.tag, token.nesting), token, {
          children: replaceMediaSpans(token.children, spans, media, false, 'text'),
        })
      })
      const htmlTokens = parsed.tokens.map((token, index) => {
        const spans = parsed.blocks[index]!
        if (!spans.length || !token.children) return token
        const standalone = spans.length === 1 && spans[0]!.count === token.children.length
          && parsed.tokens[index - 1]?.type === 'paragraph_open'
        if (standalone && spans[0]!.kind !== 'remote') {
          parsed.tokens[index - 1]!.hidden = true
          parsed.tokens[index + 1]!.hidden = true
        }
        token.children = replaceMediaSpans(token.children, spans, media, standalone, 'html')
        return token
      })
      // Only the media span renderer can emit an image in outbound HTML.
      const html = sanitizeEmailHtml(mediaMarkdown.renderer.render(htmlTokens, mediaMarkdown.options, {}),
        { keepRemoteImages: true }).html.trim()
      return { text: markdownText(textTokens), html: html || null }
    }
  }
  if (isPlainEmailBody(body)) return { text: body, html: null }
  const html = sanitizeEmailHtml(renderer.render(body)).html.trim()
  return { text: markdownText(renderer.parse(body, {})), html: html || null }
}
