import { GMAIL_API_BASE, requestJson, type FetchLike } from '../http.js'
import { getGmailAttachment } from './read.js'
import { isExternalReadableMessage, isTeamMailMessage, type GmailExternalRead } from './mail-surface.js'
import { gmailMimeParts } from './mime-parts.js'
import { GMAIL_MAX_ATTACHMENTS } from './part-limits.js'

type Part = {
  filename?: string
  mimeType?: string
  body?: { data?: string; size?: number; attachmentId?: string }
  parts?: Part[]
}

/** Resolve the same ordered file listing as the reader, including inline data.
 * A caller cannot use one thread's doorway to fetch another message's file. */
export const readGmailMailAttachment = async (
  fetch: FetchLike,
  accessToken: string,
  input: {
    threadId: string
    messageId: string
    attachmentIndex: number
    maxBytes: number
    sharedHistory?: boolean
    externalReader?: GmailExternalRead
  },
): Promise<{ content: Buffer; filename: string; contentType: string } | null> => {
  const signal = input.externalReader?.signal
  const { body } = await requestJson(fetch, 'messages.get',
    `${GMAIL_API_BASE}/messages/${encodeURIComponent(input.messageId)}?format=full`,
    {
      headers: { authorization: `Bearer ${accessToken}` },
      maxResponseBytes: Math.ceil(input.maxBytes / 3) * 4 + 1024 * 1024,
      ...(signal ? { signal } : {}),
    })
  const message = body as { id?: string; threadId?: string; payload?: Part }
  if (input.sharedHistory && !isTeamMailMessage(message)) return null
  if (input.externalReader && !isExternalReadableMessage(message)) return null
  if (message.id !== input.messageId || message.threadId !== input.threadId) return null
  const files = [...gmailMimeParts(message.payload)].filter((part) => part.filename
    && (typeof part.body?.attachmentId === 'string' || typeof part.body?.data === 'string'))
    .slice(0, GMAIL_MAX_ATTACHMENTS)
  const part = files[input.attachmentIndex]
  if (!part?.filename || !part.body) return null
  if (typeof part.body.size === 'number' && part.body.size > input.maxBytes) {
    throw new Error('[comms-google] attachment exceeds read limit')
  }
  const content = typeof part.body.data === 'string' ? Buffer.from(part.body.data, 'base64url')
    : await getGmailAttachment(fetch, accessToken, {
      messageId: input.messageId,
      attachmentId: part.body.attachmentId!,
      maxBytes: input.maxBytes,
      ...(signal ? { signal } : {}),
    })
  if (content.byteLength > input.maxBytes) throw new Error('[comms-google] attachment exceeds read limit')
  return { content, filename: part.filename.slice(0, 500), contentType: part.mimeType || 'application/octet-stream' }
}
