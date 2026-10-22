import type { PrivateTicketOwnerGrant } from '@nessie/runtime'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { FrozenTicketCommentPublication } from '@nessie/schemas'

import { loadTicketPublicationApproval } from './ticket-publication-approval.js'
import { assertLiveTicketPublication } from './ticket-publication-authority.js'
import { ticketPublicationRefused } from './ticket-publication-content.js'

/** A receipt from the existing authorizer after its exact one-use proof has been consumed. */
export type TicketPublicationReceipt = {
  approvalId: string
  proof: string
  organizationId: string
  teamId: string
  agentId: string
  runId: string
  threadId: string
  ticketWorkId: string
  taskId: string
  basisHash: string
}

/** Neither a model-supplied draft nor the owner's identity substitutes for the real agent continuation. */
export const assertConsumedTicketPublication = async (
  prisma: PrismaClient | Prisma.TransactionClient, receipt: TicketPublicationReceipt,
    ownerGrant?: PrivateTicketOwnerGrant,
): Promise<FrozenTicketCommentPublication> => {
  const { row, approval, draft } = await loadTicketPublicationApproval(prisma, receipt)
  if (approval.status !== 'approved' || !approval.proofConsumedAt
    || approval.continuationToken !== receipt.proof || approval.resolverId !== draft.ownerUserId
    || approval.expiresAt <= new Date() || row.expiresAt <= new Date()
    || draft.agentId !== receipt.agentId || draft.threadId !== receipt.threadId
    || draft.ticketWorkId !== receipt.ticketWorkId || draft.ticketId !== receipt.taskId
    || draft.basisHash !== receipt.basisHash || receipt.runId === draft.runId
    || !['staged', 'uploading', 'posting', 'posted', 'completed', 'unknown'].includes(row.state)) {
    throw ticketPublicationRefused()
  }
  await assertLiveTicketPublication(prisma, draft, { runId: receipt.runId, ownerGrant })
  return draft
}

/** A second dispatch, including after an uncertain remote response, can never claim this publication again. */
export const claimTicketPublication = async (
  prisma: PrismaClient, receipt: TicketPublicationReceipt, ownerGrant?: PrivateTicketOwnerGrant,
): Promise<FrozenTicketCommentPublication> => {
  const draft = await assertConsumedTicketPublication(prisma, receipt, ownerGrant)
  const claimed = await prisma.ticketCommentPublication.updateMany({ where: {
    id: draft.publicationId, approvalId: receipt.approvalId, organizationId: draft.organizationId,
    teamId: draft.teamId, agentId: draft.agentId, taskId: draft.ticketId,
    state: 'staged', expiresAt: { gt: new Date() },
  }, data: { state: 'uploading' } })
  if (claimed.count !== 1) throw ticketPublicationRefused()
  return draft
}
