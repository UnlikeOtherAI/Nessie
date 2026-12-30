import { fileContentDisposition } from '@nessie/runtime'
import { replyReferencesOf, replyThreadHeaders, type ConnectedMailCalendarInvite } from '@nessie/schemas'
import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser'

import { normalizeAddress, normalizeMessageId, normalizeOutboundAddress, parseReferences } from './address.js'
import { classifyInboundEmail, type EmailClassification } from './classification.js'
import { isCalendarPart, MAX_CALENDAR_BYTES, parseCalendarInvite } from './ics.js'
import { buildSnippet, emailPlainText, htmlToText, sanitizeEmailHtml } from './sanitize-html.js'

/**
 * One MIME parser, shared by ingest and by the outbound builder's round-trip
 * assertions. Everything a message says about itself is untrusted display data:
 * SES admission uses its verified receipt envelope (see ses-events.ts).
 * Connected-provider reply scopes inspect these headers as correspondence facts;
 * a From address never establishes a human identity or grants permission.
 */

export type ParsedAttachment = {
  filename: string
  contentType: string
  content: Buffer
  contentId: string | null
  /** Inline parts are referenced by `cid:` from the HTML body. */
  inline: boolean
}

export type ParsedEmail = {
  rfcMessageId: string | null
  inReplyTo: string | null
  references: string[]
  /** What a reply's `References` header carries, each id in its sender's own spelling. */
  replyReferences: string[]
  fromAddress: string | null
  fromAddressCount: number
  fromName: string | null
  replyToAddress: string | null
  toAddresses: string[]
  ccAddresses: string[]
  subject: string
  textBody: string
  htmlBody: string | null
  blockedRemoteContent: boolean
  snippet: string
  classification: EmailClassification
  attachments: ParsedAttachment[]
  date: Date | null
  /** The first readable invitation among the attachments. */
  calendarInvite?: ConnectedMailCalendarInvite
}

const addressList = (value: AddressObject | AddressObject[] | undefined): string[] => {
  if (!value) return []
  const groups = Array.isArray(value) ? value : [value]
  const out: string[] = []
  for (const group of groups) {
    for (const entry of group.value ?? []) {
      const normalized = normalizeAddress(entry.address ?? undefined)
      if (normalized) out.push(normalized)
    }
  }
  return [...new Set(out)]
}

const firstAddressName = (value: AddressObject | AddressObject[] | undefined): string | null => {
  const groups = Array.isArray(value) ? value : value ? [value] : []
  for (const group of groups) {
    for (const entry of group.value ?? []) {
      if (entry.name && entry.name.trim().length > 0) return entry.name.trim()
    }
  }
  return null
}

export const parseInboundEmail = async (
  raw: Buffer | string,
  options: { envelopeFrom?: string | null } = {},
): Promise<ParsedEmail> => {
  const parsed: ParsedMail = await simpleParser(raw, {
    // Attachment bytes are handed to FileService; nothing is written to disk here.
    skipHtmlToText: true,
    skipTextLinks: true,
  })

  const header = (name: string): string | undefined => {
    const value: unknown = parsed.headers.get(name.toLowerCase())
    if (typeof value === 'string') return value
    // Structured headers (Content-Type, Auto-Submitted with params) arrive as
    // `{ value, params }`; only the bare value participates in classification.
    if (typeof value === 'object' && value !== null && !Array.isArray(value) && 'value' in value) {
      const inner = (value as { value: unknown }).value
      if (typeof inner === 'string') return inner
    }
    // Mailparser gives list headers structured shapes too. Classification
    // needs their header facts, rather than silently treating them as absent.
    const line = parsed.headerLines.find(entry => entry.key === name.toLowerCase())?.line
    return line === undefined ? undefined : line.slice(line.indexOf(':') + 1).trim()
  }

  const sanitized = sanitizeEmailHtml(parsed.html || null)
  const rawText = (parsed.text ?? '').trim()
  const textBody = rawText ? emailPlainText(rawText) : htmlToText(parsed.html || null)

  const attachments: ParsedAttachment[] = (parsed.attachments ?? []).map((attachment) => ({
    content: attachment.content,
    contentId: attachment.contentId ? attachment.contentId.replace(/^<|>$/g, '') : null,
    contentType: attachment.contentType || 'application/octet-stream',
    filename: attachment.filename || 'attachment',
    inline: attachment.contentDisposition === 'inline',
  }))

  const calendar = attachments.find((file) => isCalendarPart(file.contentType, file.filename)
    && file.content.byteLength <= MAX_CALENDAR_BYTES)
  const calendarInvite = calendar ? parseCalendarInvite(calendar.content.toString('utf8')) : null

  return {
    ...(calendarInvite ? { calendarInvite } : {}),
    attachments,
    blockedRemoteContent: sanitized.blockedRemoteContent,
    ccAddresses: addressList(parsed.cc),
    classification: classifyInboundEmail({
      contentType: header('content-type') ?? null,
      envelopeFrom: options.envelopeFrom ?? null,
      header,
    }),
    date: parsed.date ?? null,
    fromAddress: normalizeAddress(parsed.from?.value?.[0]?.address ?? undefined),
    fromAddressCount: parsed.headerLines.filter(line => line.key === 'from').length === 1
      ? parsed.from?.value?.length ?? 0 : 0,
    fromName: firstAddressName(parsed.from),
    htmlBody: sanitized.html || null,
    inReplyTo: normalizeMessageId(parsed.inReplyTo ?? undefined),
    references: parseReferences(
      Array.isArray(parsed.references) ? parsed.references.join(' ') : parsed.references,
    ),
    replyReferences: replyReferencesOf({
      inReplyTo: parsed.inReplyTo,
      messageId: parsed.messageId,
      references: Array.isArray(parsed.references) ? parsed.references
        : parsed.references?.trim().split(/\s+/) ?? [],
    }),
    replyToAddress: normalizeAddress(parsed.replyTo?.value?.[0]?.address ?? undefined),
    rfcMessageId: normalizeMessageId(parsed.messageId ?? undefined),
    snippet: buildSnippet(textBody),
    subject: (parsed.subject ?? '').trim() || '(no subject)',
    textBody,
    toAddresses: addressList(parsed.to),
  }
}

// ── Outbound ────────────────────────────────────────────────────────────────

export type OutboundAttachment = {
  filename: string
  contentType: string
  content: Buffer
}

/**
 * A picture the HTML part shows through a `cid:` reference. It travels inside
 * `multipart/related` beside the HTML, never as a `data:` URI (Gmail strips those).
 */
export type OutboundInlineImage = {
  /** The bare Content-ID, without angle brackets: what `cid:` names. */
  contentId: string
  filename: string
  contentType: string
  content: Buffer
}

export type OutboundEmail = {
  fromAddress: string
  fromName?: string | null
  to: string[]
  cc?: string[]
  bcc?: string[]
  subject: string
  text: string
  /** Generated by the caller and persisted before dispatch, so a retry reuses it. */
  messageId: string
  inReplyTo?: string | null
  references?: string[]
  attachments?: OutboundAttachment[]
  /** RFC 3834 loop protection for an explicitly configured automatic responder. */
  autoSubmitted?: 'auto-replied'
  /** The same message as HTML, sent beside `text` as its alternative. */
  html?: string
  /** Pictures `html` references by `cid:`; requires `html`. */
  inlineImages?: OutboundInlineImage[]
  replyTo?: string | null
  /**
   * RFC 2369 and RFC 8058: where a mail app's own "unsubscribe" leads. `url`
   * must take a POST with no session, and `mailto` is the address a mail app
   * without one-click writes to.
   */
  listUnsubscribe?: { url: string; mailto?: string | null }
  /** When the message was written; the same date makes the same bytes twice. */
  date?: Date
  /**
   * Write the blind recipients into the headers. Only for the sender's own copy
   * in their Sent folder, which is where a mail app shows them.
   */
  showBcc?: true
}

const encodeHeaderValue = (value: string): string => {
  // RFC 2047 only when needed: a printable-ASCII subject stays readable in the
  // raw MIME, which is what an operator reads when debugging a delivery.
  if (/^[\x20-\x7E]*$/.test(value)) return value
  return `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`
}

const assertHeaderSafe = (label: string, value: string): void => {
  if (/[\r\n]/.test(value)) throw new Error(`${label} cannot contain a line break`)
}

/** Outbound envelope values are bare normalized addresses, never display headers. */
const outboundAddress = (label: string, value: string): string => {
  assertHeaderSafe(label, value)
  const normalized = normalizeOutboundAddress(value)
  if (!normalized) {
    throw new Error(`${label} must be a bare email address`)
  }
  return normalized
}

const outboundMessageId = (label: string, value: string): string => {
  assertHeaderSafe(label, value)
  const normalized = normalizeMessageId(value)
  if (!normalized) throw new Error(`${label} must not be empty`)
  return normalized
}

/** Another sender's id keeps its spelling: the mail systems that match it compare it exactly. */
const quotedMessageId = (label: string, value: string): string => {
  assertHeaderSafe(label, value)
  const bare = value.trim().replace(/^<+/, '').replace(/>+$/, '').trim()
  if (!bare || /[<>\s]/.test(bare)) throw new Error(`${label} is not a message id`)
  return bare
}

const RFC5322_SPECIALS = /[()<>@,;:\\".[\]]/

const formatFrom = (address: string, name?: string | null): string => {
  if (!name || name.trim().length === 0) return address
  assertHeaderSafe('From name', name)
  const trimmed = name.trim()
  if (!/^[\x20-\x7E]*$/.test(trimmed)) return `${encodeHeaderValue(trimmed)} <${address}>`
  const display = RFC5322_SPECIALS.test(trimmed)
    ? `"${trimmed.replace(/([\\"])/g, '\\$1')}"`
    : trimmed
  return `${display} <${address}>`
}

const foldBase64 = (value: string): string => (value.match(/.{1,76}/g) ?? []).join('\r\n')

/**
 * Build the raw MIME for an outbound message.
 *
 * `Message-ID` is supplied by the caller rather than generated here: it is
 * persisted with the queued row *before* dispatch, so a retry after an
 * ambiguous SES call reuses the same id instead of minting a second identity
 * for one message.
 */
export const buildOutboundMime = (email: OutboundEmail): string => {
  const fromAddress = outboundAddress('From', email.fromAddress)
  const to = email.to.map((address) => outboundAddress('To', address))
  const cc = (email.cc ?? []).map((address) => outboundAddress('Cc', address))
  const bcc = (email.bcc ?? []).map((address) => outboundAddress('Bcc', address))
  if (to.length === 0) throw new Error('At least one recipient is required')
  const messageId = outboundMessageId('Message-ID', email.messageId)
  const thread = replyThreadHeaders(email)
  const inReplyTo = thread.inReplyTo ? quotedMessageId('In-Reply-To', thread.inReplyTo) : null
  const references = (thread.references ?? []).map((value) => quotedMessageId('References', value))
  assertHeaderSafe('Subject', email.subject)
  const boundary = `----nessie-${messageId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 24)}`
  const headers: string[] = [
    `From: ${formatFrom(fromAddress, email.fromName)}`,
    `To: ${to.join(', ')}`,
  ]
  if (cc.length) headers.push(`Cc: ${cc.join(', ')}`)
  if (email.showBcc && bcc.length) headers.push(`Bcc: ${bcc.join(', ')}`)
  // Bcc is otherwise deliberately NOT written into the MIME: SES takes blind recipients
  // from the API destination, and a Bcc header would disclose them to everyone.
  headers.push(`Subject: ${encodeHeaderValue(email.subject)}`)
  headers.push(`Message-ID: <${messageId}>`)
  headers.push(`Date: ${(email.date ?? new Date()).toUTCString()}`)
  if (email.autoSubmitted === 'auto-replied') headers.push('Auto-Submitted: auto-replied')
  headers.push('MIME-Version: 1.0')
  if (inReplyTo) headers.push(`In-Reply-To: <${inReplyTo}>`)
  if (references.length) {
    headers.push(`References: ${references.map((id) => `<${id}>`).join(' ')}`)
  }

  if (email.replyTo) headers.push(`Reply-To: ${outboundAddress('Reply-To', email.replyTo)}`)
  if (email.listUnsubscribe) {
    const { mailto, url } = email.listUnsubscribe
    assertHeaderSafe('List-Unsubscribe', url)
    if (!/^https?:\/\/[^\s<>]+$/i.test(url)) throw new Error('List-Unsubscribe must be an http(s) address')
    const targets = [`<${url}>`]
    if (mailto) targets.push(`<mailto:${outboundAddress('List-Unsubscribe mailto', mailto)}?subject=unsubscribe>`)
    headers.push(`List-Unsubscribe: ${targets.join(', ')}`)
    headers.push('List-Unsubscribe-Post: List-Unsubscribe=One-Click')
  }

  const base64Part = (contentType: string, body: string): string[] => [
    `Content-Type: ${contentType}; charset=UTF-8`,
    'Content-Transfer-Encoding: base64',
    '',
    foldBase64(Buffer.from(body, 'utf8').toString('base64')),
  ]
  // A reader that shows HTML takes the last alternative it understands, so the text goes first.
  const alternativeBoundary = `${boundary}-alt`
  const alternativeType = `multipart/alternative; boundary="${alternativeBoundary}"`
  const alternative = email.html === undefined ? null : [
    `--${alternativeBoundary}`,
    ...base64Part('text/plain', email.text),
    `--${alternativeBoundary}`,
    ...base64Part('text/html', email.html),
    `--${alternativeBoundary}--`,
    '',
  ]
  const inlineImages = email.inlineImages ?? []
  if (inlineImages.length && !alternative) throw new Error('Inline images need an HTML part')
  // RFC 2387: the HTML and the pictures it names by Content-ID are one related
  // whole, so the alternative sits inside multipart/related with the pictures.
  const relatedBoundary = `${boundary}-rel`
  const content: { type: string; lines: string[] } | null = !alternative ? null
    : inlineImages.length === 0 ? { type: alternativeType, lines: alternative }
      : {
        type: `multipart/related; type="multipart/alternative"; boundary="${relatedBoundary}"`,
        lines: [
          `--${relatedBoundary}`, `Content-Type: ${alternativeType}`, '', ...alternative,
          ...inlineImages.flatMap((image) => {
            assertHeaderSafe('Inline image filename', image.filename)
            assertHeaderSafe('Inline image content type', image.contentType)
            if (!/^[^\s<>"@]+@[^\s<>"@]+$/.test(image.contentId)) throw new Error('Inline image Content-ID is invalid')
            return [
              `--${relatedBoundary}`,
              `Content-Type: ${image.contentType}`,
              'Content-Transfer-Encoding: base64',
              `Content-ID: <${image.contentId}>`,
              `Content-Disposition: ${fileContentDisposition('inline', image.filename)}`,
              '',
              foldBase64(image.content.toString('base64')),
            ]
          }),
          `--${relatedBoundary}--`, '',
        ],
      }

  const attachments = email.attachments ?? []
  if (attachments.length === 0) {
    if (content) {
      headers.push(`Content-Type: ${content.type}`)
      return `${headers.join('\r\n')}\r\n\r\n${content.lines.join('\r\n')}`
    }
    headers.push('Content-Type: text/plain; charset=UTF-8')
    headers.push('Content-Transfer-Encoding: base64')
    return `${headers.join('\r\n')}\r\n\r\n${foldBase64(Buffer.from(email.text, 'utf8').toString('base64'))}\r\n`
  }

  headers.push(`Content-Type: multipart/mixed; boundary="${boundary}"`)
  const parts: string[] = content
    ? [`--${boundary}`, `Content-Type: ${content.type}`, '', ...content.lines]
    : [`--${boundary}`, ...base64Part('text/plain', email.text)]
  for (const attachment of attachments) {
    assertHeaderSafe('Attachment filename', attachment.filename)
    assertHeaderSafe('Attachment content type', attachment.contentType)
    parts.push(
      `--${boundary}`,
      `Content-Type: ${attachment.contentType}`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: ${fileContentDisposition('attachment', attachment.filename)}`,
      '',
      foldBase64(attachment.content.toString('base64')),
    )
  }

  // Validate blind recipients even though they are deliberately omitted from headers.
  void bcc
  parts.push(`--${boundary}--`, '')

  return `${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}`
}

/** Reply subject derivation — `Re:` is not stacked. */
export const replySubject = (subject: string): string =>
  /^re:/i.test(subject.trim()) ? subject.trim() : `Re: ${subject.trim()}`
