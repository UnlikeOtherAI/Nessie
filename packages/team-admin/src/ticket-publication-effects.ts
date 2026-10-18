import { consumeBoardSourceResultAuthority, type BoardSourceResultAuthority } from './board-source-result-authority.js'
import type { PrivateTicketOwnerGrant } from '@nessie/runtime'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { NormalisedComment } from '@nessie/board-sources'
import { z } from 'zod'
import { publicationMarkdownEquivalent } from '@nessie/runtime'

import { loadTicketPublicationApproval } from './ticket-publication-approval.js'
import { assertConsumedTicketPublication, type TicketPublicationReceipt } from './ticket-publication-receipt.js'
import { ticketPublicationRefused } from './ticket-publication-content.js'
import { ticketPublicationProviderBody } from './ticket-publication-render.js'
import { lockTicketForWork } from './ticket-work-lock.js'

export const TicketPublicationAssetsSchema = z.array(z.object({
  attachmentId: z.string().uuid(), assetUrl: z.string().url(),
}).strict()).max(6)
export type TicketPublicationAsset = z.infer<typeof TicketPublicationAssetsSchema>[number]

export const assetIsPrivateLinear = (value: string): boolean => {
  const url = new URL(value)
  return url.protocol === 'https:' && url.hostname === 'uploads.linear.app' && !url.username && !url.password
    && (!url.port || url.port === '443') && !url.search && !url.hash && url.pathname !== '/'
}

type PublicationEffectAuthority = { sourceAuthority?: BoardSourceResultAuthority; ownerGrant?: PrivateTicketOwnerGrant }

/** Completed uploads cannot overwrite a discarded row, a post in progress or another completion. */
export const recordTicketPublicationAsset = async (
  prisma: PrismaClient, receipt: TicketPublicationReceipt, asset: TicketPublicationAsset,
    deps: PublicationEffectAuthority = {},
): Promise<void> => prisma.$transaction(async tx => {
  const draft = await assertConsumedTicketPublication(tx, receipt, deps.ownerGrant)
  await consumeBoardSourceResultAuthority(tx, { id: draft.sourceId, sourceAuthority: deps.sourceAuthority })
  if (!draft.files.some(file => file.attachmentId === asset.attachmentId) || !assetIsPrivateLinear(asset.assetUrl)) {
    throw ticketPublicationRefused()
  }
  const row = await tx.ticketCommentPublication.findFirstOrThrow({
    where: { id: draft.publicationId, organizationId: draft.organizationId, teamId: draft.teamId },
    select: { uploadedAssets: true },
  })
  const prior = TicketPublicationAssetsSchema.parse(row.uploadedAssets)
  if (prior.some(file => file.attachmentId === asset.attachmentId)) throw ticketPublicationRefused()
  const changed = await tx.ticketCommentPublication.updateMany({ where: {
    id: draft.publicationId, organizationId: draft.organizationId, teamId: draft.teamId,
    approvalId: receipt.approvalId, state: 'uploading', expiresAt: { gt: new Date() },
    uploadedAssets: { equals: prior },
  }, data: { uploadedAssets: [...prior, asset] } })
  if (changed.count !== 1) throw ticketPublicationRefused()
})

/** Claim the one irreversible comment attempt before sending it, never after receiving its response. */
export const beginTicketPublicationPost = async (
  prisma: PrismaClient, receipt: TicketPublicationReceipt, deps: PublicationEffectAuthority = {},
): Promise<TicketPublicationAsset[]> => prisma.$transaction(async tx => {
  const draft = await assertConsumedTicketPublication(tx, receipt, deps.ownerGrant)
  await consumeBoardSourceResultAuthority(tx, { id: draft.sourceId, sourceAuthority: deps.sourceAuthority })
  const row = await tx.ticketCommentPublication.findFirstOrThrow({
    where: { id: draft.publicationId, organizationId: draft.organizationId, teamId: draft.teamId },
    select: { uploadedAssets: true },
  })
  const assets = TicketPublicationAssetsSchema.parse(row.uploadedAssets)
  if (assets.length !== draft.files.length || new Set(assets.map(file => file.attachmentId)).size !== assets.length
    || assets.some(file => !draft.files.some(approved => approved.attachmentId === file.attachmentId)
      || !assetIsPrivateLinear(file.assetUrl))) throw ticketPublicationRefused()
  const changed = await tx.ticketCommentPublication.updateMany({ where: {
    id: draft.publicationId, organizationId: draft.organizationId, teamId: draft.teamId,
    approvalId: receipt.approvalId, state: 'uploading', expiresAt: { gt: new Date() },
    uploadedAssets: { equals: assets },
  }, data: { state: 'posting' } })
  if (changed.count !== 1) throw ticketPublicationRefused()
  return assets
})

/** No credentials, signed URLs or upstream error text enter durable attempt evidence. */
type PublicationPostResult = { kind: 'confirmed'; comment: NormalisedComment; expectedBody: string } | { kind: 'unknown' }

export const finishTicketPublicationPost = async (
  prisma: PrismaClient, receipt: TicketPublicationReceipt, result: PublicationPostResult,
): Promise<'unknown' | 'posted' | 'completed'> => prisma.$transaction(async tx => {
  // Serialize expiry/late-receipt settlement with the same canonical route migration lock.
  await lockTicketForWork(tx, receipt.taskId)
  return finishPublicationPost(tx, receipt, result)
}, { timeout: 15_000 })

const finishPublicationPost = async (
  prisma: Prisma.TransactionClient, receipt: TicketPublicationReceipt, result: PublicationPostResult,
): Promise<'unknown' | 'posted' | 'completed'> => {
  const { row, draft } = await loadTicketPublicationApproval(prisma, receipt)
  await prisma.$queryRaw`SELECT id FROM projects WHERE id = ${draft.projectId}::uuid FOR UPDATE`
  const approval = row.approval
  if (!approval || approval.status !== 'approved' || !approval.proofConsumedAt
    || approval.continuationToken !== receipt.proof || approval.resolverId !== draft.ownerUserId
    || draft.agentId !== receipt.agentId || draft.ticketId !== receipt.taskId
    || draft.threadId !== receipt.threadId || draft.ticketWorkId !== receipt.ticketWorkId
    || draft.basisHash !== receipt.basisHash) throw ticketPublicationRefused()
  // Recording a returned provider receipt must survive revocation after sending,
  // but it still belongs to the exact real-agent continuation that claimed the effect.
  if (!await prisma.run.count({ where: { id: receipt.runId, continuationOfRunId: draft.runId,
    agentId: draft.agentId, threadId: draft.threadId, ticketWorkId: draft.ticketWorkId,
    triggerId: draft.triggerId, principalUserId: null } })) throw ticketPublicationRefused()
  if (result.kind === 'confirmed' && (result.comment.issueExternalId !== draft.externalIssueId
    || !publicationMarkdownEquivalent(result.expectedBody, result.comment.body))) throw ticketPublicationRefused()
  const assets = TicketPublicationAssetsSchema.parse(row.uploadedAssets)
  if (result.kind === 'confirmed' && (result.expectedBody !== ticketPublicationProviderBody(draft, assets)
    || !result.comment.externalId || !Number.isFinite(Date.parse(result.comment.createdAt))
    || !Number.isFinite(Date.parse(result.comment.updatedAt)))) throw ticketPublicationRefused()
  const confirmed = result.kind === 'confirmed' ? {
    externalId: result.comment.externalId, issueExternalId: result.comment.issueExternalId,
    body: result.comment.body, createdAt: result.comment.createdAt, updatedAt: result.comment.updatedAt,
    // Minimal immutable provider receipt: no upstream URLs, profiles, headers or credentials.
    author: null, publicationRunId: receipt.runId,
  } : null
  // Once the uncertain attempt's routing fence expired, late evidence can
  // settle delivery only. It must not reopen the original route or file ACL.
  const lateSettled = result.kind === 'confirmed' && row.state === 'unknown' && row.expiresAt <= new Date()
  const changed = await prisma.ticketCommentPublication.updateMany({ where: {
    id: row.id, organizationId: receipt.organizationId, teamId: receipt.teamId,
    approvalId: receipt.approvalId, state: row.state,
    AND: [{ state: { in: result.kind === 'confirmed' ? ['posting', 'unknown'] : ['posting'] } }],
  }, data: result.kind === 'confirmed'
    ? { state: lateSettled ? 'completed' : 'posted', providerComment: confirmed as unknown as Prisma.InputJsonValue }
    : { state: 'unknown' } })
  if (changed.count !== 1) throw ticketPublicationRefused()
  return result.kind === 'confirmed' ? lateSettled ? 'completed' : 'posted' : 'unknown'
}
