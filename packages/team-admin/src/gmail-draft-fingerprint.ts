import { createHash } from 'node:crypto'

import { sanitizeComposedEmailHtml } from '@nessie/agent-mail'
import {
  canonicalDraftFingerprintInput,
  attachmentFingerprint,
  type GmailDraftContent,
  type OutboundInlineImage,
  type OutboundMessage,
} from '@nessie/comms-google'

const inlineImageIds = (images: readonly OutboundInlineImage[] | undefined): string[] =>
  (images ?? []).map((image) => createHash('sha256')
    .update(JSON.stringify([image.cid, image.contentType, image.content.length]))
    .update('\0').update(image.content).digest('hex'))

export const fingerprintDraft = (input: {
  to: readonly string[]
  cc?: readonly string[]
  bcc?: readonly string[]
  subject: string
  body: string
  inReplyTo?: string
  references?: readonly string[]
  threadId?: string
  attachmentIds?: readonly string[]
  /** Rich drafts only; a plain draft's fingerprint has neither. */
  html?: string
  inlineImageIds?: readonly string[]
}): string =>
  createHash('sha256')
    .update(canonicalDraftFingerprintInput(input))
    .digest('hex')

export const fingerprintOf = (draft: GmailDraftContent): string =>
  fingerprintDraft({
    to: draft.to,
    cc: draft.cc,
    bcc: draft.bcc,
    subject: draft.subject,
    body: draft.body,
    inReplyTo: draft.inReplyTo,
    references: draft.references,
    threadId: draft.threadId,
    attachmentIds: draft.attachments.map((attachment) => attachment.fingerprint
      ?? `${attachment.filename}:${attachment.sizeBytes}`),
    html: draft.html,
    inlineImageIds: inlineImageIds(draft.inlineImages),
  })

export const fingerprintMessage = (message: OutboundMessage, threadId?: string): string =>
  fingerprintDraft({
    to: message.to,
    cc: message.cc,
    bcc: message.bcc,
    subject: message.subject,
    body: message.body,
    inReplyTo: message.inReplyTo,
    references: message.references,
    threadId,
    attachmentIds: (message.attachments ?? []).map(attachmentFingerprint),
    // The MIME builder sanitizes `html`, so hash what Gmail will hand back.
    html: message.html === undefined ? undefined : sanitizeComposedEmailHtml(message.html),
    inlineImageIds: inlineImageIds(message.inlineImages),
  })

export const bindAutomaticReplyHtml = (fingerprint: string, html?: string): string =>
  html ? createHash('sha256').update(JSON.stringify([fingerprint, html])).digest('hex') : fingerprint

/**
 * Plain drafts are sendable as read. An HTML draft is sendable only while it is
 * byte for byte the rich draft Nessie wrote; any other markup stays in Gmail.
 */
export const isSendableDraft = (draft: GmailDraftContent, expected: string): boolean =>
  draft.editable || (draft.hasPlainTextBody && draft.html !== undefined && fingerprintOf(draft) === expected)
