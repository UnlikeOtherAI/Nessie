import MarkdownIt from 'markdown-it'

/**
 * Notification text: a message's words without its Markdown.
 *
 * Messages are Markdown, and the feed renders them. A notification — a phone
 * push, a browser or desktop notification, an in-app toast — shows raw text,
 * so an agent's `**Created**` and `` `id` `` arrived as literal asterisks and
 * backticks. Every place that turns message content into notification text
 * goes through here, which parses the Markdown rather than pattern-matching it:
 * `snake_case_names`, `2 * 3` and a lone `#` survive, and a code span keeps its
 * words.
 */

// Raw HTML stays literal text, as the feed shows it; bare URLs stay as written.
const markdown = new MarkdownIt({ html: false, linkify: false })

type MarkdownToken = ReturnType<MarkdownIt['parse']>[number]

/** Tokens that end a block: a word boundary the notification must keep. */
const BLOCK_ENDS = new Set([
  'blockquote_close',
  'bullet_list_close',
  'heading_close',
  'list_item_close',
  'ordered_list_close',
  'paragraph_close',
  'table_close',
  'tr_close',
])

const collect = (tokens: readonly MarkdownToken[], parts: string[]): void => {
  for (const token of tokens) {
    switch (token.type) {
      case 'inline':
        collect(token.children ?? [], parts)
        break
      case 'image':
        // Its alt text is its words; the address is not.
        collect(token.children ?? [], parts)
        break
      case 'text':
      case 'code_inline':
        parts.push(token.content)
        break
      case 'code_block':
      case 'fence':
        parts.push(token.content, '\n')
        break
      case 'softbreak':
      case 'hardbreak':
        parts.push('\n')
        break
      case 'th_close':
      case 'td_close':
        parts.push(' ')
        break
      default:
        if (BLOCK_ENDS.has(token.type)) parts.push('\n')
    }
  }
}

/** The words of a Markdown message, one line per block, formatting removed. */
export const markdownToPlainText = (source: string): string => {
  const parts: string[] = []
  collect(markdown.parse(source, {}), parts)
  return parts
    .join('')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/gu, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n')
}

/** A notification shows a few hundred characters; parsing a long reply whole buys nothing. */
const PREVIEW_SOURCE_LIMIT = 8_000

/**
 * One line of notification text, at most `maxLength` characters. The Markdown
 * is removed before the cut, so a cut never strands half of a `**`.
 */
export const notificationPreview = (source: string, maxLength: number): string =>
  Array.from(markdownToPlainText(source.slice(0, PREVIEW_SOURCE_LIMIT)).replace(/\s+/gu, ' ').trim())
    .slice(0, maxLength)
    .join('')
