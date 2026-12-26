import { Readable } from 'node:stream'
import mammoth from 'mammoth'
import { parseFragment, serialize, type DefaultTreeAdapterMap } from 'parse5'
import unzipper from 'unzipper'
import { KnowledgeConflictError } from './errors.js'
import type { MarkdownAttachmentReader } from './markdown-projection.js'

export const DOCX_IMPORT_MAX_BYTES = 10 * 1024 * 1024
const MAX_EXPANDED_BYTES = 32 * 1024 * 1024
export const DOCX_IMPORT_BODY_MAX_BYTES = 5 * 1024 * 1024
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

export const isDocxAttachment = (attachment: { filename: string; mime: string }): boolean =>
  attachment.filename.toLowerCase().endsWith('.docx') || attachment.mime === DOCX_MIME

const refuse = (message: string): never => { throw new KnowledgeConflictError(message) }

const readDocx = async (stream: Readable): Promise<Buffer> => {
  const chunks: Buffer[] = []
  let size = 0
  try {
    for await (const chunk of stream) {
      const bytes = Buffer.from(chunk as Uint8Array)
      size += bytes.length
      if (size > DOCX_IMPORT_MAX_BYTES) refuse('Word document exceeds the 10 MiB import limit')
      chunks.push(bytes)
    }
  } finally { stream.destroy() }
  return Buffer.concat(chunks)
}

/** Bound actual inflated bytes before Mammoth reads the Office ZIP in memory. */
const assertDocxArchive = async (bytes: Buffer): Promise<void> => {
  const archive = Readable.from(bytes).pipe(unzipper.Parse({ forceStream: true }))
  let expanded = 0
  let entries = 0
  let document = false
  try {
    for await (const entry of archive) {
      entries++
      if (entries > 2000) refuse('Word document contains too many archive entries')
      if (entry.path === 'word/document.xml') document = true
      for await (const chunk of entry) {
        expanded += (chunk as Buffer).length
        if (expanded > MAX_EXPANDED_BYTES) refuse('Expanded Word document exceeds the 32 MiB import limit')
      }
    }
  } finally { archive.destroy() }
  if (!document) refuse('The upload is not a readable Word document')
}

const SAFE_DOCX_IMAGE_SRC = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/

// Mammoth emits semantic HTML, but explicitly warns that hyperlinks may be
// untrusted. Retain only its native rich-text vocabulary and inert attributes.
const safeHtml = (html: string): string => {
  const fragment = parseFragment(html)
  const tags = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 's', 'u', 'a',
    'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'br', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'img'])
  const visit = (parent: DefaultTreeAdapterMap['parentNode']) => {
    parent.childNodes = parent.childNodes.flatMap(node => {
      if ('tagName' in node) {
        visit(node)
        if (!tags.has(node.tagName)) return node.childNodes
        node.attrs = node.attrs.filter(attr => {
          if (node.tagName === 'a' && attr.name === 'href') {
            return /^(https?:|mailto:|#)/i.test(attr.value)
          }
          if (node.tagName === 'img') {
            if (attr.name === 'src') return SAFE_DOCX_IMAGE_SRC.test(attr.value)
            return attr.name === 'alt' || attr.name === 'title'
          }
          return ['colspan', 'rowspan'].includes(attr.name) && /^\d{1,3}$/.test(attr.value)
        })
        if (node.tagName === 'img' && !node.attrs.some(attr => attr.name === 'src')) return []
      }
      return [node]
    })
  }
  visit(fragment)
  return serialize(fragment)
}

/** Import once: the body becomes editable authority; the attachment remains the immutable original. */
export const importDocxAttachment = async (
  readAttachment: MarkdownAttachmentReader,
  attachmentId: string,
  organizationId: string,
): Promise<{ body: string }> => {
  const stream = await readAttachment(attachmentId, organizationId)
  if (!stream) return refuse('Word document bytes were not found')
  const bytes = await readDocx(stream)
  try {
    await assertDocxArchive(bytes)
    const converted = await mammoth.convertToHtml({ buffer: bytes }, {
      externalFileAccess: false,
      convertImage: mammoth.images.imgElement(async image => {
        if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(image.contentType)) {
          return refuse('This Word document contains an unsupported image format')
        }
        const content = await image.read('base64')
        if (content.length > DOCX_IMPORT_BODY_MAX_BYTES) refuse('Word document images exceed the native import limit')
        return { src: `data:${image.contentType};base64,${content}` }
      }),
    })
    const failed = converted.messages.find(message => message.type === 'error')
    if (failed) refuse('This Word document contains content that could not be imported')
    const body = safeHtml(converted.value)
    if (Buffer.byteLength(body) > DOCX_IMPORT_BODY_MAX_BYTES) refuse('Word document exceeds the native content import limit')
    return { body }
  } catch (error) {
    if (error instanceof KnowledgeConflictError) throw error
    return refuse('The upload is not a readable Word document')
  }
}
