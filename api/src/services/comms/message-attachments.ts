import type { Attachment, PrismaClient } from '@prisma/client'
import {
  CommsStoredAttachmentsSchema,
  type CommsMessageAttachment,
  type CommsStoredAttachment,
} from '@nessie/schemas'

/*
 * A Clients message's attachments as the reader draws them
 * (docs/plans/2026-09-28-comms/inbox.md §4): each stored entry in order, a
 * file Nessie holds with its name, type, size and the ordinary attachment
 * routes' paths, and an entry it holds no bytes for as its kind — with
 * whether its download is still coming or was given up on.
 */

type StoredFile = Pick<Attachment, 'id' | 'commsMessageId' | 'filename' | 'mime' | 'sizeBytes'
  | 'width' | 'height' | 'thumbnailKey' | 'thumbnailWidth' | 'thumbnailHeight'>

/** The stored summary, read leniently: a row that does not parse shows no attachments rather than failing a page. */
export const storedCommsAttachments = (summary: unknown): CommsStoredAttachment[] => {
  if (summary === null || summary === undefined) return []
  const parsed = CommsStoredAttachmentsSchema.safeParse(summary)
  return parsed.success ? parsed.data : []
}

const positive = (value: number | null): number | null => value !== null && value > 0 ? value : null

const fileEntry = (entry: CommsStoredAttachment, file: StoredFile): CommsMessageAttachment => ({
  kind: entry.kind,
  id: file.id,
  name: file.filename,
  contentType: file.mime,
  sizeBytes: file.sizeBytes.toString(),
  downloadUrl: `/api/attachments/${file.id}`,
  thumbnailUrl: file.thumbnailKey ? `/api/attachments/${file.id}/thumbnail` : null,
  // The preview's own geometry when there is one, so the box is reserved at the painted size.
  width: positive(file.thumbnailKey ? file.thumbnailWidth : file.width),
  height: positive(file.thumbnailKey ? file.thumbnailHeight : file.height),
  fetch: null,
})

const kindEntry = (entry: CommsStoredAttachment): CommsMessageAttachment => ({
  kind: entry.kind, id: null, name: null, contentType: null, sizeBytes: null,
  downloadUrl: null, thumbnailUrl: null, width: null, height: null, fetch: entry.fetch ?? null,
})

/** Every page message's attachments, in one read of the files they hold. */
export const loadCommsMessageAttachments = async (
  prisma: PrismaClient,
  organizationId: string,
  messages: ReadonlyArray<{ id: string; attachmentSummary: unknown }>,
): Promise<Map<string, CommsMessageAttachment[]>> => {
  const summaries = new Map(messages.map((message) => [message.id, storedCommsAttachments(message.attachmentSummary)]))
  const holding = [...summaries].filter(([, entries]) => entries.some((entry) => entry.attachmentId))
    .map(([id]) => id)
  const files = holding.length === 0 ? [] : await prisma.attachment.findMany({
    where: { organizationId, commsMessageId: { in: holding } },
    select: {
      id: true, commsMessageId: true, filename: true, mime: true, sizeBytes: true, width: true, height: true,
      thumbnailKey: true, thumbnailWidth: true, thumbnailHeight: true,
    },
  })
  const byId = new Map(files.map((file) => [file.id, file]))
  return new Map([...summaries].map(([messageId, entries]) => [messageId, entries.map((entry) => {
    const file = entry.attachmentId ? byId.get(entry.attachmentId) : undefined
    // A file is only ever shown on the message it is linked to.
    return file && file.commsMessageId === messageId ? fileEntry(entry, file) : kindEntry(entry)
  })]))
}
