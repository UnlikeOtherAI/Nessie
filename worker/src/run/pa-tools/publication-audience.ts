import { ensureUoaPrincipalReference, consumeActorHumanAuthority } from '@nessie/runtime'
import { listTeamMembers, withUoaRosterSubjectAssertion, UoaRosterRejectedError,
  UoaRosterIdentityError } from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { HumanAuthorityDeferredError } from '../human-authority.js'

export type PublicationReader = { userId: string; role: string; uoaMembershipVerified: boolean }

/** Read audience facts as the actual author; never sign as a prospective reader. */
export const readPublicationTeamAudience = async (
  context: Pick<BuiltinToolRuntimeContext, 'prisma' | 'actorContext' | 'uoaAssuranceResolver'>,
  organizationId: string, teamId: string,
): Promise<PublicationReader[]> => {
  const organization = await context.prisma.organization.findUnique({ where: { id: organizationId },
    select: { externalOrgId: true } })
  if (!organization) throw new HumanAuthorityDeferredError('denied')
  if (!organization.externalOrgId) {
    const members = await context.prisma.organizationMember.findMany({ where: { organizationId,
      deactivatedAt: null, user: { uoaSub: null, teamMembers: { some: { teamId } } } },
    select: { role: true, userId: true } })
    if (members.some(member => !member.role)) throw new HumanAuthorityDeferredError('denied')
    return members.map(member => ({ userId: member.userId, role: member.role!, uoaMembershipVerified: false }))
  }
  const actor = context.actorContext
  if (actor.tenant.organizationId !== organizationId
    || (actor.tenant.teamId ?? actor.actionContext.teamId) !== teamId) {
    throw new HumanAuthorityDeferredError('denied')
  }
  const current = await consumeActorHumanAuthority(context.prisma, actor)
  if (current.status !== 'allowed') throw new HumanAuthorityDeferredError(
    current.status === 'unavailable' ? 'unavailable' : 'denied')
  const team = await context.prisma.team.findFirst({ where: { id: teamId, externalOrgId: organization.externalOrgId,
    project: { organizationId } }, select: { externalOrgId: true, externalTeamId: true } })
  if (!team?.externalOrgId || !team.externalTeamId) throw new HumanAuthorityDeferredError('denied')
  const target = { externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId }
  const readers: PublicationReader[] = []
  const subjects = new Set<string>()
  try {
    const deps = await withUoaRosterSubjectAssertion(target, actor.actionContext.uoaIdentity,
      { assuranceResolver: context.uoaAssuranceResolver })
    let cursor: string | undefined
    const cursors = new Set<string>()
    for (let pageNumber = 0; pageNumber < 50; pageNumber++) {
      const page = await listTeamMembers(target, { status: 'ACTIVE', limit: 100, ...(cursor ? { cursor } : {}) }, deps)
      for (const member of page.items) {
        if (subjects.has(member.uoaSub)) throw new HumanAuthorityDeferredError('unavailable')
        subjects.add(member.uoaSub)
        if (!member.orgRole || !['owner', 'admin', 'member'].includes(member.orgRole)) {
          throw new HumanAuthorityDeferredError('denied')
        }
        const reference = await ensureUoaPrincipalReference(context.prisma, member.uoaSub)
        readers.push({ userId: reference.id, role: member.orgRole, uoaMembershipVerified: true })
      }
      if (!page.meta.hasMore) {
        if (!subjects.has(actor.actionContext.uoaIdentity!.subject)) throw new HumanAuthorityDeferredError('denied')
        return readers
      }
      if (!page.meta.nextCursor || cursors.has(page.meta.nextCursor)) break
      cursor = page.meta.nextCursor
      cursors.add(cursor)
    }
  } catch (error) {
    if (error instanceof HumanAuthorityDeferredError) throw error
    throw new HumanAuthorityDeferredError(error instanceof UoaRosterRejectedError
      || error instanceof UoaRosterIdentityError ? 'denied' : 'unavailable')
  }
  throw new HumanAuthorityDeferredError('unavailable')
}
