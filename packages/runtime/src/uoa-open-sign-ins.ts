import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'

export type UoaOpenSignInStore = Pick<PrismaClient,
  'organization' | 'team' | 'user' | 'uoaAssuranceCredential' | 'uoaSessionCredential'>

/** A standing grant tries at most this many of its owner's open sign-ins before reporting none. */
const OPEN_SIGN_IN_LIMIT = 3

/**
 * One person's own sign-ins that are still open and can speak for them in one
 * exact team: proofs whose refresh family still holds a live UOA session, each
 * session's current proof first, then newest first.
 *
 * A standing grant a person saved (a local-model choice) is admitted with one
 * of these at every use, so it outlives the sign-in that saved it. Selecting a
 * proof grants nothing: UOA still decides each one through the ordinary human
 * admission. Never another person's proof, another team's, a failed login's
 * unlinked reference, or one from a session that has since been signed out.
 */
export const listOpenUoaSignIns = async (db: UoaOpenSignInStore, input: {
  organizationId: string
  teamId: string
  userId: string
}, now = new Date()): Promise<UoaSessionIdentity[]> => {
  const [organization, team, user] = await Promise.all([
    db.organization.findUnique({ where: { id: input.organizationId }, select: { externalOrgId: true } }),
    db.team.findFirst({ where: { id: input.teamId, project: { organizationId: input.organizationId } },
      select: { externalOrgId: true, externalTeamId: true } }),
    db.user.findUnique({ where: { id: input.userId }, select: { uoaSub: true } }),
  ])
  // An install with no identity provider has no sign-in proofs; its own membership decides.
  if (!organization?.externalOrgId || !team?.externalTeamId || !user?.uoaSub
    || team.externalOrgId !== organization.externalOrgId) return []
  const sessions = await db.uoaSessionCredential.findMany({
    where: { userId: input.userId, refreshTokenExpiresAt: { gt: now } },
    select: { familyId: true, assuranceCredentialId: true },
  })
  if (sessions.length === 0) return []
  const proofs = await db.uoaAssuranceCredential.findMany({
    where: { familyId: { in: sessions.map((session) => session.familyId) }, subject: user.uoaSub,
      organizationId: organization.externalOrgId, teamId: team.externalTeamId,
      revokedAt: null, expiresAt: { gt: now } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, subject: true, organizationId: true, teamId: true, tokenVersion: true },
  })
  const current = new Set(sessions.map((session) => session.assuranceCredentialId))
  return [...proofs.filter((proof) => current.has(proof.id)), ...proofs.filter((proof) => !current.has(proof.id))]
    .slice(0, OPEN_SIGN_IN_LIMIT)
    .map((proof) => ({ subject: proof.subject, organizationId: proof.organizationId, teamId: proof.teamId,
      tokenVersion: proof.tokenVersion, assuranceCredentialId: proof.id }))
}
