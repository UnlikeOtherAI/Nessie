import type { JSONContent, MarkdownParseHelpers, MarkdownToken } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { parseEmailDocumentAddress } from '@nessie/schemas'
import { documentCardContent, pictureLink } from './markdown-media'

const linkedPicture = (token: MarkdownToken, helpers: MarkdownParseHelpers): JSONContent | undefined => {
  const image = token.tokens?.length === 1 ? token.tokens[0] : undefined
  const href = pictureLink(token.href ?? '')
  if (image?.type !== 'image' || !href) return undefined
  return helpers.createNode('image', { src: image.href, alt: image.text, title: image.title, href })
}

// Reuse StarterKit's own paragraph and link extensions, with two extra Markdown cases.
export const mediaStarterKit = ({ pictureControls, documentCards }: {
  pictureControls: boolean
  documentCards: boolean
}) => StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map((extension) => {
      const parse = extension.config.parseMarkdown
      if (!parse) return extension
      if (pictureControls && extension.name === 'link') {
        return extension.extend({
          parseMarkdown: (token, helpers) => linkedPicture(token, helpers) ?? parse(token, helpers),
        })
      }
      if (extension.name !== 'paragraph') return extension
      return extension.extend({
        parseMarkdown: (token, helpers) => {
          const only = token.tokens?.length === 1 ? token.tokens[0] : undefined
          if (only?.type === 'link' && documentCards && parseEmailDocumentAddress(only.href ?? '')
            && only.tokens?.every((part) => part.type === 'text' || part.type === 'escape')) {
            const title = helpers.parseInline(only.tokens).map((part) => part.text ?? '').join('')
            return documentCardContent(title, only.href!)
          }
          // The rich image node is inline so it can live at the caret in a sentence.
          if (only?.type === 'image' && pictureControls) {
            return helpers.createNode('paragraph', undefined, helpers.parseInline([only]))
          }
          return parse(token, helpers)
        },
      })
    })
  },
})
