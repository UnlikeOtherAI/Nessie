import { auditAgentStoreMutation } from '../audit.js'
import type { PrismaClient } from '@prisma/client'
import type {
  AgentStoreAudience,
  AgentStoreReviewDecision,
  AgentStoreReviewDecisionBody,
  AuthorizedActionContext,
} from '@nessie/schemas'

import { alertPeopleBehindListing } from '../alerts.js'
import { isAgentStoreReviewer } from '../authority.js'
import { AgentStoreError } from '../errors.js'
import { evaluatePublishGate, lockVersion } from '../publish/gate.js'
import { listVersionInTransaction } from '../publish/publish.js'

/**
 * A super-admin's decision on a public submission (docs/plans/2026-10-05-
 * agent-store/02-preparation-and-checks.md → "The super-admin review").
 * `User.superAdmin` is read again here, whatever the route checked, and no
 * organisation role, setting or grant stands in for it (invariant 8). The
 * decision is taken under the version's row lock from `in_review`, so two
 * reviewers cannot both decide: the second is told it was decided.
 */

export type SubmissionDecided = {
  audience: AgentStoreAudience
  decision: AgentStoreReviewDecision
  listingId: string
  number: number
  slug: string
  versionId: string
}

const ALERT_REASON = {
  approve: 'approved',
  reject: 'rejected',
  request_changes: 'changes_requested',
} as const satisfies Record<AgentStoreReviewDecision, 'approved' | 'rejected' | 'changes_requested'>

/** `POST /api/v1/agents/agent-store/review/:versionId/decision`. */
export const decideSubmission = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  versionId: string,
  body: AgentStoreReviewDecisionBody,
): Promise<SubmissionDecided> => {
  if (!(await isAgentStoreReviewer(prisma, actor))) {
    throw new AgentStoreError('AGENT_STORE_REVIEWER_REQUIRED', 'Only Nessie staff can review the Agent Store.')
  }
  const known = await prisma.agentListingVersion.findFirst({
    select: { id: true },
    where: { id: versionId, submittedAt: { not: null } },
  })
  if (!known) throw new AgentStoreError('AGENT_STORE_VERSION_NOT_FOUND', 'Version not found')
  return prisma.$transaction(async (tx) => {
    const status = await lockVersion(tx, versionId)
    if (status !== 'in_review') {
      throw new AgentStoreError('AGENT_STORE_ALREADY_DECIDED', 'This submission has already been decided.')
    }
    const version = await tx.agentListingVersion.findUniqueOrThrow({
      select: {
        audience: true,
        createdByUserId: true,
        description: true,
        listing: { select: { createdByUserId: true, id: true, organizationId: true, slug: true, sourceAgentId: true } },
        name: true,
        number: true,
        submittedByUserId: true,
        summary: true,
      },
      where: { id: versionId },
    })
    const now = new Date()
    if (body.decision === 'approve') {
      // The submission is frozen, but the gate is still the service's: it is
      // recomputed from the items as they stand, under the lock.
      const gate = await evaluatePublishGate(tx, versionId, {
        audience: version.audience,
        audienceAllowed: true,
        status,
        words: version,
      })
      await listVersionInTransaction(tx, {
        gateDigest: gate.digest,
        listedBy: actor,
        listingId: version.listing.id,
        review: { reviewedByUserId: actor.actor.actorId },
        versionId,
      })
    } else {
      await tx.agentListingVersion.update({
        data: {
          reviewDecision: body.decision,
          reviewNote: body.note,
          reviewedAt: now,
          reviewedByUserId: actor.actor.actorId,
          status: body.decision === 'reject' ? 'rejected' : 'changes_requested',
        },
        where: { id: versionId },
      })
    }
    await alertPeopleBehindListing(tx, {
      listing: version.listing,
      reason: ALERT_REASON[body.decision],
      version: {
        createdByUserId: version.createdByUserId,
        id: versionId,
        submittedByUserId: version.submittedByUserId,
      },
    })
    await auditAgentStoreMutation(tx, actor, `agent_listing.${ALERT_REASON[body.decision]}`, version.listing.id, {
      audience: version.audience, number: version.number, versionId,
    })
    return {
      audience: version.audience,
      decision: body.decision,
      listingId: version.listing.id,
      number: version.number,
      slug: version.listing.slug,
      versionId,
    }
  })
}
