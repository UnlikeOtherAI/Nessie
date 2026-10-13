import { createHash } from 'node:crypto'
import { MESSAGE_ATTACHMENT_LIMIT, MESSAGE_UPLOAD_MAX_BYTES } from '@nessie/schemas'

import { GMAIL_API_BASE, requestJson, type FetchLike } from '../http.js'
import { gmailMimeParts } from './mime-parts.js'
import type { OutboundAttachment } from './mime-build.js'

export type DraftAttachmentPart = {
  filename?: unknown; mimeType?: unknown
  body?: { data?: unknown; size?: unknown; attachmentId?: unknown }
  parts?: DraftAttachmentPart[]
}

export const attachmentFingerprint = (file: OutboundAttachment): string =>
  `${file.filename}:${file.content.length}:${file.mimeType}:${createHash('sha256').update(file.content).digest('hex')}`

/** Capture the complete file bytes so approval and dispatch judge the same immutable content. */
export const captureDraftAttachments = async (
  fetchImpl: FetchLike,
  accessToken: string,
  messageId: string,
  root: DraftAttachmentPart | undefined,
): Promise<OutboundAttachment[]> => {
  const parts = [...gmailMimeParts(root)].filter((part) => typeof part.filename === 'string' && part.filename.length > 0)
  if (parts.length > MESSAGE_ATTACHMENT_LIMIT) throw new Error('Too many email attachments')
  if (parts.reduce((sum, part) => sum + (typeof part.body?.size === 'number' ? part.body.size : 0), 0)
    > MESSAGE_UPLOAD_MAX_BYTES) {
    throw new Error('Email attachments are too large')
  }
  const files: OutboundAttachment[] = []
  let total = 0
  for (const part of parts) {
    let data = part.body?.data
    if (typeof data !== 'string' && typeof part.body?.attachmentId === 'string') {
      const response = await requestJson(fetchImpl, 'drafts.attachment',
        `${GMAIL_API_BASE}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(part.body.attachmentId)}`,
        { headers: { authorization: `Bearer ${accessToken}` } })
      data = (response.body as { data?: string }).data
    }
    if (typeof data !== 'string') throw new Error('Email attachment is unavailable')
    const content = Buffer.from(data, 'base64url')
    total += content.length
    if (total > MESSAGE_UPLOAD_MAX_BYTES) throw new Error('Email attachments are too large')
    if (content.length !== part.body?.size) throw new Error('Email attachment is incomplete')
    files.push({ filename: String(part.filename), mimeType: typeof part.mimeType === 'string'
      ? part.mimeType : 'application/octet-stream', content })
  }
  return files
}

/** Edits keep provider-owned files; adding the same staged file twice is an idempotent append. */
export const appendDraftAttachments = (existing: OutboundAttachment[], added: OutboundAttachment[] = []) => {
  const files = new Map(existing.map((file) => [attachmentFingerprint(file), file]))
  for (const file of added) files.set(attachmentFingerprint(file), file)
  if (files.size > MESSAGE_ATTACHMENT_LIMIT
    || [...files.values()].reduce((sum, file) => sum + file.content.length, 0) > MESSAGE_UPLOAD_MAX_BYTES) {
    throw new Error('Email attachments are too large or too numerous')
  }
  return [...files.values()]
}
