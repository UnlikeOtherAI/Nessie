import type { AgentMailbox, PrismaClient } from '@prisma/client'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { listTeamMembers, UoaRosterIdentityError, UoaRosterRejectedError,
  withUoaRosterSubjectAssertion } from '@nessie/team-admin'

import { HumanAuthorityDeferredError } from '../../run/human-authority.js'
import { mailboxExecutionOrigin } from './authority.js'

export type RosterMailbox = Pick<AgentMailbox, 'id' | 'organizationId' | 'teamId' | 'inferenceOrigin'
  | 'principalUserId' | 'createdByUserId'>

/** One active member of the mailbox's team with an address: who they are and where mail reaches them. */
export type RosterMember = { email: string; uoaSub: string | null; localUserId: string | null }

const MAX_ROSTER_PAGES = 50

/**
 * Walk the active members of the mailbox's team who have an address, until
 * `visit` answers true (found what it wanted). Team membership and people's
 * addresses are UnlikeOtherAI's, so a bound organisation's roster is read live
 * as the person who turned the mailbox on, never copied into Nessie; an unbound
 * install asks its own membership. Answers whether `visit` stopped the walk.
 * Every failure to read is deferred, never read as "nobody".
 */
export const walkMailboxTeamRoster = async (
  prisma: PrismaClient, mailbox: RosterMailbox, admission: HumanAuthorityAdmission | undefined,
  visit: (member: RosterMember) => boolean,
): Promise<boolean> => {
  const organization = await prisma.organization.findUnique({ where: { id: mailbox.organizationId },
    select: { externalOrgId: true } })
  if (!organization) throw new HumanAuthorityDeferredError('denied')
  if (!organization.externalOrgId) {
    const members = await prisma.teamMember.findMany({ where: { teamId: mailbox.teamId, user: {
      email: { not: null },
      organizationMembers: { some: { organizationId: mailbox.organizationId, deactivatedAt: null } },
    } }, select: { user: { select: { email: true, id: true, uoaSub: true } } } })
    return members.some(({ user }) => user.email !== null
      && visit({ email: user.email, localUserId: user.id, uoaSub: user.uoaSub }))
  }
  const { origin } = mailboxExecutionOrigin(mailbox)
  if (!origin?.uoaIdentity || !admission?.assuranceResolver) throw new HumanAuthorityDeferredError('unavailable')
  const team = await prisma.team.findFirst({ where: { id: mailbox.teamId,
    project: { organizationId: mailbox.organizationId }, externalOrgId: origin.uoaIdentity.organizationId,
    externalTeamId: origin.uoaIdentity.teamId }, select: { externalOrgId: true, externalTeamId: true } })
  if (!team?.externalOrgId || !team.externalTeamId) throw new HumanAuthorityDeferredError('denied')
  const target = { externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId }
  try {
    const deps = await withUoaRosterSubjectAssertion(target, origin.uoaIdentity,
      { assuranceResolver: admission.assuranceResolver })
    const cursors = new Set<string>()
    let cursor: string | undefined
    for (let page = 0; page < MAX_ROSTER_PAGES; page++) {
      const result = await listTeamMembers(target, { status: 'ACTIVE', limit: 100, ...(cursor ? { cursor } : {}) }, deps)
      if (result.items.some((member) => member.orgRole !== null && member.email
        && visit({ email: member.email, localUserId: member.userId ?? null, uoaSub: member.uoaSub }))) return true
      if (!result.meta.hasMore) return false
      if (!result.meta.nextCursor || cursors.has(result.meta.nextCursor)) break
      cursor = result.meta.nextCursor
      cursors.add(cursor)
    }
  } catch (error) {
    if (error instanceof HumanAuthorityDeferredError) throw error
    throw new HumanAuthorityDeferredError(error instanceof UoaRosterIdentityError
      || error instanceof UoaRosterRejectedError ? 'denied' : 'unavailable')
  }
  // A roster that never ends is not an answer; retry rather than refuse a member.
  throw new HumanAuthorityDeferredError('unavailable')
}
