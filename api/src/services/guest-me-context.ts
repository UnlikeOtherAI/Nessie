import type { PrismaClient } from '@prisma/client'
import { guestReachOf } from '@nessie/db'
import { resolveGuestEntitlementDecision, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { parseProjectId, type AuthorizedActionContext, type ProjectId } from '@nessie/schemas'

import type { SessionTokenClaims } from '../auth/session.js'
import { readGuestProjectIds } from './guest-setup.js'
import { UoaSessionAdmissionError } from './uoa-session-admission.js'

/**
 * The project a guest's `Me` answer opens on (docs/plans/2026-12-17-project-guests).
 * A request admitted as a guest already proved the standing and carries its reach;
 * a sign-in answering with the session it just issued asks UnlikeOtherAI again,
 * as a member's sign-in does, and refuses a standing that changed in between.
 */
export const resolveGuestMeProject = async (
  prisma: PrismaClient,
  claims: SessionTokenClaims,
  deps: ResolveLiveEntitlementsDeps & { admittedActor?: AuthorizedActionContext },
): Promise<ProjectId> => {
  const actor = deps.admittedActor
  if (actor) {
    const reach = guestReachOf(actor.tenant)
    if (!reach || reach.teamId !== claims.team) throw new UoaSessionAdmissionError('refused')
    return actor.tenant.projectId ?? parseProjectId(claims.proj)
  }
  if (claims.providerType !== 'uoa' || !claims.uoaIdentity) throw new UoaSessionAdmissionError('refused')
  const decision = await resolveGuestEntitlementDecision(prisma, {
    organizationId: claims.org, userId: claims.sub, uoaIdentity: claims.uoaIdentity,
  }, deps)
  if (decision.status === 'unavailable') throw new UoaSessionAdmissionError('unavailable')
  if (decision.status !== 'allowed' || decision.entitlements.teamId !== claims.team) {
    throw new UoaSessionAdmissionError('refused')
  }
  const setup = await prisma.guestSetup.findUnique({
    where: { teamId_userId: { teamId: claims.team, userId: claims.sub } },
    select: { standingId: true },
  })
  if (setup?.standingId !== decision.entitlements.standing.standingId) throw new UoaSessionAdmissionError('refused')
  const projectIds = await readGuestProjectIds(prisma, { teamId: claims.team, userId: claims.sub })
  return parseProjectId(projectIds.includes(claims.proj) ? claims.proj : projectIds[0] ?? claims.proj)
}
