import type { PrismaClient } from '@prisma/client'
import {
  resolveLiveEntitlementDecision,
  UoaEntitlementAuthorizationError,
  type ResolveLiveEntitlementsDeps,
} from '@nessie/runtime'

/**
 * The person an approval is pinned to, or nobody.
 *
 * `ApprovalRequest.requiredApproverUserId` narrows a request from "anyone who
 * can see this channel" to one accountable person — necessary for anything that
 * acts as somebody's mailbox, because approval visibility otherwise reaches
 * every member who can read a public channel.
 *
 * The check is liveness, and it is why this is a function rather than a field
 * read: a foreign key proves a membership row *exists*, never that it is still
 * active, and an approval pinned to a deactivated person is unanswerable —
 * strictly worse than an unpinned one. Returning null falls back to ordinary
 * approval visibility, which is the safe direction.
 */
export const liveApproverOrNull = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId?: string; userId: string | null | undefined },
  deps: ResolveLiveEntitlementsDeps = {},
  resolve = resolveLiveEntitlementDecision,
): Promise<string | null> => {
  if (!input.userId) return null
  const decision = await resolve(prisma, {
    allowStoredIdentity: true,
    organizationId: input.organizationId,
    userId: input.userId,
  }, deps)
  if (decision.status === 'unavailable') throw new UoaEntitlementAuthorizationError('unavailable')
  if (decision.status !== 'allowed') return null
  if (input.teamId && decision.entitlements.kind === 'uoa'
    && !decision.entitlements.teamIds.includes(input.teamId)) return null
  if (input.teamId && decision.entitlements.kind === 'local') {
    const member = await prisma.teamMember.findUnique({ where: {
      teamId_userId: { teamId: input.teamId, userId: input.userId },
    }, select: { userId: true } })
    if (!member) return null
  }
  return input.userId
}
