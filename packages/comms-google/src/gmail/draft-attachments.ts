import { createHash } from 'node:crypto'
import { MESSAGE_ATTACHMENT_LIMIT, MESSAGE_UPLOAD_MAX_BYTES } from '@nessie/schemas'
import { parseInboundEmail } from '@nessie/agent-mail'

import { GMAIL_API_BASE, requestJson, type FetchLike } from '../http.js'
import type { OutboundAttachment } from './mime-build.js'

export type DraftAttachmentPart = {
  filename?: unknown; mimeType?: unknown
  body?: { data?: unknown; size?: unknown; attachmentId?: unknown }
  parts?: DraftAttachmentPart[]
}

/** An attached email is one file, not a second body or a second set of draft files. */
export function* draftMimeParts(root: DraftAttachmentPart | undefined): Generator<DraftAttachmentPart> {
  const pending = root ? [root] : []
  const seen = new Set<DraftAttachmentPart>()
  while (pending.length) {
    const part = pending.pop()!
    if (seen.has(part)) throw new Error('Gmail returned cyclic draft MIME')
    seen.add(part)
    yield part
    if (typeof part.filename === 'string' && part.filename.length) continue
    if (Array.isArray(part.parts)) {
      for (let index = part.parts.length - 1; index >= 0; index -= 1) pending.push(part.parts[index]!)
    }
  }
}

export const attachmentFingerprint = (file: OutboundAttachment): string =>
  createHash('sha256').update(JSON.stringify([file.filename, file.mimeType, file.content.length]))
    .update('\0').update(file.content).digest('hex')

/** Capture the complete file bytes so approval and dispatch judge the same immutable content. */
export const captureDraftAttachments = async (
  fetchImpl: FetchLike,
  accessToken: string,
  messageId: string,
  draftId: string,
  root: DraftAttachmentPart | undefined,
): Promise<OutboundAttachment[]> => {
  const parts = [...draftMimeParts(root)].filter((part) => typeof part.filename === 'string' && part.filename.length > 0)
  if (parts.length > MESSAGE_ATTACHMENT_LIMIT) throw new Error('Too many email attachments')
  if (parts.reduce((sum, part) => sum + (typeof part.body?.size === 'number' ? part.body.size : 0), 0)
    > MESSAGE_UPLOAD_MAX_BYTES) {
    throw new Error('Email attachments are too large')
  }
  const files: OutboundAttachment[] = []
  // messages.attachments.get excludes gmail.compose. A raw draft is available
  // under the existing compose grant and captures all parts in one response.
  if (parts.some((part) => typeof part.body?.data !== 'string')) {
    const response = await requestJson(fetchImpl, 'drafts.raw',
      `${GMAIL_API_BASE}/drafts/${encodeURIComponent(draftId)}?format=raw`,
      { headers: { authorization: `Bearer ${accessToken}` } })
    const captured = response.body as { message?: { id?: string; raw?: string } }
    if (captured.message?.id !== messageId || typeof captured.message.raw !== 'string') {
      throw new Error('Gmail draft changed during attachment capture')
    }
    if (captured.message.raw.length > 48 * 1024 * 1024) throw new Error('Email attachments are too large')
    const parsed = await parseInboundEmail(Buffer.from(captured.message.raw, 'base64url'))
    if (parsed.attachments.length !== parts.length) throw new Error('Email attachment is incomplete')
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index]!
      const file = parsed.attachments[index]!
      if (file.filename !== part.filename || file.content.length !== part.body?.size
        || file.contentType !== part.mimeType) throw new Error('Email attachment is incomplete')
      files.push({ filename: file.filename, mimeType: file.contentType, content: file.content })
    }
    if (files.reduce((sum, file) => sum + file.content.length, 0) > MESSAGE_UPLOAD_MAX_BYTES) {
      throw new Error('Email attachments are too large')
    }
    return files
  }
  let total = 0
  for (const part of parts) {
    const data = part.body?.data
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
