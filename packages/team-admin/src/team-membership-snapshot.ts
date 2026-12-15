import type { Prisma, PrismaClient } from '@prisma/client'
import { actorHumanAssuranceResolver, consumeActorHumanAuthority,
  ensureUoaPrincipalReference, type UoaAssuranceResolver } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { withUoaRosterSubjectAssertion, UoaRosterRejectedError,
  UoaRosterIdentityError, type UoaRosterDeps } from './uoa-org-roster.js'
import { listTeamMembers } from './uoa-org-roster-pages.js'

export type TeamMembershipSnapshotMember = {
  userId: string; role: string; teamRole?: string; uoaMembershipVerified: true; displayName?: string | null
}
export class TeamMembershipSnapshotError extends Error {
  readonly statusCode: number
  constructor(readonly status: 'denied' | 'unavailable') {
    super(status === 'unavailable' ? 'Team membership could not be checked. Try again shortly.' : 'Your team access has changed.')
    this.statusCode = status === 'unavailable' ? 503 : 403
  }
}
declare const audienceBrand: unique symbol
export type PreparedTeamMembershipSnapshot = { readonly [audienceBrand]: true }
type Prepared = { actor: AuthorizedActionContext; organizationId: string; teamId: string;
  members: TeamMembershipSnapshotMember[] }
const prepared = new WeakMap<PreparedTeamMembershipSnapshot, Prepared>()

/** Read before locks, as the original author. The opaque receipt never survives serialization. */
export const prepareTeamMembershipSnapshot = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, resolver?: UoaAssuranceResolver,
  transport: Pick<UoaRosterDeps, 'fetchImpl' | 'resolveHost'> = {},
  requireCompleteRoster = false,
): Promise<PreparedTeamMembershipSnapshot> => {
  const organizationId = actor.tenant.organizationId
  const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
  if (!teamId) throw new TeamMembershipSnapshotError('denied')
  const current = await consumeActorHumanAuthority(prisma, actor)
  if (current.status !== 'allowed') throw new TeamMembershipSnapshotError(
    current.status === 'unavailable' ? 'unavailable' : 'denied')
  if (current.entitlements.kind !== 'uoa' || !current.entitlements.teamIds.includes(teamId)) {
    throw new TeamMembershipSnapshotError('denied')
  }
  const team = await prisma.team.findFirst({ where: { id: teamId, project: { organizationId } },
    select: { externalOrgId: true, externalTeamId: true } })
  if (!team?.externalOrgId || !team.externalTeamId) throw new TeamMembershipSnapshotError('denied')
  const target = { externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId }
  const members: TeamMembershipSnapshotMember[] = []
  const subjects = new Set<string>()
  let authorActive = false
  try {
    const deps = await withUoaRosterSubjectAssertion(target, actor.actionContext.uoaIdentity,
      { ...transport, assuranceResolver: resolver ?? actorHumanAssuranceResolver(actor) })
    let cursor: string | undefined
    const cursors = new Set<string>()
    for (let pageNumber = 0; pageNumber < 50; pageNumber++) {
      const page = await listTeamMembers(target, { status: 'ACTIVE', limit: 100, ...(cursor ? { cursor } : {}) }, deps, requireCompleteRoster)
      for (const member of page.items) {
        if (subjects.has(member.uoaSub)) throw new TeamMembershipSnapshotError('unavailable')
        subjects.add(member.uoaSub)
        const isAuthor = member.uoaSub === actor.actionContext.uoaIdentity!.subject
        if (member.orgRole === null) {
          if (isAuthor) throw new TeamMembershipSnapshotError('denied')
          continue
        }
        if (!member.orgRole || !['owner', 'admin', 'member'].includes(member.orgRole)) {
          throw new TeamMembershipSnapshotError('unavailable')
        }
        if (isAuthor) authorActive = true
        const reference = await ensureUoaPrincipalReference(prisma, member.uoaSub)
        members.push({ userId: reference.id, role: member.orgRole, uoaMembershipVerified: true,
          ...(requireCompleteRoster && member.status === 'ACTIVE' ? { teamRole: member.teamRole } : {}),
          displayName: member.displayName ?? null })
      }
      if (!page.meta.hasMore) {
        if (requireCompleteRoster && page.meta.total !== undefined && page.meta.total !== subjects.size)
          throw new TeamMembershipSnapshotError('unavailable')
        if (!authorActive) throw new TeamMembershipSnapshotError('denied')
        const receipt = Object.freeze(Object.create(null)) as PreparedTeamMembershipSnapshot
        prepared.set(receipt, { actor, organizationId, teamId, members })
        return receipt
      }
      if (!page.meta.nextCursor || cursors.has(page.meta.nextCursor)) break
      cursor = page.meta.nextCursor
      cursors.add(cursor)
    }
  } catch (error) {
    if (error instanceof TeamMembershipSnapshotError) throw error
    throw new TeamMembershipSnapshotError(error instanceof UoaRosterRejectedError
      || error instanceof UoaRosterIdentityError ? 'denied' : 'unavailable')
  }
  throw new TeamMembershipSnapshotError('unavailable')
}

/** Consume original custody/current entitlement under the delivery transaction, without HTTP. */
export const consumeTeamMembershipSnapshot = async (
  tx: Prisma.TransactionClient, receipt: PreparedTeamMembershipSnapshot,
  scope: { organizationId: string; teamId: string },
): Promise<TeamMembershipSnapshotMember[]> => {
  const value = prepared.get(receipt)
  if (!value || value.organizationId !== scope.organizationId || value.teamId !== scope.teamId) {
    throw new TeamMembershipSnapshotError('denied')
  }
  const current = await consumeActorHumanAuthority(tx, value.actor)
  if (current.status !== 'allowed') throw new TeamMembershipSnapshotError(
    current.status === 'unavailable' ? 'unavailable' : 'denied')
  if (current.entitlements.kind !== 'uoa' || !current.entitlements.teamIds.includes(scope.teamId)) {
    throw new TeamMembershipSnapshotError('denied')
  }
  return value.members.map(member => ({ ...member }))
}
