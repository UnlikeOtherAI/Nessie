import type { AuthorizedActionContext } from '@nessie/schemas'
import { listOrganisationMembers, listTeamMembers, readSmsDirectory,
  resolveUoaRosterTeam, withUoaOrgRosterSubjectAssertion,
  withUoaRosterSubjectAssertion } from '@nessie/team-admin'
import type { SmsAuthorityDeps } from './sms-authority.js'

/** Resolve the owners appearing in this directory response from their live UOA roster. */
export const namePersonalNumbers = async (
  deps: SmsAuthorityDeps, actor: AuthorizedActionContext,
  directory: Awaited<ReturnType<typeof readSmsDirectory>>, teamId?: string,
) => {
  const missing = new Set(directory.numbers.flatMap((number) =>
    number.personalOwnerSubject ? [number.personalOwnerSubject] : []))
  if (!missing.size) return directory
  const { prisma, uoaAssuranceResolver: assuranceResolver } = deps
  const org = await prisma.organization.findUniqueOrThrow({ where: {
    id: actor.tenant.organizationId,
  }, select: { externalOrgId: true } })
  if (!org.externalOrgId || !actor.actionContext.uoaIdentity) {
    throw new Error('PERSONAL_OWNER_ROSTER_UNAVAILABLE')
  }
  const team = teamId ? await resolveUoaRosterTeam(prisma, {
    organizationId: actor.tenant.organizationId, teamId,
  }) : null
  if (teamId && !team) throw new Error('PERSONAL_OWNER_TEAM_UNAVAILABLE')
  const access = team ? await withUoaRosterSubjectAssertion(team,
    actor.actionContext.uoaIdentity, { assuranceResolver }) : await withUoaOrgRosterSubjectAssertion(
    org.externalOrgId, actor.actionContext.uoaIdentity, { assuranceResolver })
  const names = new Map<string, string>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  for (let pageIndex = 0; pageIndex < 50 && missing.size; pageIndex += 1) {
    const query = { status: 'ACTIVE', limit: 100, ...(cursor ? { cursor } : {}) }
    const page = team ? await listTeamMembers(team, query, access)
      : await listOrganisationMembers(org.externalOrgId, query, access)
    for (const member of page.items) {
      if (missing.has(member.uoaSub) && member.displayName) {
        names.set(member.uoaSub, member.displayName)
        missing.delete(member.uoaSub)
      }
    }
    if (!page.meta.hasMore) break
    const next = page.meta.nextCursor
    if (!next || cursors.has(next)) throw new Error('PERSONAL_OWNER_ROSTER_INCOMPLETE')
    cursors.add(next)
    cursor = next
  }
  return { ...directory, numbers: directory.numbers.map((number) => ({ ...number,
    personalOwnerName: number.personalOwnerSubject
      ? names.get(number.personalOwnerSubject) ?? null : null,
  })) }
}
