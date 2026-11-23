import { createHash } from 'node:crypto'
import { htmlToText } from '@nessie/agent-mail'
import { openOpaqueCursor, sealOpaqueCursor } from '@nessie/runtime'
import type { ConnectedMailConversation } from '@nessie/schemas'
import { z } from 'zod'

export class MailReadBusy extends Error {}

const cursorEnvelope = z.object({
  binding: z.string(), expires: z.number().int(), page: z.string().min(1).max(2000),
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

/** Allocate the detail budget newest first. Return the selected messages in chronological order. */
export const projectMailThread = (thread: ConnectedMailConversation) => {
  const messages = []
  let bytes = 0
  for (const message of thread.messages.slice(-20).reverse()) {
    const plain = message.bodyFormat === 'html' ? htmlToText(message.body) : message.body
    const body = plain.slice(0, 6_000)
    const attachments = message.attachments.slice(0, 10).map(({ filename, sizeBytes }) =>
      ({ filename: filename.slice(0, 160), sizeBytes }))
    const item = {
      sender: message.from, date: message.receivedAt, subject: message.subject, body,
      to: message.to.slice(0, 8).map(address => address.slice(0, 320)),
      cc: message.cc.slice(0, 8).map(address => address.slice(0, 320)),
      recipientsTruncated: message.to.length > 8 || message.cc.length > 8
        || [...message.to, ...message.cc].some(address => address.length > 320),
      bodyTruncated: body.length < plain.length, attachments,
      attachmentsTruncated: attachments.length < message.attachments.length,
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
