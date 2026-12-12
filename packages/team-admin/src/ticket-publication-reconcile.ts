import type { PrismaClient } from '@prisma/client'
import { inlineAttachmentPath } from '@nessie/schemas'
import type { FileService } from '@nessie/runtime'

import { ConfirmedTicketPublicationEchoSchema, loadConfirmedTicketPublication } from './ticket-publication-confirmed.js'
import { rewriteTicketPublicationBody, ticketPublicationRefused } from './ticket-publication-content.js'
import { readFrozenPublicationFile } from './ticket-publication-files.js'
import { linkApprovedTicketPublication } from './ticket-publication-link.js'
import { lockTicketForWork } from './ticket-work-lock.js'
import { publishTicketPublicationStatus, type TicketPublicationRealtime } from './ticket-publication-realtime.js'
import { recordTaskEvent } from './task-event-dispatch.js'
import { taskEventBy, type TaskActor } from './task-access.js'
import { recordAttachmentsAdded } from './task-attachments.js'

/** Reconcile the stored, confirmed provider echo locally. Never uploads, posts, resumes work or grants reads. */
export const reconcilePostedTicketPublication = async (
  prisma: PrismaClient, files: FileService,
  input: { publicationId: string; organizationId: string; teamId: string },
): Promise<boolean> => {
  const row = await prisma.ticketCommentPublication.findFirst({ where: {
    id: input.publicationId, organizationId: input.organizationId, teamId: input.teamId, state: 'posted',
  }, select: { approvalId: true, taskId: true, sourceId: true, projectId: true, providerComment: true } })
  if (!row) return false
  // Removing the destination does not make a confirmed external post uncertain.
  // Settle only its lifecycle; do not recreate a task, source, comment or file link.
  if (!row.approvalId || !await prisma.taskExternalLink.count({ where: { taskId: row.taskId, sourceId: row.sourceId,
    organizationId: input.organizationId, source: { organizationId: input.organizationId } } })) {
    return prisma.$transaction(async tx => {
      await lockTicketForWork(tx, row.taskId)
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${row.projectId}::uuid FOR UPDATE`
      if (row.approvalId && await tx.taskExternalLink.count({ where: { taskId: row.taskId, sourceId: row.sourceId,
        organizationId: input.organizationId } })) return false
      ConfirmedTicketPublicationEchoSchema.parse(row.providerComment)
      const changed = await tx.ticketCommentPublication.updateMany({ where: {
        id: input.publicationId, organizationId: input.organizationId, teamId: input.teamId,
        state: 'posted', commentId: null,
      }, data: { state: 'completed' } })
      return changed.count === 1
    })
  }

  if (!row.approvalId) return false
  const approved = { ...input, approvalId: row.approvalId }
  const { draft } = await loadConfirmedTicketPublication(prisma, approved)
  for (const file of draft.files) await readFrozenPublicationFile(files, draft.organizationId, file)
  return prisma.$transaction(async tx => {
    await lockTicketForWork(tx, draft.ticketId)
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${draft.projectId}::uuid FOR UPDATE`
    const current = await tx.ticketCommentPublication.findFirst({ where: { id: draft.publicationId,
      organizationId: draft.organizationId, teamId: draft.teamId }, select: { state: true } })
    if (current?.state !== 'posted') return false
    const { echo, receipt } = await loadConfirmedTicketPublication(tx, approved)
    const existing = await tx.taskComment.findUnique({
      where: { sourceId_externalId: { sourceId: draft.sourceId, externalId: echo.externalId } },
      select: { id: true, organizationId: true, taskId: true, deletedAt: true },
    })
    if (existing && (existing.organizationId !== draft.organizationId || existing.taskId !== draft.ticketId
      || existing.deletedAt)) throw ticketPublicationRefused()
    const body = rewriteTicketPublicationBody(draft.body, draft.files, file => inlineAttachmentPath(file.attachmentId))
    const author = { authorUserId: null, authorAgentId: draft.agentId,
      externalAuthorExternalId: null, externalAuthorDisplay: null }
    const comment = await tx.taskComment.upsert({
      where: { sourceId_externalId: { sourceId: draft.sourceId, externalId: echo.externalId } },
      create: { organizationId: draft.organizationId, taskId: draft.ticketId, sourceId: draft.sourceId,
        externalId: echo.externalId, body, ...author, createdAt: new Date(echo.createdAt),
        externalUpdatedAt: new Date(echo.updatedAt) },
      update: { body, ...author }, select: { id: true },
    })
    const actor: TaskActor = { organizationId: draft.organizationId, teamId: draft.teamId, agentId: draft.agentId,
      userId: null, isOrganizationAdmin: false, unattended: true,
      origin: { kind: 'agent' as const, agentId: draft.agentId, runId: receipt.runId } }
    const linked = await linkApprovedTicketPublication(tx, receipt, actor, { taskId: draft.ticketId,
      commentId: comment.id, externalId: echo.externalId, body, reconcileConfirmed: true })
    const by = taskEventBy(actor)
    if (!existing) await recordTaskEvent(tx, { taskId: draft.ticketId, eventType: 'comment_added',
      payload: { by, origin: actor.origin, commentId: comment.id, externalId: echo.externalId,
        agentId: draft.agentId, ...(draft.awaitsAnswer ? { awaitsAnswer: true } : {}) },
      scope: { organizationId: draft.organizationId, projectId: draft.projectId } })
    await recordAttachmentsAdded(tx, { taskId: draft.ticketId, by, attachmentIds: linked, commentId: comment.id })
    return true
  }, { timeout: 15_000 })
}

/** Existing approval maintenance owns this bounded retry; failures retain evidence and never repost. */
export const reconcilePostedTicketPublications = async (prisma: PrismaClient, files: FileService,
  realtime?: TicketPublicationRealtime): Promise<number> => {
  const rows = await prisma.ticketCommentPublication.findMany({ where: { state: 'posted' },
    take: 25, orderBy: { updatedAt: 'asc' }, select: { id: true, organizationId: true, teamId: true } })
  let settled = 0
  for (const row of rows) {
    try {
      if (await reconcilePostedTicketPublication(prisma, files, { ...row, publicationId: row.id })) {
        settled += 1
        await publishTicketPublicationStatus(prisma, row.id, realtime)
      }
    } catch {
      // No provider text or private draft is logged. A retry can only write the same confirmed local result.
      await prisma.ticketCommentPublication.updateMany({ where: { id: row.id, organizationId: row.organizationId,
        teamId: row.teamId, state: 'posted' }, data: { updatedAt: new Date() } })
    }
  }
  return settled
}
