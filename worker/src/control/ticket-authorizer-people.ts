import type { Prisma, PrismaClient } from '@prisma/client'
import { consumePrivateTicketOwnerGrant, type HumanAuthorityAdmission } from '@nessie/runtime'
import { isAdminRole, type ScheduledTriggerLaunchOrigin } from '@nessie/schemas'
import { canMemberEditProjectBoards, listTeamMembers, withUoaRosterSubjectAssertion,
  UoaRosterIdentityError, UoaRosterRejectedError } from '@nessie/team-admin'
import { HumanAuthorityDeferredError } from '../run/human-authority.js'
import type { TicketWorkTrigger } from './ticket-work-seam.js'

export type TicketAuthorizerPeople = ReadonlyMap<string, { displayName: string | null; organizationRole: string }>

/** Existing exact-team roster, read as the original authorizer before product locks. */
export const readTicketAuthorizerPeople = async (
  prisma: PrismaClient, trigger: Pick<TicketWorkTrigger, 'id' | 'ownerOrigin' | 'ownerGrant'>,
  admission?: HumanAuthorityAdmission,
): Promise<TicketAuthorizerPeople> => {
  const origin = trigger.ownerOrigin
  if (!origin?.uoaIdentity || !admission?.assuranceResolver) throw new HumanAuthorityDeferredError('unavailable')
  if (!trigger.ownerGrant) throw new HumanAuthorityDeferredError('denied')
  const current = await consumePrivateTicketOwnerGrant(prisma, trigger.ownerGrant, {
    ownerUserId: origin.userId, organizationId: origin.organizationId, teamId: origin.teamId,
    origin, triggerId: trigger.id,
  })
  if (current.status !== 'allowed') throw new HumanAuthorityDeferredError(
    current.status === 'denied' ? 'denied' : 'unavailable')
  const team = await prisma.team.findFirst({ where: { id: origin.teamId,
    project: { organizationId: origin.organizationId }, externalOrgId: origin.uoaIdentity.organizationId,
    externalTeamId: origin.uoaIdentity.teamId }, select: { externalOrgId: true, externalTeamId: true } })
  if (!team?.externalOrgId || !team.externalTeamId) throw new HumanAuthorityDeferredError('denied')
  const target = { externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId }
  try {
    const deps = await withUoaRosterSubjectAssertion(target, origin.uoaIdentity,
      { assuranceResolver: admission.assuranceResolver })
    const people = new Map<string, { displayName: string | null; organizationRole: string }>()
    const cursors = new Set<string>()
    const seenSubjects = new Set<string>()
    let cursor: string | undefined
    for (let pageNumber = 0; pageNumber < 50; pageNumber++) {
      const authority = await consumePrivateTicketOwnerGrant(prisma, trigger.ownerGrant, {
        ownerUserId: origin.userId, organizationId: origin.organizationId, teamId: origin.teamId,
        origin, triggerId: trigger.id,
      })
      if (authority.status !== 'allowed') throw new HumanAuthorityDeferredError(
        authority.status === 'denied' ? 'denied' : 'unavailable')
      const page = await listTeamMembers(target, { status: 'ACTIVE', limit: 100, ...(cursor ? { cursor } : {}) }, deps)
      for (const member of page.items) {
        if (seenSubjects.has(member.uoaSub)) throw new HumanAuthorityDeferredError('unavailable')
        seenSubjects.add(member.uoaSub)
        if (member.orgRole === null) {
          if (member.uoaSub === origin.uoaIdentity.subject) throw new HumanAuthorityDeferredError('denied')
          continue
        }
        if (!member.orgRole || !['owner', 'admin', 'member'].includes(member.orgRole)) {
          throw new HumanAuthorityDeferredError('unavailable')
        }
        people.set(member.uoaSub, { displayName: member.displayName ?? null, organizationRole: member.orgRole })
      }
      if (!page.meta.hasMore) {
        if (!people.has(origin.uoaIdentity.subject)) throw new HumanAuthorityDeferredError('denied')
        return people
      }
      if (!page.meta.nextCursor || cursors.has(page.meta.nextCursor)) break
      cursor = page.meta.nextCursor
      cursors.add(cursor)
    }
  } catch (error) {
    if (error instanceof HumanAuthorityDeferredError) throw error
    throw new HumanAuthorityDeferredError(error instanceof UoaRosterIdentityError
      || error instanceof UoaRosterRejectedError ? 'denied' : 'unavailable')
  }
  throw new HumanAuthorityDeferredError('unavailable')
}

/** Reader membership facts do not carry the authorizer's proof as that reader. */
export const resolveTicketAuthorizerPerson = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { organizationId: string; projectId: string; userId: string;
    ownerOrigin?: ScheduledTriggerLaunchOrigin; ownerPeople?: TicketAuthorizerPeople },
): Promise<{ name: string | null; editor: boolean }> => {
  const organization = await prisma.organization.findUnique({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  if (!organization) throw new HumanAuthorityDeferredError('denied')
  const user = await prisma.user.findUnique({ where: { id: input.userId },
    select: { uoaSub: true, displayName: true } })
  if (!organization.externalOrgId) {
    return { name: user?.uoaSub === null ? user.displayName : null,
      editor: await canMemberEditProjectBoards(prisma, input) }
  }
  const origin = input.ownerOrigin
  if (!origin || !input.ownerPeople || origin.organizationId !== input.organizationId) {
    throw new HumanAuthorityDeferredError('denied')
  }
  const member = user?.uoaSub ? input.ownerPeople.get(user.uoaSub) : null
  if (!member) return { name: null, editor: false }
  const liveEntitlements = { kind: 'uoa' as const, organizationId: input.organizationId, userId: input.userId,
    organizationRole: member.organizationRole, teamIds: [origin.teamId], teamRoles: {} }
  return { name: member.displayName, editor: await canMemberEditProjectBoards(prisma, {
    organizationId: input.organizationId, projectId: input.projectId, userId: input.userId, teamId: origin.teamId,
    isOrganizationAdmin: isAdminRole(member.organizationRole), liveEntitlements,
  }) }
}
