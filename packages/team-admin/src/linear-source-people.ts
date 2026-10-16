import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { UoaEntitlementAuthorizationError } from '@nessie/runtime'
import { listTeamMembers } from './uoa-org-roster-pages.js'
import { resolveUoaRosterTeam, withUoaRosterSubjectAssertion } from './uoa-org-roster.js'
import { resolveLocalUserIdsByUoaSub } from './roster-local-identity.js'

/** Called only after the saved source owner's live entitlement has been verified. */
export const readLinearSourceTeamUsers = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; userId: string; uoaIdentity?: UoaSessionIdentity },
): Promise<Set<string>> => {
  const organization = await prisma.organization.findUniqueOrThrow({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  if (!organization.externalOrgId) {
    // Only a genuinely unbound install owns its own membership records.
    const members = await prisma.teamMember.findMany({ where: { teamId: input.teamId,
      user: { organizationMembers: { some: { organizationId: input.organizationId, deactivatedAt: null } } } },
    select: { userId: true } })
    return new Set(members.map(row => row.userId))
  }
  const team = await resolveUoaRosterTeam(prisma, input)
  if (!team) throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
  let identity = input.uoaIdentity
  if (!identity) {
    const link = await prisma.productAccountLink.findUnique({ where: {
      organizationId_userId_productSlug: {
        organizationId: input.organizationId, userId: input.userId, productSlug: 'nessie',
      },
    }, select: { activeOrgId: true, activeTeamId: true, uoaSub: true, uoaTokenVersion: true, status: true } })
    if (link?.status !== 'linked' || link.activeOrgId !== organization.externalOrgId || !link.activeTeamId
      || !link.uoaSub || link.uoaTokenVersion === null) throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
    identity = { organizationId: link.activeOrgId, teamId: link.activeTeamId, subject: link.uoaSub,
      tokenVersion: link.uoaTokenVersion }
  }
  const deps = withUoaRosterSubjectAssertion(team, identity)
  const subjects = new Set<string>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  for (let page = 0; page < 50; page += 1) {
    const rows = await listTeamMembers(team, { limit: 100, status: 'ACTIVE', ...(cursor ? { cursor } : {}) }, deps)
    for (const person of rows.items) subjects.add(person.uoaSub)
    if (!rows.meta.hasMore) {
      const references = await resolveLocalUserIdsByUoaSub(prisma, input.organizationId, [...subjects])
      return new Set(references.values())
    }
    const next = rows.meta.nextCursor
    if (!next || cursors.has(next)) throw new UoaEntitlementAuthorizationError('unavailable')
    cursors.add(next); cursor = next
  }
  throw new UoaEntitlementAuthorizationError('unavailable')
}
