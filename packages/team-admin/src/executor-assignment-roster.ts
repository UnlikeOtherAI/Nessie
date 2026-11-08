import { prepareExecutorSharingPeople, type PreparedExecutorSharingPeople } from '@nessie/executor-manage'
import { actorHumanAssuranceResolver, consumeActorHumanAuthority, ensureUoaPrincipalReference } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { UoaRosterIdentityError } from './uoa-org-roster.js'
import type { PrismaClient } from '@prisma/client'
import type { TeamMemberRecord, UoaSessionIdentity } from '@nessie/schemas'
import type { UoaAssuranceResolver } from '@nessie/runtime'
import { withUoaRosterSubjectAssertion, type UoaRosterDeps } from './uoa-org-roster.js'
import { listTeamMembers } from './uoa-org-roster-pages.js'

/** One fresh subject-bound exact-team roster for computer grants, before effect locks. */
type RosterInput = { externalOrgId: string; externalTeamId: string; identity: UoaSessionIdentity;
  assuranceResolver?: UoaAssuranceResolver }

const loadCurrentTeamMembers = async (input: RosterInput, transport: UoaRosterDeps) => {
  const target = { externalOrgId: input.externalOrgId, externalTeamId: input.externalTeamId }
  const proof = await withUoaRosterSubjectAssertion(target, input.identity,
    { ...transport, assuranceResolver: input.assuranceResolver ?? transport.assuranceResolver })
  const members: TeamMemberRecord[] = []
  const cursors = new Set<string>()
  let cursor: string | undefined
  for (let pageNumber = 0; pageNumber < 50; pageNumber++) {
    const page = await listTeamMembers(target, { status: 'ACTIVE', limit: 100, ...(cursor ? { cursor } : {}) }, proof)
    members.push(...page.items)
    if (!page.meta.hasMore) return members
    if (!page.meta.nextCursor || cursors.has(page.meta.nextCursor)) break
    cursor = page.meta.nextCursor
    cursors.add(cursor)
  }
  throw new UoaRosterIdentityError('The current team directory is incomplete.')
}

export const prepareExecutorAssignmentRoster = async (
  prisma: PrismaClient, actor: AuthorizedActionContext,
  load: (input: RosterInput) => Promise<TeamMemberRecord[]> = input => loadCurrentTeamMembers(input, {}),
): Promise<PreparedExecutorSharingPeople | undefined> => {
  const organization = await prisma.organization.findUnique({ where: { id: actor.tenant.organizationId },
    select: { externalOrgId: true } })
  if (!organization || (organization.externalOrgId !== null
    && (!organization.externalOrgId || organization.externalOrgId !== organization.externalOrgId.trim()))) {
    throw new UoaRosterIdentityError('The selected organisation binding is unavailable.')
  }
  if (organization.externalOrgId === null) return undefined
  const identity = actor.actionContext.uoaIdentity
  const current = await consumeActorHumanAuthority(prisma, actor)
  const team = actor.tenant.teamId ? await prisma.team.findFirst({ where: { id: actor.tenant.teamId,
    project: { organizationId: actor.tenant.organizationId }, systemManaged: false },
    select: { externalOrgId: true, externalTeamId: true } }) : null
  if (!identity || current.status !== 'allowed' || current.entitlements.kind !== 'uoa'
    || !actor.tenant.teamId || !current.entitlements.teamIds.includes(actor.tenant.teamId)
    || identity.organizationId !== organization.externalOrgId || team?.externalOrgId !== organization.externalOrgId
    || !team.externalTeamId || identity.teamId !== team.externalTeamId) {
    throw new UoaRosterIdentityError('Select a current UOA team.')
  }
  return prepareExecutorSharingPeople(actor, async () => {
    const members = await load({ externalOrgId: identity.organizationId,
      externalTeamId: identity.teamId, identity, assuranceResolver: actorHumanAssuranceResolver(actor) })
    const subjects = new Set<string>()
    const people = []
    for (const member of members) {
      const subject = member.uoaSub
      if (!subject || subject !== subject.trim() || subjects.has(subject)) {
        throw new UoaRosterIdentityError('The current team directory has an invalid subject binding.')
      }
      subjects.add(subject)
      if (member.status !== 'ACTIVE' || !['owner', 'admin', 'member'].includes(member.orgRole ?? '')
        || !['owner', 'admin', 'member'].includes(member.teamRole ?? '')) continue
      // Only the exact admitted subject becomes a stable FK anchor; no profile or membership writes.
      const reference = await ensureUoaPrincipalReference(prisma, subject)
      people.push({ userId: reference.id, uoaSub: subject,
        name: member.displayName ?? null, email: member.email ?? null })
    }
    return people
  })
}
