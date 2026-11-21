import { Node, mergeAttributes } from '@tiptap/core'
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { parseEmailDocumentAddress } from '@nessie/schemas'
import { MarkdownDocumentCard } from './MarkdownDocumentCard'
import { markdownLabel } from './markdown-media'

const EmailDocumentView = ({ deleteNode, editor, node }: ReactNodeViewProps) => (
  <NodeViewWrapper contentEditable={false}>
    <MarkdownDocumentCard href={node.attrs.href} title={node.attrs.title}
      onRemove={() => { if (editor.isEditable) deleteNode() }} />
  </NodeViewWrapper>
)

export const EmailDocument = Node.create({
  name: 'emailDocument',
  group: 'block',
  atom: true,

  addAttributes() {
    return {
      href: { default: '', parseHTML: (element) => element.getAttribute('href') },
      title: { default: '', parseHTML: (element) => element.textContent },
    }
  },

  parseHTML() {
    return [{
      tag: 'a[data-email-document]',
      getAttrs: (element) => parseEmailDocumentAddress(element.getAttribute('href') ?? '') ? null : false,
    }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['a', mergeAttributes(HTMLAttributes, { 'data-email-document': '' }), node.attrs.title]
  },

  renderMarkdown(node) {
    const title = node.attrs?.title ?? ''
    return `[${markdownLabel(title)}](${node.attrs?.href ?? ''})`
  },

  addNodeView() {
    return ReactNodeViewRenderer(EmailDocumentView)
  },
})
