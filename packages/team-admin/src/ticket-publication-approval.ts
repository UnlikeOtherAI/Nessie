import type { PrivateTicketOwnerGrant } from '@nessie/runtime'
import type { Prisma, PrismaClient } from '@prisma/client'
import { APPROVAL_ACTIONS, FrozenTicketCommentPublicationSchema } from '@nessie/schemas'
import { z } from 'zod'

import { assertLiveTicketPublication } from './ticket-publication-authority.js'
import { ticketPublicationHash, ticketPublicationRefused } from './ticket-publication-content.js'

const ResumeSchema = z.object({ args: FrozenTicketCommentPublicationSchema })

/** The requester's claimed frozen arguments never substitute for this server-authored approval. */
export const loadTicketPublicationApproval = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { approvalId: string; organizationId: string; teamId: string; ownerUserId?: string },
) => {
  const row = await prisma.ticketCommentPublication.findFirst({
    where: { approvalId: input.approvalId, organizationId: input.organizationId, teamId: input.teamId,
      ...(input.ownerUserId ? { ownerUserId: input.ownerUserId } : {}) }, include: { approval: true },
  })
  const approval = row?.approval
  const parsed = ResumeSchema.safeParse(approval?.resumeState)
  if (!row || !approval || !parsed.success
    || !row.connectionAuthorityEpochId
    || row.connectionAuthorityEpochId !== parsed.data.args.connectionAuthorityEpochId
      || approval.action !== APPROVAL_ACTIONS.toolInvoke
    || approval.toolName !== 'ticket_comment_add' || approval.organizationId !== row.organizationId
    || approval.teamId !== row.teamId || approval.requiredApproverUserId !== row.ownerUserId
    || approval.agentId !== row.agentId || approval.runId !== row.runId
    || approval.argsHash !== ticketPublicationHash(parsed.data.args)) throw ticketPublicationRefused()
  const draft = parsed.data.args
  if (draft.publicationId !== row.id || draft.ownerUserId !== row.ownerUserId || draft.agentId !== row.agentId
    || draft.ticketId !== row.taskId || draft.runId !== row.runId || draft.organizationId !== row.organizationId
    || draft.projectId !== row.projectId || draft.teamId !== row.teamId || draft.sourceId !== row.sourceId
    || ticketPublicationHash(row.files) !== ticketPublicationHash(draft.files)) throw ticketPublicationRefused()
  return { row, approval, draft }
}

/** Bind once, after the ordinary creator has frozen exactly this draft in tool.invoke. */
export const bindTicketPublicationApproval = async (
  prisma: PrismaClient, input: { publicationId: string; approvalId: string; organizationId: string; teamId: string },
): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    const bound = await tx.ticketCommentPublication.updateMany({
      where: { id: input.publicationId, organizationId: input.organizationId, teamId: input.teamId,
        approvalId: null, state: 'staged', expiresAt: { gt: new Date() } }, data: { approvalId: input.approvalId },
    })
    if (bound.count !== 1) throw ticketPublicationRefused()
    const { approval } = await loadTicketPublicationApproval(tx, input)
    if (approval.status !== 'pending' || approval.proofConsumedAt || approval.expiresAt <= new Date()) {
      throw ticketPublicationRefused()
    }
  })
}

/** Owner approval does not revive ended work, a moved ticket or a disconnected provider. */
export const assertTicketPublicationApprovable = async (
  prisma: PrismaClient, input: { approvalId: string; organizationId: string; teamId: string; ownerUserId: string },
  ownerGrant?: PrivateTicketOwnerGrant,
): Promise<void> => {
  const { row, approval, draft } = await loadTicketPublicationApproval(prisma, input)
  if (row.state !== 'staged' || approval.status !== 'pending' || approval.expiresAt <= new Date()
    || row.expiresAt <= new Date()) throw ticketPublicationRefused()
  await assertLiveTicketPublication(prisma, draft, { ownerGrant })
}
