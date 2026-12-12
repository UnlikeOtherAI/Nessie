import type { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { publicationMarkdownEquivalent } from '@nessie/runtime'

import { loadTicketPublicationApproval } from './ticket-publication-approval.js'
import { loadTicketPublicationDestination } from './ticket-publication-authority.js'
import { ticketPublicationRefused } from './ticket-publication-content.js'
import { assetIsPrivateLinear, TicketPublicationAssetsSchema } from './ticket-publication-effects.js'
import { ticketPublicationProviderBody } from './ticket-publication-render.js'
import type { TicketPublicationReceipt } from './ticket-publication-receipt.js'

export const ConfirmedTicketPublicationEchoSchema = z.object({
  externalId: z.string().min(1).max(1024), issueExternalId: z.string().min(1),
  body: z.string(), createdAt: z.string().datetime(), updatedAt: z.string().datetime(),
  author: z.null(), publicationRunId: z.string().uuid() }).strict()

/** This proves a release already happened. It never authorizes another remote effect or private read. */
export const loadConfirmedTicketPublication = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { approvalId: string; organizationId: string; teamId: string },
) => {
  const { row, approval, draft } = await loadTicketPublicationApproval(prisma, input)
  const echo = ConfirmedTicketPublicationEchoSchema.parse(row.providerComment)
  const assets = TicketPublicationAssetsSchema.parse(row.uploadedAssets)
  if (row.state !== 'posted' || row.commentId || approval.status !== 'approved' || !approval.proofConsumedAt
    || !approval.continuationToken || approval.resolverId !== draft.ownerUserId
    || echo.issueExternalId !== draft.externalIssueId || assets.some(asset => !assetIsPrivateLinear(asset.assetUrl))
    || !publicationMarkdownEquivalent(ticketPublicationProviderBody(draft, assets), echo.body)) {
    throw ticketPublicationRefused()
  }
  const run = await prisma.run.findFirst({ where: { id: echo.publicationRunId,
    continuationOfRunId: draft.runId, agentId: draft.agentId, principalUserId: null,
    triggerId: draft.triggerId, ticketWorkId: draft.ticketWorkId, threadId: draft.threadId,
    ticketWork: { organizationId: draft.organizationId, agentId: draft.agentId, taskId: draft.ticketId,
      projectId: draft.projectId, threadId: draft.threadId, triggerId: draft.triggerId } }, select: { id: true } })
  if (!run) throw ticketPublicationRefused()
  const destination = await loadTicketPublicationDestination(prisma, {
    organizationId: draft.organizationId, agentId: draft.agentId, ownerUserId: draft.ownerUserId,
    teamId: draft.teamId, projectId: draft.projectId, boardId: draft.boardId,
    channelId: '', taskId: draft.ticketId, workId: draft.ticketWorkId, triggerId: draft.triggerId, threadId: draft.threadId,
  }, { confirmedReplay: true, connectionAuthorityEpochId: draft.connectionAuthorityEpochId })
  if (destination.destinationHash !== draft.destinationHash || destination.link.sourceId !== draft.sourceId
    || destination.link.externalId !== draft.externalIssueId
    || destination.link.source.connectionId !== draft.connectionId) throw ticketPublicationRefused()
  const receipt: TicketPublicationReceipt = { ...input, proof: approval.continuationToken, agentId: draft.agentId,
    runId: run.id, threadId: draft.threadId, ticketWorkId: draft.ticketWorkId,
    taskId: draft.ticketId, basisHash: draft.basisHash }
  return { draft, echo, receipt }
}
