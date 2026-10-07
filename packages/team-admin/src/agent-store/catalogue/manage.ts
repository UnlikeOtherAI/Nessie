import type { PrismaClient } from '@prisma/client'
import type { AgentListingManage, AgentListingVersionStatus } from '@nessie/schemas'

import type { AgentListingManageAuthority } from '../authority.js'
import type { ListingFacts } from './reader.js'

/**
 * The listing page's Manage tab: present only for somebody who may manage the
 * listing, or for a super-admin on a public listing, who may remove it and
 * sees nothing of its publisher's team — no source agent, no open version and
 * no reviewer's note, which are that team's.
 */

/** A listing holds at most one of these at a time (the migration's partial unique index). */
export const OPEN_VERSION_STATUSES = [
  'preparing',
  'failed',
  'draft',
  'in_review',
  'changes_requested',
] as const satisfies readonly AgentListingVersionStatus[]

/** How a reviewer's decision is recorded on its version: the wire's own words. */
export type StoredReviewDecision = 'approve' | 'request_changes' | 'reject'

type LastDecision = NonNullable<AgentListingManage['lastDecision']>

const lastDecisionOf = (
  review: { reviewDecision: string | null; reviewNote: string | null; reviewedAt: Date | null } | null,
  facts: Pick<ListingFacts, 'removalReason' | 'removedAt'>,
): LastDecision | null => {
  const removedAt = facts.removedAt
  const reviewed = review?.reviewedAt ?? null
  if (removedAt && facts.removalReason !== null && (!reviewed || removedAt >= reviewed)) {
    return { decidedAt: removedAt.toISOString(), decision: 'removed', note: facts.removalReason }
  }
  // An approval is the newest word: what was said before it is answered.
  if (!review || !reviewed || review.reviewDecision === 'approve') return null
  return {
    decidedAt: reviewed.toISOString(),
    decision: review.reviewDecision === 'reject' ? 'rejected' : 'changes_requested',
    note: review.reviewNote ?? '',
  }
}

export const buildListingManage = async (
  prisma: PrismaClient,
  input: { authority: AgentListingManageAuthority; facts: ListingFacts; reviewer: boolean },
): Promise<AgentListingManage | null> => {
  const { authority, facts } = input
  const listed = facts.status === 'listed'
  const canRemove = input.reviewer && listed && facts.audience === 'global'
  if (!authority.manages && !canRemove) return null
  const canWithdraw = authority.canWithdraw && listed
  if (!authority.manages) {
    return {
      canPublishVersion: false,
      canRemove,
      canWithdraw,
      installCount: facts.installCount,
      lastDecision: null,
      openVersion: null,
      sourceAgentId: null,
    }
  }
  const [open, review] = await Promise.all([
    prisma.agentListingVersion.findFirst({
      select: { audience: true, id: true, number: true, status: true, updatedAt: true },
      where: { listingId: facts.id, status: { in: [...OPEN_VERSION_STATUSES] } },
    }),
    prisma.agentListingVersion.findFirst({
      orderBy: [{ reviewedAt: 'desc' }, { number: 'desc' }],
      select: { reviewDecision: true, reviewNote: true, reviewedAt: true },
      where: { listingId: facts.id, reviewDecision: { not: null } },
    }),
  ])
  return {
    // No further version once the agent it was published from is gone.
    canPublishVersion: authority.sourceAgentAlive,
    canRemove,
    canWithdraw,
    installCount: facts.installCount,
    lastDecision: lastDecisionOf(review, facts),
    openVersion: open
      ? {
        audience: open.audience,
        id: open.id,
        number: open.number,
        status: open.status,
        updatedAt: open.updatedAt.toISOString(),
      }
      : null,
    sourceAgentId: authority.sourceAgentAlive ? facts.sourceAgentId : null,
  }
}
