import { parseEmailDocumentAddress } from '@nessie/schemas'
import type { Editor, JSONContent, MarkdownToken } from '@tiptap/core'

export const pictureLink = (href: string): string | undefined => {
  if (parseEmailDocumentAddress(href)) return href
  if (/\s|[<>\\]/u.test(href)) return undefined
  try {
    const protocol = new URL(href).protocol
    if (['https:', 'http:', 'mailto:', 'tel:'].includes(protocol)) return href
  } catch {
    return undefined
  }
}

export const markdownLabel = (label: string): string =>
  label.replace(/[\\\x60*_[\]<>]/gu, '\\$&').replace(/\s*\r?\n\s*/gu, ' ')

export const parseMarkdownLabel = (label: string): string =>
  label.replace(/\\([!-/:-@\x5b-\x60{-~])/gu, '$1')

// Markdown titles are outside the email picture grammar.
export const parsedPictureAttributes = (token: MarkdownToken) => ({
  src: token.href, alt: parseMarkdownLabel(token.text ?? ''),
})

export const afterEditorBlock = (editor: Editor, pos: number): number => {
  const resolved = editor.state.doc.resolve(Math.min(pos, editor.state.doc.content.size))
  return resolved.depth ? resolved.after(1) : resolved.pos
}

export const pictureBlock = (attrs: Record<string, unknown>): JSONContent => ({
  type: 'paragraph',
  content: [{ type: 'image', attrs }],
})

export const markdownDestination = (href: string): string =>
  /[()]/u.test(href) ? `<${href}>` : href

export const documentCardContent = (title: string, href: string): JSONContent => ({
  type: 'emailDocument',
  attrs: { href, title },
})
