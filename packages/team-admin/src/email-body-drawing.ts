import {
  EMAIL_MEDIA_LIMITS, escapeNewsletterHtml as escape, formatEmailDocumentAddress, formatEmailPictureSource,
  parseEmailDocumentAddress, renderEmailPictureCell, type EmailDocumentAddress, type EmailInlineImage,
} from '@nessie/schemas'
import Token from 'markdown-it/lib/token.mjs'

import type { MediaSpan } from './email-body-media.js'
import type { EmailDocumentTarget } from './email-document-links.js'

export type EmailBodyPicture = { src: string; width: number; height: number }
export type RenderableEmailBodyMedia = {
  pictures: ReadonlyMap<string, EmailBodyPicture>
  documents: ReadonlyMap<string, EmailDocumentTarget>
  inlineImages?: readonly EmailInlineImage[]
}
const link = (href: string, label: string): string => `<a href="${escape(href)}">${escape(label)}</a>`
const documentFor = (media: RenderableEmailBodyMedia | undefined, address: EmailDocumentAddress) =>
  media?.documents.get(formatEmailDocumentAddress(address))

const documentSize = (value: string | null): string => {
  const bytes = Number(value)
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`
  return `${Number((bytes / 1024 ** 2).toFixed(1))} MB`
}

const card = (document: EmailDocumentTarget, title: string): string => {
  const kind = document.viewer === 'pdf' ? 'PDF' : document.viewer === 'video' ? 'Video'
    : document.viewer === 'html' ? 'Web page' : 'Document'
  const size = documentSize(document.sizeBytes)
  return '<table role="presentation" cellpadding="0" cellspacing="0" border="0" '
    + 'style="border:1px solid #808080;"><tr><td style="padding:12px;">'
    + `<strong>${kind}</strong>&nbsp; ${link(document.url, title)}${size ? `&nbsp; ${size}` : ''}`
    + `&nbsp; ${link(document.url, 'Open')}</td></tr></table>`
}

const renderMediaSpan = (span: MediaSpan, media: RenderableEmailBodyMedia | undefined, standalone: boolean) => {
  if (span.kind === 'remote') {
    const href = span.address ? documentFor(media, span.address)?.url ?? span.href : span.href
    return { text: `${span.label}: <${href}>`, html: link(href, span.label) }
  }
  if (span.kind === 'document') {
    const document = documentFor(media, span.address)
    const title = span.label || document?.title || ''
    const href = document?.url ?? formatEmailDocumentAddress(span.address)
    return { text: `${title}: <${href}>`, html: document && standalone ? card(document, title) : link(href, title) }
  }
  const picture = media?.pictures.get(formatEmailPictureSource(span.source))
  const address = span.href && parseEmailDocumentAddress(span.href)
  const href = (address ? documentFor(media, address)?.url : span.href) || undefined
  const description = span.label.slice(0, EMAIL_MEDIA_LIMITS.descriptionCharacters)
  const text = href ? `${description}: <${href}>` : `[${description}]`
  if (!picture) return { text, html: escape(text) }
  const width = Math.min(picture.width, EMAIL_MEDIA_LIMITS.displayWidth)
  return { text, html: renderEmailPictureCell({ src: picture.src, description, width, href,
    height: Math.max(1, Math.round(picture.height * width / picture.width)) }) }
}

export const replaceMediaSpans = (
  children: Token[], spans: readonly MediaSpan[], media: RenderableEmailBodyMedia | undefined,
  standalone: boolean, part: 'html' | 'text',
): Token[] => {
  const result = [...children]
  for (const span of [...spans].reverse()) {
    const token = new Token(part === 'html' ? 'html_inline' : 'text', '', 0)
    token.content = renderMediaSpan(span, media, standalone)[part]
    result.splice(span.index, span.count, token)
  }
  return result
}
