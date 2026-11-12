import type { PrismaClient } from '@prisma/client'
import type { MemberRosterPermissions, TeamMemberRecord, UoaSessionIdentity } from '@nessie/schemas'
import { listOrganisationMembers, withUoaOrgRosterSubjectAssertion } from './uoa-org-members.js'
import { listTeamMembers } from './uoa-org-roster-pages.js'
import { withUoaRosterSubjectAssertion, type UoaRosterListQuery, type UoaRosterPage } from './uoa-org-roster.js'
import type { UoaRosterDeps, UoaRosterTeam } from './uoa-org-request.js'

type MemberPage = UoaRosterPage<TeamMemberRecord, MemberRosterPermissions>

/** Only the live scoped readers below may join UOA's admitted subjects to product references. */
const attachLocalReferences = async (prisma: PrismaClient, page: MemberPage): Promise<MemberPage> => {
  const subjects = [...new Set(page.items.map(member => member.uoaSub))]
  if (subjects.length === 0) return page
  const users = await prisma.user.findMany({
    where: { uoaSub: { in: subjects } },
    select: { id: true, uoaSub: true },
  })
  const ids = new Map(users.map(user => [user.uoaSub, user.id]))
  return { ...page, items: page.items.map(member => {
    const userId = ids.get(member.uoaSub)
    return userId ? { ...member, userId } : member
  }) }
}

/**
 * Read one authorised page, then attach stable local references. The original
 * caller's custody authorises the exact upstream scope; local membership rows
 * are neither required nor an authority. Pagination and permissions remain UOA's.
 * This is not a bare-subject resolver: an arbitrary subject cannot skip the read.
 */
export const listTeamMembersWithLocalReferences = async (
  prisma: PrismaClient,
  input: { team: UoaRosterTeam; identity: UoaSessionIdentity | undefined; query?: UoaRosterListQuery },
  deps: UoaRosterDeps = {},
): Promise<MemberPage> => attachLocalReferences(prisma, await listTeamMembers(
  input.team, input.query ?? {}, await withUoaRosterSubjectAssertion(input.team, input.identity, deps),
))

/** Organisation administration is a separate live scope, never a product-team directory. */
export const listOrganisationMembersWithLocalReferences = async (
  prisma: PrismaClient,
  input: { externalOrgId: string; identity: UoaSessionIdentity | undefined; query?: UoaRosterListQuery },
  deps: UoaRosterDeps = {},
): Promise<MemberPage> => attachLocalReferences(prisma, await listOrganisationMembers(
  input.externalOrgId, input.query ?? {},
  await withUoaOrgRosterSubjectAssertion(input.externalOrgId, input.identity, deps),
))
