import type { Prisma } from '@prisma/client'
import { inlineAttachmentPath } from '@nessie/schemas'
import { z } from 'zod'

import { loadTicketPublicationApproval } from './ticket-publication-approval.js'
import { assertLiveTicketPublication } from './ticket-publication-authority.js'
import { rewriteTicketPublicationBody, ticketPublicationRefused } from './ticket-publication-content.js'
import type { TicketPublicationReceipt } from './ticket-publication-receipt.js'
import { loadConfirmedTicketPublication } from './ticket-publication-confirmed.js'
import { lockTicketForWork } from './ticket-work-lock.js'
import type { TaskActor } from './task-access.js'

/** A private copy becomes a ticket file only after this exact approved provider post is confirmed. */
export const linkApprovedTicketPublication = async (
  tx: Prisma.TransactionClient, receipt: TicketPublicationReceipt, actor: TaskActor,
  input: { taskId: string; commentId: string; externalId: string; body: string; reconcileConfirmed?: true },
): Promise<string[]> => {
  await lockTicketForWork(tx, input.taskId)
  const { row, approval, draft } = await loadTicketPublicationApproval(tx, receipt)
  await tx.$queryRaw`SELECT id FROM projects WHERE id = ${draft.projectId}::uuid FOR UPDATE`
  if (row.state !== 'posted' || row.commentId || approval.status !== 'approved'
    || !approval.proofConsumedAt || approval.continuationToken !== receipt.proof
    || approval.resolverId !== draft.ownerUserId || actor.agentId !== draft.agentId || actor.userId
    || actor.origin?.kind !== 'agent' || actor.origin.runId !== receipt.runId
    || input.taskId !== draft.ticketId || receipt.taskId !== draft.ticketId
    || receipt.agentId !== draft.agentId || receipt.threadId !== draft.threadId
    || receipt.ticketWorkId !== draft.ticketWorkId || receipt.basisHash !== draft.basisHash
    || input.body !== rewriteTicketPublicationBody(draft.body, draft.files,
      file => inlineAttachmentPath(file.attachmentId))) {
    throw ticketPublicationRefused()
  }
  const provider = row.providerComment as { externalId?: unknown } | null
  if (provider?.externalId !== input.externalId) throw ticketPublicationRefused()
  if (input.reconcileConfirmed) {
    const confirmed = await loadConfirmedTicketPublication(tx, receipt)
    if (confirmed.receipt.runId !== receipt.runId) throw ticketPublicationRefused()
  } else await assertLiveTicketPublication(tx, draft, { runId: receipt.runId,
    ownerGrant: actor.userId === null ? actor.ownerGrant : undefined })
  for (const file of draft.files) {
    const linked = await tx.attachment.updateMany({ where: { id: file.attachmentId,
      organizationId: draft.organizationId, uploaderId: null, executorCommandId: null,
      taskId: null, taskCommentId: null, messageId: null, knowledgePageId: null, emailMessageId: null,
      mime: file.mime, filename: file.filename, sizeBytes: BigInt(file.sizeBytes) },
    data: { taskId: draft.ticketId, taskCommentId: input.commentId } })
    if (linked.count !== 1) throw ticketPublicationRefused()
  }
  const assets = z.array(z.object({ attachmentId: z.string().uuid(), assetUrl: z.string().url() }).strict())
    .max(6).parse(row.uploadedAssets)
  if (assets.length !== draft.files.length) throw ticketPublicationRefused()
  for (const asset of assets) {
    const file = draft.files.find(file => file.attachmentId === asset.attachmentId)
    if (!file) throw ticketPublicationRefused()
    const prior = await tx.taskExternalAsset.findUnique({
      where: { sourceId_externalUrl: { sourceId: draft.sourceId, externalUrl: asset.assetUrl } },
      select: { organizationId: true, taskId: true },
    })
    if (prior && (prior.organizationId !== draft.organizationId || prior.taskId !== draft.ticketId)) {
      throw ticketPublicationRefused()
    }
    await tx.taskExternalAsset.upsert({
      where: { sourceId_externalUrl: { sourceId: draft.sourceId, externalUrl: asset.assetUrl } },
      create: { organizationId: draft.organizationId, sourceId: draft.sourceId, taskId: draft.ticketId,
        externalUrl: asset.assetUrl, attachmentId: file.attachmentId, taskCommentId: input.commentId,
        title: file.filename, kind: 'inline_image', status: 'stored' },
      update: { attachmentId: file.attachmentId, taskCommentId: input.commentId, status: 'stored', lastError: null },
    })
  }
  const changed = await tx.ticketCommentPublication.updateMany({ where: {
    id: row.id, organizationId: receipt.organizationId, teamId: receipt.teamId,
    approvalId: receipt.approvalId, state: 'posted', commentId: null,
  }, data: { state: 'completed', commentId: input.commentId } })
  if (changed.count !== 1) throw ticketPublicationRefused()
  return draft.files.map(file => file.attachmentId)
}
