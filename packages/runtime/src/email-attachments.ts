import type { Attachment, PrismaClient } from '@prisma/client'
import { MESSAGE_ATTACHMENT_LIMIT, MESSAGE_UPLOAD_MAX_BYTES } from '@nessie/schemas'

import type { FileService } from './files/index.js'

export type EmailAttachment = { id: string; filename: string; mime: string; bytes: Buffer }

export class EmailAttachmentError extends Error {
  constructor(readonly code: 'ATTACHMENTS_UNAVAILABLE' | 'ATTACHMENTS_TOO_LARGE') {
    super(code)
    this.name = 'EmailAttachmentError'
  }
}

/** One bounded byte reader for email; each caller supplies its own resource authority. */
export const loadEmailAttachments = async (
  deps: { prisma: PrismaClient; files: FileService },
  input: {
    organizationId: string
    attachmentIds: readonly string[]
    authorize: (attachment: Attachment) => Promise<void>
  },
): Promise<EmailAttachment[]> => {
  const ids = input.attachmentIds
  if (!ids.length) return []
  if (ids.length > MESSAGE_ATTACHMENT_LIMIT || new Set(ids).size !== ids.length) {
    throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
  }
  const rows = await deps.prisma.attachment.findMany({ where: {
    id: { in: [...ids] }, organizationId: input.organizationId, removedAt: null,
  } })
  if (rows.length !== ids.length) throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
  if (rows.reduce((sum, row) => sum + row.sizeBytes, 0n) > BigInt(MESSAGE_UPLOAD_MAX_BYTES)) {
    throw new EmailAttachmentError('ATTACHMENTS_TOO_LARGE')
  }
  // Authorize the whole selection before opening any bytes or reaching a provider.
  for (const row of rows) await input.authorize(row)
  const files: EmailAttachment[] = []
  let total = 0
  for (const id of ids) {
    const row = rows.find((candidate) => candidate.id === id)!
    const opened = await deps.files.openStream(id, input.organizationId)
    if (!opened) throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of opened.stream) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += bytes.length
      total += bytes.length
      if (total > MESSAGE_UPLOAD_MAX_BYTES) {
        opened.stream.destroy()
        throw new EmailAttachmentError('ATTACHMENTS_TOO_LARGE')
      }
      chunks.push(bytes)
    }
    if (BigInt(size) !== row.sizeBytes) throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
    files.push({ id, filename: row.filename, mime: row.mime, bytes: Buffer.concat(chunks) })
  }
  return files
}
