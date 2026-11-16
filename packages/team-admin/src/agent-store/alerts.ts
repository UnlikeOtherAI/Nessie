import type { Prisma } from '@prisma/client'
import type { AgentStoreAlertReason } from '@nessie/schemas'
import { queueUserAlertDelivery } from '@nessie/runtime'

/**
 * The Agent Store's bell rows (docs/plans/2026-10-05-agent-store/
 * 03-architecture.md → "Alerts and audit"), written in the transaction that
 * made their fact durable. `(userId, eventKey)` is unique, so each is written
 * once however often the write is retried, and its delivery is queued in the
 * same transaction: `alert.created` reaches the recipient's open app at once,
 * and the bell revalidates each row against its version on every read
 * (`visibleUserAlertWhere`). No push.
 *
 * - A submission waiting: one row per super-admin, `agent-store:submitted:<versionId>`.
 * - A reviewer's decision or a removal: one row per person behind the listing,
 *   `agent-store:<versionId>:<reason>`, in the publishing organisation, shown
 *   in the publishing team. The reviewer is never named on it.
 */

export const agentStoreAlertEventKey = (versionId: string, reason: AgentStoreAlertReason): string =>
  reason === 'submitted' ? `agent-store:submitted:${versionId}` : `agent-store:${versionId}:${reason}`

/**
 * Every super-admin, in the organisation of their most recent stream
 * (`UserPresence`) while they are still an active member there, else their
 * oldest active membership: review is no team's content, and the bell row
 * needs an organisation the reviewer's bell reads.
 */
export const alertReviewersOfSubmission = async (
  tx: Prisma.TransactionClient,
  input: { submittedByUserId: string; versionId: string },
): Promise<number> => {
  const reviewers = await tx.user.findMany({
    select: {
      id: true,
      organizationMembers: {
        orderBy: [{ createdAt: 'asc' }, { organizationId: 'asc' }],
        select: { organizationId: true },
        where: { deactivatedAt: null },
      },
    },
    where: { superAdmin: true },
  })
  if (reviewers.length === 0) return 0
  const presence = new Map((await tx.userPresence.findMany({
    select: { organizationId: true, userId: true },
    where: { userId: { in: reviewers.map((reviewer) => reviewer.id) } },
  })).map((row) => [row.userId, row.organizationId]))
  const eventKey = agentStoreAlertEventKey(input.versionId, 'submitted')
  const rows = reviewers.flatMap((reviewer) => {
    const memberships = reviewer.organizationMembers.map((membership) => membership.organizationId)
    const recent = presence.get(reviewer.id)
    const organizationId = recent && memberships.includes(recent) ? recent : memberships[0]
    return organizationId
      ? [{
        actorUserId: input.submittedByUserId,
        agentListingVersionId: input.versionId,
        eventKey,
        kind: 'agent_store' as const,
        metadata: { reason: 'submitted' },
        organizationId,
        userId: reviewer.id,
      }]
      : []
  })
  if (rows.length === 0) return 0
  const created = await tx.userAlert.createManyAndReturn({ data: rows, skipDuplicates: true, select: { id: true } })
  await queueUserAlertDelivery(tx, created)
  return created.length
}

/**
 * The people behind a listing: who made it, who made and who sent the
 * version, and the source agent's owner — each while still an active member of
 * the publishing organisation. They are the ones a reviewer's word is for;
 * whether they still manage the listing is decided when they open it.
 */
export const alertPeopleBehindListing = async (
  tx: Prisma.TransactionClient,
  input: {
    listing: { createdByUserId: string; organizationId: string; sourceAgentId: string | null }
    reason: Exclude<AgentStoreAlertReason, 'submitted'>
    version: { createdByUserId: string; id: string; submittedByUserId: string | null }
  },
): Promise<number> => {
  const sourceAgent = input.listing.sourceAgentId
    ? await tx.agent.findUnique({ select: { ownerUserId: true }, where: { id: input.listing.sourceAgentId } })
    : null
  const owner = sourceAgent?.ownerUserId ?? null
  const candidates = [
    input.listing.createdByUserId,
    input.version.createdByUserId,
    input.version.submittedByUserId,
    owner,
  ].filter((userId): userId is string => userId !== null)
  const members = await tx.organizationMember.findMany({
    select: { userId: true },
    where: {
      deactivatedAt: null,
      organizationId: input.listing.organizationId,
      userId: { in: [...new Set(candidates)] },
    },
  })
  if (members.length === 0) return 0
  const eventKey = agentStoreAlertEventKey(input.version.id, input.reason)
  const created = await tx.userAlert.createManyAndReturn({
    data: members.map((member) => ({
      agentListingVersionId: input.version.id,
      eventKey,
      kind: 'agent_store' as const,
      metadata: { reason: input.reason },
      organizationId: input.listing.organizationId,
      userId: member.userId,
    })),
    skipDuplicates: true,
    select: { id: true },
  })
  await queueUserAlertDelivery(tx, created)
  return created.length
}
