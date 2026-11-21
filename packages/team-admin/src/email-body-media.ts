import { createHash } from 'node:crypto'
import MarkdownIt from 'markdown-it'
import type Token from 'markdown-it/lib/token.mjs'
import {
  EMAIL_MEDIA_LIMITS, formatEmailPictureSource, parseEmailDocumentAddress, parseEmailPictureSource,
  type EmailDocumentAddress, type EmailMediaRefusal, type EmailPictureSource,
} from '@nessie/schemas'

export const OUTGOING_LINK = /^(?:https?:\/\/|mailto:|tel:)/i
const webAddress = /^https?:\/\//i

// Inspect destinations Markdown would otherwise reject, so a forbidden picture
// target refuses the send instead of silently turning into an unlinked picture.
export const mediaMarkdown = new MarkdownIt({ html: false, linkify: true, breaks: true })
  .disable(['code', 'lheading', 'table'])
mediaMarkdown.validateLink = () => true
mediaMarkdown.renderer.rules.image = (tokens, index) => mediaMarkdown.utils.escapeHtml(tokens[index]!.content)

type Span = { index: number; count: number; label: string }
type Picture = Span & { kind: 'picture'; source: EmailPictureSource; href: string | null }
type Document = Span & { kind: 'document'; address: EmailDocumentAddress }
type Remote = Span & { kind: 'remote'; href: string; address?: EmailDocumentAddress }
export type MediaSpan = Picture | Document | Remote

const tokenText = (tokens: readonly Token[]): string => tokens.map((token) =>
  ['text', 'text_special', 'code_inline'].includes(token.type) ? token.content
    : token.type === 'softbreak' || token.type === 'hardbreak' ? ' ' : '').join('')

const scanMediaInline = (children: readonly Token[]): MediaSpan[] => {
  const spans: MediaSpan[] = []
  for (let index = 0; index < children.length; index += 1) {
    const token = children[index]!
    if (token.type === 'link_open') {
      let end = index + 1
      while (end < children.length && children[end]?.type !== 'link_close') end += 1
      if (end === children.length) continue
      const href = token.attrGet('href') ?? ''
      const address = parseEmailDocumentAddress(href)
      const image = children[index + 1]
      if (end === index + 2 && image?.type === 'image') {
        const src = image.attrGet('src') ?? ''
        const source = parseEmailPictureSource(src)
        const label = tokenText(image.children ?? [])
        if (source) spans.push({ kind: 'picture', index, count: 3, label, source, href })
        else if (webAddress.test(src)) {
          const target = OUTGOING_LINK.test(href) && href.length <= EMAIL_MEDIA_LIMITS.linkCharacters ? href : src
          spans.push({ kind: 'remote', index, count: 3, label, href: target, address: address ?? undefined })
        }
        if (source || webAddress.test(src)) {
          index = end
          continue
        }
      }
      if (address) {
        spans.push({ kind: 'document', index, count: end - index + 1,
          label: tokenText(children.slice(index + 1, end)), address })
        index = end
      }
    }
    if (token.type !== 'image') continue
    const src = token.attrGet('src') ?? ''
    const source = parseEmailPictureSource(src)
    const label = tokenText(token.children ?? [])
    if (source) spans.push({ kind: 'picture', index, count: 1, label, source, href: null })
    else if (webAddress.test(src)) spans.push({ kind: 'remote', index, count: 1, label, href: src })
  }
  return spans
}

export const inspectEmailBodyMedia = (body: string) => {
  const tokens = mediaMarkdown.parse(body, {})
  const blocks = tokens.map((token) => token.type === 'inline' ? scanMediaInline(token.children ?? []) : [])
  const pictures = new Map<string, Picture>()
  const documents = new Map<string, Document>()
  const refusals: EmailMediaRefusal[] = []
  let pictureCount = 0
  let documentCount = 0
  const addDocument = (span: Document) => {
    documentCount += 1
    const { pageId, spaceId } = span.address
    if (documentCount > EMAIL_MEDIA_LIMITS.documents) {
      refusals.push({ code: 'EMAIL_MEDIA_LIMIT', pageId, title: span.label })
    }
    documents.set(`${spaceId}/${pageId}`, span)
  }
  for (const span of blocks.flat()) {
    if (span.kind === 'document') addDocument(span)
    if (span.kind === 'remote' && span.address) addDocument({ ...span, kind: 'document', address: span.address })
    if (span.kind !== 'picture') continue
    const attachmentId = span.source.attachmentId
    pictureCount += 1
    if (pictureCount > EMAIL_MEDIA_LIMITS.pictures) {
      refusals.push({ code: 'EMAIL_MEDIA_LIMIT', attachmentId, title: span.label })
    }
    pictures.set(formatEmailPictureSource(span.source), span)
    const address = span.href && parseEmailDocumentAddress(span.href)
    if (address) addDocument({ ...span, kind: 'document', address })
    else if (span.href !== null && (!OUTGOING_LINK.test(span.href)
      || span.href.length > EMAIL_MEDIA_LIMITS.linkCharacters)) {
      refusals.push({ code: 'EMAIL_PICTURE_UNSUPPORTED', attachmentId, title: span.label })
    }
  }
  return { blocks, tokens, pictures, documents, refusals }
}

export const hasEmailBodyMedia = (body: string): boolean =>
  body.includes('[') && inspectEmailBodyMedia(body).blocks.some((spans) => spans.length > 0)

export const emailBodyMediaReplayKey = (body: string): string | undefined =>
  hasEmailBodyMedia(body)
    ? createHash('sha256').update(body).digest('hex') : undefined
