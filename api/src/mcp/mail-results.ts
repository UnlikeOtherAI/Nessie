import { createHash } from 'node:crypto'
import { htmlToText } from '@nessie/agent-mail'
import { openOpaqueCursor, sealOpaqueCursor } from '@nessie/runtime'
import type { ConnectedMailConversation } from '@nessie/schemas'
import { z } from 'zod'

import { mailReplyAddress } from './mail-reply.js'

export class MailReadBusy extends Error {}

const cursorEnvelope = z.object({
  binding: z.string(), expires: z.number().int(), page: z.string().min(1).max(8000),
}).strict()

const attachmentEnvelope = z.object({
  binding: z.string(),
  expires: z.number().int(),
  threadId: z.string().min(1).max(2000),
  messageId: z.string().min(1).max(500),
  attachmentIndex: z.number().int().min(0).max(99),
  folder: z.string().nullable(),
}).strict()

export const mailCursorBinding = (parts: readonly (string | boolean | null)[]): string =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex')

const codec = (secret: string) => ({ prefix: 'mc1.', keyPurpose: 'nessie:mcp:mail:cursor:v1', secret })
export const nextMailCursor = (secret: string, binding: string, page: string): string =>
  sealOpaqueCursor(codec(secret), cursorEnvelope.parse({ binding, expires: Date.now() + 15 * 60_000, page }))

export const resumeMailCursor = (secret: string, binding: string, cursor: string): string | null => {
  try {
    const envelope = cursorEnvelope.parse(openOpaqueCursor(codec(secret), cursor))
    return envelope.binding === binding && envelope.expires > Date.now() ? envelope.page : null
  } catch {
    return null
  }
}

const attachmentCodec = (secret: string) => ({
  prefix: 'ma1.',
  keyPurpose: 'nessie:mcp:mail:attachment:v1',
  secret,
})

export const sealMailAttachmentRef = (
  secret: string,
  binding: string,
  target: { threadId: string; messageId: string; attachmentIndex: number; folder: string | null },
): string => sealOpaqueCursor(attachmentCodec(secret), attachmentEnvelope.parse({
  binding,
  expires: Date.now() + 15 * 60_000,
  threadId: target.threadId,
  messageId: target.messageId,
  attachmentIndex: target.attachmentIndex,
  folder: target.folder,
}))

export const openMailAttachmentRef = (
  secret: string,
  binding: string,
  token: string,
): { threadId: string; messageId: string; attachmentIndex: number; folder: string | null } | null => {
  try {
    const parsed = attachmentEnvelope.parse(openOpaqueCursor(attachmentCodec(secret), token))
    if (parsed.binding !== binding || parsed.expires <= Date.now()) return null
    return {
      threadId: parsed.threadId,
      messageId: parsed.messageId,
      attachmentIndex: parsed.attachmentIndex,
      folder: parsed.folder,
    }
  } catch {
    return null
  }
}

export type ProjectMailThreadOptions = {
  secret?: string
  attachmentBinding?: string
  threadId?: string
  folder?: string
  /** The mailbox's own address, to name where a reply to each message goes. */
  ownAddress?: string
}

/** Allocate the detail budget newest first. Return the selected messages in chronological order. */
export const projectMailThread = (thread: ConnectedMailConversation, options: ProjectMailThreadOptions = {}) => {
  const messages = []
  let bytes = 0
  for (const message of thread.messages.slice(-20).reverse()) {
    const plain = message.bodyFormat === 'html' ? htmlToText(message.body) : message.body
    const body = plain.slice(0, 6_000)
    const canSignRef = Boolean(options.secret && options.attachmentBinding && options.threadId)
    const attachments = message.attachments.slice(0, 10).map((att, index) => ({
      index,
      filename: att.filename.slice(0, 160),
      contentType: att.contentType,
      sizeBytes: att.sizeBytes,
      ...(att.partId ? { partId: att.partId } : {}),
      ...(canSignRef
        ? {
          attachmentRef: sealMailAttachmentRef(options.secret!, options.attachmentBinding!, {
            threadId: options.threadId!,
            messageId: message.id,
            attachmentIndex: index,
            folder: options.folder ?? null,
          }),
        }
        : {}),
    }))
    const item = {
      messageId: message.id,
      rfcMessageId: message.messageId ?? null,
      inReplyTo: message.inReplyTo ?? null,
      sender: message.from,
      ...(options.ownAddress ? { replyTo: mailReplyAddress(message, options.ownAddress) } : {}),
      date: message.receivedAt,
      subject: message.subject,
      body,
      to: message.to.slice(0, 8).map(address => address.slice(0, 320)),
      cc: message.cc.slice(0, 8).map(address => address.slice(0, 320)),
      recipientsTruncated: message.to.length > 8 || message.cc.length > 8
        || [...message.to, ...message.cc].some(address => address.length > 320),
      bodyTruncated: body.length < plain.length,
      attachments,
      attachmentsTruncated: attachments.length < message.attachments.length,
      ...(message.calendarInvite ? { calendarInvite: message.calendarInvite } : {}),
      ...(message.deliveryReport ? { deliveryReport: message.deliveryReport } : {}),
    }
    if (!messages.length && Buffer.byteLength(JSON.stringify(item, null, 2)) > 70_000) {
      item.body = body.slice(0, 1_000)
      item.bodyTruncated = item.body.length < plain.length
    }
    const cost = Buffer.byteLength(JSON.stringify(item, null, 2)) + 128
    if (bytes + cost > 72_000) break
    bytes += cost
    messages.push(item)
  }
  return { messages: messages.reverse(),
    earlierMessagesMayExist: thread.earlierMessagesMayExist || messages.length < thread.messages.length }
}
