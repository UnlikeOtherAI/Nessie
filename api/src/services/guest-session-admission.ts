import type { PrismaClient } from '@prisma/client'
import { resolveGuestEntitlementDecision, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'

import { ensureGuestSetup, readGuestProjectIds } from './guest-setup.js'
import { UoaSessionAdmissionError } from './uoa-session-admission.js'

/**
 * Issuing a project guest's session (docs/plans/2026-12-17-project-guests):
 * UnlikeOtherAI must report the person a guest of this exact team now, and
 * their memberships are set up for that standing before the token exists.
 * Answers the projects the session may open, in the order they were shared.
 */
export const admitGuestSession = async (
  prisma: PrismaClient,
  input: {
    organizationId: string; teamId: string; userId: string; providerType: string; uoaIdentity?: UoaSessionIdentity
  },
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<{ projectIds: string[] }> => {
  if (input.providerType !== 'uoa' || !input.uoaIdentity) throw new UoaSessionAdmissionError('refused')
  const decision = await resolveGuestEntitlementDecision(prisma, {
    organizationId: input.organizationId, userId: input.userId, uoaIdentity: input.uoaIdentity,
  }, deps)
  if (decision.status === 'unavailable') throw new UoaSessionAdmissionError('unavailable')
  if (decision.status !== 'allowed' || decision.entitlements.teamId !== input.teamId) {
    throw new UoaSessionAdmissionError('refused')
  }
  await ensureGuestSetup(prisma, {
    organizationId: input.organizationId, teamId: input.teamId, userId: input.userId,
    standing: decision.entitlements.standing,
  })
  return { projectIds: await readGuestProjectIds(prisma, { teamId: input.teamId, userId: input.userId }) }
}
