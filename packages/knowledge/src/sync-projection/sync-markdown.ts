import type MarkdownIt from 'markdown-it'
import type StateCore from 'markdown-it/lib/rules_core/state_core.mjs'

import { createDocumentMarkdownIt } from '../markdown-projection.js'

/**
 * The Markdown renderer folder sync reads a person's `.md` file with.
 *
 * It is the Documents dialect (`createDocumentMarkdownIt`: CommonMark, GFM
 * tables and strikethrough, no raw HTML, bare URLs linked) plus one rule the
 * knowledge editor already applies when Markdown is filled into a page
 * (`knowledgeMarkdownDocument` in the admin's `RichTextEditor`): a list item
 * that starts with `[ ]` or `[x]` becomes the editor's `☐` / `☑` task glyph,
 * because the editor has no task-list node and stores tasks as that text.
 *
 * The rule runs before `text_join`, so an escaped `\[ ]` — which is how
 * `htmlToMarkdown` writes a literal bracket — is still a separate token and is
 * never mistaken for a task marker.
 */
const TASK_MARKER = /^\[([ xX])\](?=[ \t])/

const taskMarkers = (state: StateCore): void => {
  const tokens = state.tokens
  for (let index = 2; index < tokens.length; index += 1) {
    const inline = tokens[index]
    if (inline?.type !== 'inline') continue
    if (tokens[index - 1]?.type !== 'paragraph_open' || tokens[index - 2]?.type !== 'list_item_open') {
      continue
    }
    const first = inline.children?.[0]
    const match = first?.type === 'text' ? TASK_MARKER.exec(first.content) : null
    if (!first || !match) continue
    first.content = `${match[1] === ' ' ? '☐' : '☑'}${first.content.slice(3)}`
  }
}

const createSyncMarkdown = (): MarkdownIt => {
  const markdown = createDocumentMarkdownIt()
  markdown.core.ruler.before('text_join', 'nessie_task_markers', taskMarkers)
  return markdown
}

/** One instance per process is safe: markdown-it holds no per-render state. */
export const syncMarkdown: MarkdownIt = createSyncMarkdown()
