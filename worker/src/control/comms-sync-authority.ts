import type { CommsConnection, PrismaClient } from '@prisma/client'
import { authorizeMailEvents, commsMailSyncEnabled } from '@nessie/team-admin'

type Deps = { prisma: PrismaClient;
  humanAuthorityAdmission?: import('@nessie/runtime').HumanAuthorityAdmission;
  resolveEntitlements?: typeof import('@nessie/runtime').resolveLiveEntitlementDecision }
type Identity = Pick<CommsConnection,
  'id' | 'organizationId' | 'ownerUserId' | 'teamId' | 'provider' | 'externalUserId' | 'externalTenantId' | 'authorizationOrigin'>

/** Recheck the captured account and live authority before and after provider I/O. */
export const authorizeCurrentCommsSync = async (deps: Deps, expected: Identity): Promise<boolean> => {
  const current = await deps.prisma.commsConnection.findUnique({ where: { id: expected.id } })
  if (!current || current.status !== 'active' || !commsMailSyncEnabled(current)
    || current.organizationId !== expected.organizationId || current.ownerUserId !== expected.ownerUserId
    || current.teamId !== expected.teamId || current.provider !== expected.provider
    || current.externalUserId !== expected.externalUserId || current.externalTenantId !== expected.externalTenantId
    || JSON.stringify(current.authorizationOrigin) !== JSON.stringify(expected.authorizationOrigin)) {
    return false
  }
  const decision = await authorizeMailEvents(deps.prisma, { organizationId: current.organizationId,
    userId: current.ownerUserId, teamId: current.teamId, sourceOrigin: current.authorizationOrigin },
  deps.resolveEntitlements, { humanAuthority: deps.humanAuthorityAdmission })
  if (decision === 'unavailable') throw new Error('Live mail authority unavailable')
  return decision === 'allowed'
}
