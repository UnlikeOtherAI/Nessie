import { parseEmailDocumentAddress, parseEmailPictureSource } from '@nessie/schemas'
import type { JSONContent } from '@tiptap/core'
import { MarkdownManager } from '@tiptap/markdown'
import { createMarkdownEditorExtensions } from '../../src/components/shared/markdown-editor/MarkdownEditor'

const markdown = new MarkdownManager({
  extensions: createMarkdownEditorExtensions({ documentCards: true, pictureControls: true }),
})

/** The mock server inspects the request, including inline links and video targets. */
export const readMockBody = (body: string) => {
  const documents = new Map<string, string>()
  const pictures = new Map<string, string>()
  const addDocument = (href: unknown, title: string) => {
    if (typeof href !== 'string') return
    const address = parseEmailDocumentAddress(href)
    if (address && !documents.has(address.pageId)) documents.set(address.pageId, title)
  }
  const visit = (node: JSONContent) => {
    if (node.type === 'image') {
      const alt = node.attrs?.alt ?? ''
      const picture = parseEmailPictureSource(node.attrs?.src ?? '')
      if (picture) pictures.set(picture.attachmentId, alt)
      addDocument(node.attrs?.href, alt)
    }
    if (node.type === 'emailDocument') {
      addDocument(node.attrs?.href, node.attrs?.title ?? '')
    }
    for (const mark of node.marks ?? []) {
      if (mark.type === 'link') addDocument(mark.attrs?.href, node.text ?? '')
    }
    node.content?.forEach(visit)
  }
  visit(markdown.parse(body))
  return { documents, pictures }
}
