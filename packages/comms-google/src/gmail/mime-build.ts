import { sanitizeComposedEmailHtml } from '@nessie/agent-mail'
import { fileContentDisposition } from '@nessie/runtime'
/**
 * Outbound RFC 5322 message construction.
 *
 * Kept separate from `mime.ts`, which parses what Gmail returns; the two
 * directions share no code and conflating them made the read path harder to
 * follow. Everything here is pure — no fetch, no credentials — so header
 * injection and encoding are unit-testable without a network.
 */

/** A composed message, before it becomes a draft or a send. */
export type OutboundMessage = {
  to: string[]
  cc?: string[]
  bcc?: string[]
  subject: string
  /** Plain-text body. Markdown is sent as-is; Gmail renders it literally. */
  body: string
  /**
   * HTML Nessie rendered itself, sent as written beside `body`. When present the
   * message is multipart/alternative.
   */
  bodyHtml?: string
  /** Composed rich HTML; sanitized here. Use instead of `bodyHtml`. */
  html?: string
  /** Pictures the HTML names as `cid:`; requires `html` or `bodyHtml`. */
  inlineImages?: OutboundInlineImage[]
  /** RFC 5322 `In-Reply-To` / `References` for a reply into an existing thread. */
  inReplyTo?: string
  references?: string[]
  autoSubmitted?: 'auto-replied'
  attachments?: OutboundAttachment[]
}

export type OutboundAttachment = {
  filename: string
  mimeType: string
  /** Raw bytes. The caller has already proved access and applied size limits. */
  content: Buffer
}

export type OutboundInlineImage = {
  /** The bare Content-ID, without angle brackets. */
  cid: string
  contentType: string
  content: Buffer
  filename?: string
}

export class MimeBuildError extends Error {
  constructor(reason: string) {
    super(`[comms-google] cannot build message: ${reason}`)
    this.name = 'MimeBuildError'
  }
}

/**
 * A header value may not contain CR or LF. Without this check a subject
 * carrying "\r\nBcc: someone@evil.test" would inject a real header and silently
 * add a recipient — the classic email header-injection bug, and the model
 * writes these values.
 */
const assertHeaderSafe = (label: string, value: string): void => {
  if (/[\r\n]/.test(value)) {
    throw new MimeBuildError(`${label} may not contain a line break`)
  }
}

/** Emit one canonical RFC Message-ID pair, never a caller's nested brackets. */
const formatMessageId = (label: string, value: string): string => {
  assertHeaderSafe(label, value)
  const bare = canonicalMessageId(value)
  if (!bare || /[<>\s]/.test(bare)) {
    throw new MimeBuildError(`${label} contains an invalid Message-ID`)
  }
  return `<${bare}>`
}

/** Match Gmail's bracketed readback with callers' bare Message-ID input. */
const canonicalMessageId = (value: string): string =>
  value.trim().replace(/^<+/, '').replace(/>+$/, '')

// Deliberately permissive: full RFC 5322 addressing is not worth reimplementing,
// and Gmail rejects what it dislikes. This only rules out the shapes that would
// corrupt the envelope or inject a header.
const ADDRESS_PATTERN = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/

const normalizeAddresses = (label: string, values: readonly string[]): string[] => {
  const seen = new Set<string>()
  for (const raw of values) {
    const value = raw.trim()
    assertHeaderSafe(label, value)
    if (!ADDRESS_PATTERN.test(value)) {
      throw new MimeBuildError(`${label} contains an invalid address: ${value}`)
    }
    seen.add(value)
  }
  return [...seen]
}

/**
 * Encode a header value that may contain non-ASCII, per RFC 2047. A subject in
 * Czech or Japanese is ordinary, not an edge case.
 */
const encodeHeaderValue = (value: string): string =>
  /^[\x20-\x7E]*$/.test(value)
    ? value
    : `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`

const foldBase64 = (base64: string): string =>
  (base64.match(/.{1,76}/g) ?? []).join('\r\n')

const randomBoundary = (seed: string, index: number): string =>
  `----nessie-${seed}-${index}`

const alternativePart = (message: OutboundMessage, html: string | undefined): string[] => {
  const text = [
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    foldBase64(Buffer.from(message.body, 'utf8').toString('base64')),
  ]
  if (!html) {
    return text
  }
  const boundary = randomBoundary('alt', 1)
  return [
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    ...text,
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    foldBase64(Buffer.from(html, 'utf8').toString('base64')),
    `--${boundary}--`,
  ]
}

const inlineImagePart = (image: OutboundInlineImage): string[] => {
  assertHeaderSafe('Inline image type', image.contentType)
  const filename = image.filename ?? image.cid
  assertHeaderSafe('Inline image filename', filename)
  if (!/^[^\s<>"]+$/.test(image.cid)) throw new MimeBuildError('inline image Content-ID is invalid')
  return [
    `Content-Type: ${image.contentType}`,
    `Content-ID: <${image.cid}>`,
    `Content-Disposition: ${fileContentDisposition('inline', filename)}`,
    'Content-Transfer-Encoding: base64',
    '',
    foldBase64(image.content.toString('base64')),
  ]
}

/** RFC 2387: HTML and the pictures it names by Content-ID are one related whole. */
const bodyPart = (message: OutboundMessage): string[] => {
  if (message.html !== undefined && message.bodyHtml !== undefined) {
    throw new MimeBuildError('give html or bodyHtml, not both')
  }
  const html = message.html === undefined ? message.bodyHtml : sanitizeComposedEmailHtml(message.html)
  const images = message.inlineImages ?? []
  if (images.length === 0) return alternativePart(message, html)
  if (!html) throw new MimeBuildError('inline images need an HTML part')
  const boundary = randomBoundary('rel', 2)
  return [
    `Content-Type: multipart/related; type="multipart/alternative"; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    ...alternativePart(message, html),
    ...images.flatMap((image) => [`--${boundary}`, ...inlineImagePart(image)]),
    `--${boundary}--`,
  ]
}

/**
 * Build the RFC 5322 message and return it base64url-encoded, which is the
 * shape Gmail's `raw` field takes.
 *
 * No `From` header: Gmail sets it from the authenticated account, and letting a
 * caller name a sender is how you end up sending as someone else.
 */
export const buildRawMessage = (message: OutboundMessage): string => {
  const to = normalizeAddresses('To', message.to)
  if (to.length === 0) {
    throw new MimeBuildError('at least one recipient is required')
  }
  const cc = normalizeAddresses('Cc', message.cc ?? [])
  const bcc = normalizeAddresses('Bcc', message.bcc ?? [])
  assertHeaderSafe('Subject', message.subject)

  const headers: string[] = [
    `To: ${to.join(', ')}`,
    ...(cc.length > 0 ? [`Cc: ${cc.join(', ')}`] : []),
    ...(bcc.length > 0 ? [`Bcc: ${bcc.join(', ')}`] : []),
    `Subject: ${encodeHeaderValue(message.subject)}`,
    'MIME-Version: 1.0',
  ]
  if (message.autoSubmitted) headers.push('Auto-Submitted: auto-replied')
  if (message.inReplyTo) {
    headers.push(`In-Reply-To: ${formatMessageId('In-Reply-To', message.inReplyTo)}`)
  }
  if (message.references && message.references.length > 0) {
    headers.push(`References: ${message.references.map((reference) => formatMessageId('References', reference)).join(' ')}`)
  }

  const attachments = message.attachments ?? []
  const lines: string[] =
    attachments.length === 0
      ? [...headers, ...bodyPart(message)]
      : (() => {
          const boundary = randomBoundary('mixed', 0)
          const parts: string[] = [
            ...headers,
            `Content-Type: multipart/mixed; boundary="${boundary}"`,
            '',
            `--${boundary}`,
            ...bodyPart(message),
          ]
          for (const attachment of attachments) {
            assertHeaderSafe('Attachment filename', attachment.filename)
            assertHeaderSafe('Attachment type', attachment.mimeType)
            parts.push(
              `--${boundary}`,
              `Content-Type: ${attachment.mimeType}`,
              `Content-Disposition: ${fileContentDisposition('attachment', attachment.filename)}`,
              'Content-Transfer-Encoding: base64',
              '',
              foldBase64(attachment.content.toString('base64')),
            )
          }
          parts.push(`--${boundary}--`)
          return parts
        })()

  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url')
}

/**
 * The canonical fingerprint of a draft's content.
 *
 * This is what an approval binds to. Hashing the draft *id* would prove
 * nothing — the draft stays mutable through the card's Edit button, Gmail
 * itself, or another run — so the send path re-reads the draft and compares
 * this before dispatching. Recipient order and case must not change the value,
 * or an innocent re-render would invalidate a live approval.
 */
export const canonicalDraftFingerprintInput = (message: {
  to: readonly string[]
  cc?: readonly string[]
  bcc?: readonly string[]
  subject: string
  body: string
  inReplyTo?: string
  references?: readonly string[]
  threadId?: string
  attachmentIds?: readonly string[]
  /** Present only on a rich draft, so a plain draft's fingerprint is unchanged. */
  html?: string
  inlineImageIds?: readonly string[]
}): string => {
  const addresses = (values: readonly string[] | undefined): string[] =>
    [...new Set((values ?? []).map((value) => value.trim().toLowerCase()))].sort()
  return JSON.stringify({
    to: addresses(message.to),
    cc: addresses(message.cc),
    bcc: addresses(message.bcc),
    subject: message.subject.trim(),
    body: message.body,
    inReplyTo: message.inReplyTo ? canonicalMessageId(message.inReplyTo) : '',
    references: (message.references ?? []).map(canonicalMessageId),
    threadId: message.threadId ?? '',
    attachmentIds: [...(message.attachmentIds ?? [])].sort(),
    ...(message.html === undefined ? {} : { html: message.html }),
    ...(message.inlineImageIds?.length ? { inlineImageIds: [...message.inlineImageIds].sort() } : {}),
  })
}
