import type { Prisma, PrismaClient } from '@prisma/client'
import {
  isLiveCommsTeamMember,
  prepareSavedActorAuthority,
  type HumanAuthorityAdmission,
  type PreparedSavedActorAuthority,
} from '@nessie/runtime'

/**
 * Whose authority a batch goes out under, read back in the worker
 * (docs/standards/outreach.md → "Send"). The epoch holds the presser's
 * captured original authority; every job re-admits it, and every message is
 * stamped only while it still stands, so a person who lost the team or the
 * channel since pressing Send stops the batch instead of being sent as.
 */

export type OutreachEpoch = {
  id: string
  batchId: string
  organizationId: string
  teamId: string
  userId: string
  actorContext: Prisma.JsonValue
  endpointId: string
}

/** The one seam tests replace: re-admitting a captured authority is what UOA decides, not what is under test. */
export type PrepareOutreachAuthority = (
  prisma: PrismaClient, epoch: OutreachEpoch, admission?: HumanAuthorityAdmission,
) => Promise<PreparedSavedActorAuthority>

export const prepareOutreachAuthority: PrepareOutreachAuthority = (prisma, epoch, admission) =>
  prepareSavedActorAuthority(prisma, { organizationId: epoch.organizationId, teamId: epoch.teamId,
    userId: epoch.userId, origin: epoch.actorContext }, admission)

/** What a re-admitted authority means for the batch: go on, wait and look again, or wait for a person. */
export const outreachStanding = (authority: PreparedSavedActorAuthority): 'allowed' | 'unavailable' | 'denied' =>
  authority.decision.status === 'allowed' ? 'allowed'
    : authority.decision.status === 'unavailable' || authority.decision.status === 'expired' ? 'unavailable'
      : 'denied'

/**
 * The presser may still send from the channel: their responder or manager
 * grant on it, and their authority consumed afresh. Asked as each message is
 * stamped and again by the sender under its own locks.
 */
export const presserMaySend = async (
  db: PrismaClient | Prisma.TransactionClient, authority: PreparedSavedActorAuthority, epoch: OutreachEpoch,
): Promise<boolean> => {
  const grant = await db.commsEndpointGrant.findUnique({ where: { endpointId_userId: {
    endpointId: epoch.endpointId, userId: epoch.userId } }, select: { role: true } })
  if (grant?.role !== 'responder' && grant?.role !== 'manager') return false
  return (await authority.consume(db, epoch.actorContext)).status === 'allowed'
}

/** No answer about the person is not a "no": the scheduled batch waits for the next sweep. */
export class OutreachStandingUnknown extends Error {
  constructor() {
    super('The approver\'s standing could not be read')
    this.name = 'OutreachStandingUnknown'
  }
}

/**
 * Whether the person who approved a scheduled batch still reads Clients in
 * its team, asked of the authority the API asks: UOA's live answer where the
 * organisation is bound to it, the team's own membership where it is not.
 */
export const outreachApproverIsMember = async (
  prisma: PrismaClient, epoch: OutreachEpoch, prepare: PrepareOutreachAuthority,
  admission?: HumanAuthorityAdmission,
): Promise<boolean> => {
  const authority = await prepare(prisma, epoch, admission)
  const standing = outreachStanding(authority)
  if (standing === 'unavailable') throw new OutreachStandingUnknown()
  if (standing === 'denied' || authority.decision.status !== 'allowed') return false
  const { entitlements } = authority.decision
  return isLiveCommsTeamMember(prisma, { organizationId: epoch.organizationId, teamId: epoch.teamId,
    uoaTeamRoles: entitlements.kind === 'uoa' ? { ...entitlements.teamRoles } : undefined, userId: epoch.userId })
}
