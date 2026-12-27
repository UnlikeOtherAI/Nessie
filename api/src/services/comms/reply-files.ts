import type { PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import { MESSAGE_UPLOAD_MAX_BYTES, type AuthorizedActionContext } from '@nessie/schemas'
import type { CommsReplyFile } from '@nessie/team-admin'

/*
 * The files a person sends with a Clients reply (docs/plans/2026-09-28-comms/
 * inbox.md §5): their own finished uploads from `POST /api/v1/knowledge/uploads`, read
 * through the one FileService so the provider can be handed the bytes. Which
 * of them may still be sent is decided again inside the send claim, which
 * links each one to the reply; this only gathers them.
 */

export class CommsReplyFilesError extends Error {
  constructor(readonly code: 'ATTACHMENTS_UNAVAILABLE' | 'ATTACHMENTS_TOO_LARGE') {
    super(code)
    this.name = 'CommsReplyFilesError'
  }
}

const readAll = async (stream: AsyncIterable<Buffer | string>, maxBytes: number): Promise<Buffer | null> => {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of stream) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
    size += buffer.byteLength
    if (size > maxBytes) return null
    chunks.push(buffer)
  }
  return Buffer.concat(chunks)
}

/**
 * The uploads, in the order the person attached them. Every one must be the
 * person's own upload in this team, and together they must fit in one
 * email's worth of files (`MESSAGE_UPLOAD_MAX_BYTES`), which is also what one
 * upload may be.
 */
export const loadCommsReplyFiles = async (
  deps: { prisma: PrismaClient; fileService: FileService },
  actor: AuthorizedActionContext,
  attachmentIds: readonly string[],
): Promise<CommsReplyFile[]> => {
  if (attachmentIds.length === 0) return []
  const organizationId = actor.tenant.organizationId
  const rows = await deps.prisma.attachment.findMany({
    where: { id: { in: [...attachmentIds] }, organizationId, uploaderId: actor.actor.actorId },
    select: { id: true, mime: true, filename: true, sizeBytes: true },
  })
  if (rows.length !== attachmentIds.length) throw new CommsReplyFilesError('ATTACHMENTS_UNAVAILABLE')
  // A person can belong to multiple teams in the same organisation. Check the
  // original storage scope before opening any bytes, including on a retry.
  const teamId = actor.tenant.teamId
  if (!teamId) throw new CommsReplyFilesError('ATTACHMENTS_UNAVAILABLE')
  const receipts = await deps.prisma.storageUsageEvent.findMany({
    where: { organizationId, teamId, operation: 'store', attachmentId: { in: [...attachmentIds] } },
    select: { attachmentId: true },
  })
  const local = new Set(receipts.map(row => row.attachmentId))
  if (rows.some(row => !local.has(row.id))) throw new CommsReplyFilesError('ATTACHMENTS_UNAVAILABLE')
  const total = rows.reduce((sum, row) => sum + Number(row.sizeBytes), 0)
  if (total > MESSAGE_UPLOAD_MAX_BYTES) throw new CommsReplyFilesError('ATTACHMENTS_TOO_LARGE')
  const byId = new Map(rows.map((row) => [row.id, row]))
  const files: CommsReplyFile[] = []
  for (const id of attachmentIds) {
    const row = byId.get(id)!
    const opened = await deps.fileService.openStream(id, organizationId)
    const bytes = opened ? await readAll(opened.stream, MESSAGE_UPLOAD_MAX_BYTES) : null
    if (!bytes) throw new CommsReplyFilesError('ATTACHMENTS_UNAVAILABLE')
    files.push({ id, mime: row.mime, filename: row.filename, bytes })
  }
  return files
}
