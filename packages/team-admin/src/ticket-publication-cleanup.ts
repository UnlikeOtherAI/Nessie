import { Prisma, type PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import { z } from 'zod'

import { publishTicketPublicationStatus, type TicketPublicationRealtime } from './ticket-publication-realtime.js'
import { reconcilePostedTicketPublications } from './ticket-publication-reconcile.js'

const InventorySchema = z.array(z.object({ attachmentId: z.string().uuid() }).passthrough()).max(6)

/** Never delete originals or copies after a comment may have reached its readers. */
export const discardTicketCommentPublication = async (
  prisma: PrismaClient, fileService: FileService,
  input: { organizationId: string; teamId: string; publicationId: string },
): Promise<boolean> => {
  const row = await prisma.ticketCommentPublication.findFirst({
    where: { id: input.publicationId, organizationId: input.organizationId, teamId: input.teamId },
  })
  if (!row || !['staging', 'staged', 'uploading', 'discarded'].includes(row.state)) return false
  const claimed = await prisma.ticketCommentPublication.updateMany({
    where: { id: row.id, organizationId: input.organizationId, teamId: input.teamId,
      state: { in: ['staging', 'staged', 'uploading', 'discarded'] } }, data: { state: 'discarded' },
  })
  if (claimed.count !== 1) return false
  // Copy admission can append while the initial read is in flight. Claim
  // first so no new copy can register, then read the final inventory rather
  // than clearing a stale snapshot and orphaning accounted bytes.
  const final = await prisma.ticketCommentPublication.findFirst({
    where: { id: row.id, organizationId: input.organizationId, teamId: input.teamId, state: 'discarded' },
    select: { files: true },
  })
  const inventory = InventorySchema.safeParse(final?.files)
  if (!inventory.success) return false
  for (const file of inventory.data) {
    // An already-linked published copy is never cleanup's property, even if
    // older/corrupt state incorrectly left its lifecycle row as staged.
    const copy = await prisma.attachment.findFirst({ where: { id: file.attachmentId,
      organizationId: row.organizationId, uploaderId: null, executorCommandId: null,
      taskId: null, taskCommentId: null, messageId: null, knowledgePageId: null, emailMessageId: null },
      select: { id: true } })
    if (!copy) continue
    await fileService.delete(copy.id, row.organizationId, {
      organizationId: row.organizationId, teamId: row.teamId, projectId: row.projectId,
      actorId: row.agentId, actorType: 'agent', userId: null, agentId: row.agentId,
      runId: row.runId, taskId: row.taskId,
    }, { projectId: row.projectId, teamId: row.teamId })
  }
  await prisma.ticketCommentPublication.updateMany({
    where: { id: row.id, organizationId: input.organizationId, teamId: input.teamId, state: 'discarded' },
    data: { files: [], uploadedAssets: [], providerComment: Prisma.JsonNull },
  })
  return true
}

/** Bounded reap also covers preparation interrupted before an approval was created. */
export const cleanupTicketCommentPublications = async (
  prisma: PrismaClient, fileService: FileService, now = new Date(), realtime?: TicketPublicationRealtime,
): Promise<number> => {
  await reconcilePostedTicketPublications(prisma, fileService, realtime)
  // A crash after claiming the remote post has no safe automatic retry. Keep
  // every approved byte and expose only the fixed owner-only verification status.
  const interrupted = await prisma.ticketCommentPublication.findMany({ where: { state: 'posting', OR: [
    { expiresAt: { lte: now } }, { approval: { run: { cancelRequestedAt: { not: null } } } },
  ] }, take: 25, select: { id: true } })
  for (const row of interrupted) {
    const changed = await prisma.ticketCommentPublication.updateMany({ where: { id: row.id, state: 'posting' },
      data: { state: 'unknown' } })
    if (changed.count === 1) await publishTicketPublicationStatus(prisma, row.id, realtime)
  }
  const rows = await prisma.ticketCommentPublication.findMany({
    where: { state: { in: ['staging', 'staged', 'uploading', 'discarded'] },
      NOT: { state: 'discarded', files: { equals: [] } }, OR: [
      { expiresAt: { lte: now } }, { approval: { status: { in: ['rejected', 'expired'] } } },
      { approval: { run: { OR: [{ cancelRequestedAt: { not: null } }, { status: 'cancelled' }] } } },
    ] }, take: 50, orderBy: { expiresAt: 'asc' },
    select: { id: true, organizationId: true, teamId: true },
  })
  let cleaned = 0
  for (const row of rows) if (await discardTicketCommentPublication(prisma, fileService, {
    organizationId: row.organizationId, teamId: row.teamId, publicationId: row.id,
  })) {
    cleaned += 1
    await publishTicketPublicationStatus(prisma, row.id, realtime)
  }
  return cleaned
}
