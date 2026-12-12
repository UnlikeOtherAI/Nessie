import type { PrismaClient } from '@prisma/client'
import type { UoaRosterDeps } from './uoa-org-roster.js'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { listTeamMembers } from './uoa-org-roster-pages.js'
import { resolveUoaRosterTeam, withUoaRosterSubjectAssertion } from './uoa-org-roster.js'
import { resolveLocalUserIdsByUoaSub } from './roster-local-identity.js'

/** Called only after the saved source owner's live entitlement has been verified. */
export const readLinearSourceTeamUsers = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; userId: string; uoaIdentity?: UoaSessionIdentity },
  rosterDeps: UoaRosterDeps = {},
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
  const identity = input.uoaIdentity
  if (!identity?.assuranceCredentialId || !rosterDeps.assuranceResolver) {
    throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
  }
  const deps = await withUoaRosterSubjectAssertion(team, identity, rosterDeps)
  const subjects = new Set<string>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  for (let page = 0; page < 50; page += 1) {
    const rows = await listTeamMembers(team, { limit: 100, status: 'ACTIVE', ...(cursor ? { cursor } : {}) }, deps)
    for (const person of rows.items) {
      if (person.orgRole === null) continue
      if (!person.orgRole || !['owner', 'admin', 'member'].includes(person.orgRole)) {
        throw new Error('UOA_AUTHORIZATION_UNAVAILABLE')
      }
      subjects.add(person.uoaSub)
    }
    if (!rows.meta.hasMore) {
      const references = await resolveLocalUserIdsByUoaSub(prisma, input.organizationId, [...subjects])
      return new Set(references.values())
    }
    const next = rows.meta.nextCursor
    if (!next || cursors.has(next)) throw new Error('UOA_AUTHORIZATION_UNAVAILABLE')
    cursors.add(next); cursor = next
  }
  throw new Error('UOA_AUTHORIZATION_UNAVAILABLE')
}
