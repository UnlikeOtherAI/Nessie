import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { deliveryApproval, type DeliveryReceipt } from './ticket-work-delivery.js'
import type { readTicketPullRequest } from './ticket-work-github-read.js'

const signedApproval = deliveryApproval.extend({
  consentId: z.string().uuid(), headGeneration: z.string(), policy: z.string(), checks: z.string(),
  reviewerProvider: z.string(), reviewerModel: z.string(), key: z.string().uuid(),
})

/** GitHub usually reports merged_at to the second. A later authenticated open read orders that second. */
export function mergeTimeBounds(mergedAt: string) {
  const first = Date.parse(mergedAt)
  const digits = /\.(\d+)Z$/.exec(mergedAt)?.[1]?.length ?? 0
  return { first, last: first + 10 ** (3 - Math.min(digits, 3)) - 1 }
}

export const orderedAfterConsent = (approvalAt: string, mergedAt: string, openAfterConsent: boolean) => {
  const { first, last } = mergeTimeBounds(mergedAt)
  const issued = Date.parse(approvalAt)
  return first > issued || (openAfterConsent && last >= issued)
}

/** The audit chain owns pre-merge consent. The current grant and current reviewer own the Done decision. */
export async function priorMergeAuthorization(tx: Prisma.TransactionClient,
  scope: { organizationId: string; agentId: string; workId: string; taskId: string }, receipt: DeliveryReceipt,
  read: NonNullable<Awaited<ReturnType<typeof readTicketPullRequest>>>, reviewEventId: string) {
  const { consent } = receipt
  const { merge, target, checks } = read
  if (!merge || !checks?.proof || !consent || receipt.hold) return
  const row = await tx.auditLog.findFirst({ where: { organizationId: scope.organizationId, actorId: scope.agentId,
    actorType: 'agent', action: 'ticket_work.authorize_merge', resourceType: 'ticket_work', resourceId: scope.workId,
    outcome: 'success', entryHash: { not: null }, metadata: { path: ['consentId'], equals: consent.id } },
    select: { metadata: true } })
  const prior = signedApproval.extend({ taskId: z.literal(scope.taskId) }).safeParse(row?.metadata).data
  if (!prior || prior.consentId !== consent.id || prior.reviewEventId !== reviewEventId
    || prior.repositoryId !== target.repositoryId || prior.pullNumber !== target.pullNumber
    || prior.target !== target.target
    || prior.head !== target.head || prior.headGeneration !== checks.generation
    || !orderedAfterConsent(prior.at, merge.mergedAt, Boolean(consent.openAfterConsentAt))) return
  if (consent.mergeCommit) return consent.mergeCommit === merge.mergeCommit ? prior : undefined

  // If no earlier read saw this merge, the original authorization and grant must still cover its possible time.
  const { last } = mergeTimeBounds(merge.mergedAt)
  if (consent.withdrawnAt && Date.parse(consent.withdrawnAt) <= last) return
  if (prior.connectionId !== target.connectionId || prior.sourceId !== target.sourceId) return
  if (prior.epochId !== target.epochId) {
    const old = await tx.boardSourceAuthorityEpoch.findFirst({ where: { id: prior.epochId,
      connectionId: prior.connectionId }, select: { revision: true, revokedAt: true } })
    if (!old || (old.revokedAt && old.revokedAt.getTime() <= last)) return
    const next = await tx.boardSourceAuthorityEpoch.findFirst({ where: { connectionId: prior.connectionId,
      revision: { gt: old.revision } }, orderBy: { revision: 'asc' }, select: { createdAt: true } })
    if (!next || next.createdAt.getTime() <= last) return
  }
  return prior
}
