import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { hasActiveUserSession } from './refresh-session-management.js'
import { authorizeUoaRequest, type UoaRequestAuthorization } from './uoa-request-authorization.js'
import { admitsUoaSelectedTeam } from './uoa-selected-team-admission.js'

/** Subscription snapshots are disclosures too; an open socket is no authority. */
export const revalidateRealtimeActor = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  authorize = authorizeUoaRequest,
): Promise<UoaRequestAuthorization> => {
  const sessionId = actor.actionContext.sessionId
  if (sessionId && !await hasActiveUserSession(prisma, actor.actor.actorId, sessionId)) {
    return { status: 'forbidden' }
  }
  const organization = await prisma.organization.findUnique({
    where: { id: actor.tenant.organizationId }, select: { externalOrgId: true },
  })
  if (!organization) return { status: 'forbidden' }
  if (organization.externalOrgId) {
    const live = await authorize(organization.externalOrgId, actor.actionContext.uoaIdentity)
    if (live.status !== 'allowed') return live
    if (!await admitsUoaSelectedTeam(prisma, actor.tenant, live)) return { status: 'forbidden' }
    return live
  }
  const membership = await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: actor.tenant.organizationId, userId: actor.actor.actorId } },
    select: { role: true, deactivatedAt: true },
  })
  return membership && !membership.deactivatedAt
    ? { status: 'allowed', role: membership.role } : { status: 'forbidden' }
}
