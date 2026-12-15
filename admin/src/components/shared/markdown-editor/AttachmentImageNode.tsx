import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { mergeAttributes, Node } from '@tiptap/core'
import Image from '@tiptap/extension-image'
import { NodeSelection } from '@tiptap/pm/state'
import { formatEmailPictureSource, parseEmailPictureSource } from '@nessie/schemas'
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from '@tiptap/react'
import { AuthedAttachmentImage, isInlineAttachmentSrc } from '../AuthedAttachmentImage'
import { MarkdownPicture } from './MarkdownPicture'
import { PictureControls } from './PictureControls'
import { markdownDestination, markdownLabel, parsedPictureAttributes, pictureLink } from './markdown-media'
import {
  UPLOAD_PLACEHOLDER_NODE,
  type UploadProgressStore,
} from './markdown-editor-upload'

/**
 * The image as the editor shows it. An inline attachment (`/api/attachments/<id>`)
 * is fetched with the bearer token and shown from a `blob:` URL — the API path
 * never becomes an `<img src>`. Any other URL renders as a plain image, as it
 * would in chat.
 */
const AttachmentImageView = ({ deleteNode, editor, extension, getPos, node, selected }: ReactNodeViewProps) => {
  const src = typeof node.attrs.src === 'string' ? node.attrs.src : ''
  const alt = typeof node.attrs.alt === 'string' ? node.attrs.alt : undefined
  const rich = extension.options.inline === true
  const picture = rich ? parseEmailPictureSource(src) : null
  const showControls = rich && selected && editor.isEditable
  const editPicture = (attributes: Record<string, unknown>) => {
    editor.commands.command(({ tr }) => {
      const pos = getPos()
      if (typeof pos !== 'number') return false
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attributes })
      tr.setSelection(NodeSelection.create(tr.doc, pos))
      return true
    })
  }
  return (
    <NodeViewWrapper
      as={rich ? 'span' : 'div'}
      className={rich ? 'inline-block max-w-full align-middle' : 'admin-markdown-editor-image'}
      data-drag-handle=""
      data-selected={selected ? 'true' : undefined}
    >
      {picture ? <MarkdownPicture alt={alt} href={node.attrs.href} selected={selected} src={src} />
        : isInlineAttachmentSrc(src)
        ? <AuthedAttachmentImage alt={alt} src={src} />
        : rich ? alt : <img alt={alt ?? ''} src={src} />}
      {showControls ? (
        <PictureControls alt={alt ?? ''} canPlay={Boolean(picture)} href={node.attrs.href ?? ''}
          onAlt={(value) => editPicture({ alt: value })}
          onLink={(href) => editPicture({
            href, ...(!href && picture?.variant === 'play'
              ? { src: formatEmailPictureSource({ ...picture, variant: 'plain' }) } : {}),
          })}
          onPlay={() => picture && editPicture({ src: formatEmailPictureSource({
            ...picture, variant: picture.variant === 'play' ? 'plain' : 'play',
          }) })}
          onRemove={deleteNode} play={picture?.variant === 'play'} />
      ) : null}
    </NodeViewWrapper>
  )
}

/**
 * `@tiptap/extension-image` with the authed node view. Its Markdown handlers
 * (`![alt](src)` both ways) are the package's own and are kept unchanged.
 */
export const AttachmentImage = Image.extend({
  addNodeView() {
    return ReactNodeViewRenderer(AttachmentImageView)
  },
})

export const RichAttachmentImage = AttachmentImage.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      href: {
        default: null,
        parseHTML: (element) => pictureLink(element.getAttribute('data-picture-link') ?? ''),
        renderHTML: ({ href }) => href ? { 'data-picture-link': href } : {},
      },
    }
  },

  parseMarkdown(token, helpers) {
    return helpers.createNode('image', parsedPictureAttributes(token))
  },

  renderMarkdown(node) {
    const { alt = '', href, src = '' } = node.attrs ?? {}
    const image = `![${markdownLabel(alt ?? '')}](${markdownDestination(src)})`
    return href ? `[${image}](${markdownDestination(href)})` : image
  },
}).configure({ inline: true })

type UploadPlaceholderOptions = { store: UploadProgressStore | null }

const UploadPlaceholderView = ({ extension, node }: ReactNodeViewProps) => {
  const { t } = useTranslation('common')
  const store = (extension.options as UploadPlaceholderOptions).store
  const uploadId = String(node.attrs.uploadId ?? '')
  const entry = useSyncExternalStore(
    (listener) => store?.subscribe(listener) ?? (() => undefined),
    () => store?.get(uploadId),
    () => undefined,
  )
  const filename = entry?.filename ?? String(node.attrs.filename ?? t('markdownEditor.image'))
  const pct = entry?.pct ?? 0
  return (
    <NodeViewWrapper className="admin-markdown-editor-upload" contentEditable={false} data-uploading="true">
      <span className="admin-markdown-editor-upload-name">{t('markdownEditor.uploadingNamed', { name: filename })}</span>
      <span
        aria-label={t('markdownEditor.uploadingNamed', { name: filename })}
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={pct}
        className="admin-markdown-editor-upload-track"
        role="progressbar"
      >
        <span className="admin-markdown-editor-upload-bar" style={{ width: `${pct}%` }} />
      </span>
    </NodeViewWrapper>
  )
}

/**
 * The block that holds an image's place while it uploads. It is never
 * content: it parses from nothing and serialises to nothing, so a draft saved
 * mid-upload carries no trace of it, and `insertImageUploads` replaces it with
 * the image (or removes it) when the upload settles.
 */
export const UploadPlaceholder = Node.create<UploadPlaceholderOptions>({
  name: UPLOAD_PLACEHOLDER_NODE,
  group: 'block',
  atom: true,
  selectable: false,
  draggable: false,

  addOptions() {
    return { store: null }
  },

  addAttributes() {
    return {
      filename: { default: '' },
      uploadId: { default: '' },
    }
  },

  parseHTML() {
    return []
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-uploading': 'true' })]
  },

  renderMarkdown() {
    return ''
  },

  addNodeView() {
    return ReactNodeViewRenderer(UploadPlaceholderView)
  },
})
