import type { AuthorizedActionContext } from '@nessie/schemas'
import type { RouteDeps } from '../../routes/types.js'
import { listOrganisationMembers, withUoaOrgRosterSubjectAssertion, UoaRosterRejectedError,
  UoaRosterIdentityError, UoaRosterUnavailableError } from '../uoa-org-roster.js'
import { agentGrantDeps } from './agent-connection-grant.js'
import { standingTeams, TeamDirectoryError } from './standing-teams.js'

/** An administrator can end incoming access even before the program makes its first call here. */
export async function discoverOrgProgramAccess(deps: RouteDeps, actor: AuthorizedActionContext, credentialId?: string) {
  const { prisma } = deps
  const organizationId = actor.tenant.organizationId
  const where = { id: credentialId, allTeams: true, revokedAt: null, expiresAt: { gt: new Date() },
    organizationId: { not: organizationId }, NOT: [
      { reachedOrgIds: { has: organizationId } }, { blockedOrgIds: { has: organizationId } },
    ] }
  if (!await prisma.agentAccessCredential.count({ where })) return true
  const organization = await prisma.organization.findUniqueOrThrow({ where: { id: organizationId },
    select: { externalOrgId: true } })
  let userFilter
  if (organization.externalOrgId) {
    const external = organization.externalOrgId
    try {
      const roster = await withUoaOrgRosterSubjectAssertion(external, actor.actionContext.uoaIdentity,
        { assuranceResolver: deps.uoaAssuranceResolver })
      const subjects: string[] = []
      let cursor: string | undefined
      do {
        const page = await listOrganisationMembers(external, { limit: 100, cursor }, roster)
        subjects.push(...page.items.map(member => member.uoaSub))
        cursor = page.meta.nextCursor ?? undefined
      } while (cursor)
      userFilter = { user: { uoaSub: { in: subjects } } }
    } catch (error) {
      if (error instanceof UoaRosterUnavailableError || error instanceof UoaRosterRejectedError
        || error instanceof UoaRosterIdentityError) return false
      throw error
    }
  } else {
    const members = await prisma.organizationMember.findMany({ where: { organizationId, deactivatedAt: null },
      select: { userId: true } })
    userFilter = { userId: { in: members.map(member => member.userId) } }
  }
  const candidates = await prisma.agentAccessCredential.findMany({ where: { ...where, ...userFilter } })
  let complete = true
  for (const credential of candidates) {
    try {
      // Standing discovery records the organisations authorised by the live grant without touching its idle clock.
      await standingTeams(prisma, credential, agentGrantDeps(deps), undefined, false)
    } catch (error) {
      if (!(error instanceof TeamDirectoryError)) throw error
      if (error.retryable) complete = false
    }
  }
  return complete
}
