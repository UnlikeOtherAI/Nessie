import { Node, mergeAttributes } from '@tiptap/core'

/** Imported images are self-contained inert raster data, never network requests or SVG. */
export const isKnowledgeImageSource = (source: unknown): source is string =>
  typeof source === 'string' && source.length <= 7 * 1024 * 1024
  && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(source)

export const KnowledgeImage = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return { src: { default: null }, alt: { default: null }, title: { default: null } }
  },
  markdownTokenName: 'image',
  parseMarkdown: (token, helpers) => isKnowledgeImageSource(token.href)
    ? helpers.createNode('image', { src: token.href, alt: token.text ?? '', title: token.title ?? null }) : [],
  renderMarkdown: node => {
    if (!isKnowledgeImageSource(node.attrs?.src)) return ''
    const alt = String(node.attrs?.alt ?? '').replace(/[\\[\]]/g, '\\$&')
    return `![${alt}](${node.attrs.src})`
  },
  parseHTML() {
    return [{ tag: 'img[src]', getAttrs: element =>
      isKnowledgeImageSource((element as HTMLElement).getAttribute('src')) ? {} : false }]
  },
  renderHTML({ HTMLAttributes }) {
    if (!isKnowledgeImageSource(HTMLAttributes.src)) return ['span']
    return ['img', mergeAttributes(HTMLAttributes, { class: 'max-w-full h-auto' })]
  },
})
