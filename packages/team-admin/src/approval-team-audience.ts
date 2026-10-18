import type { Prisma, PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority, ensureUoaPrincipalReference, type UoaAssuranceResolver } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { withUoaRosterSubjectAssertion, UoaRosterRejectedError,
  UoaRosterIdentityError } from './uoa-org-roster.js'
import { listTeamMembers } from './uoa-org-roster-pages.js'

export type ApprovalAudienceMember = { userId: string; role: string; uoaMembershipVerified: true }
export class ApprovalTeamAudienceError extends Error {
  constructor(readonly status: 'denied' | 'unavailable') { super(`Approval audience ${status}`) }
}
declare const audienceBrand: unique symbol
export type PreparedApprovalTeamAudience = { readonly [audienceBrand]: true }
type Prepared = { actor: AuthorizedActionContext; organizationId: string; teamId: string;
  members: ApprovalAudienceMember[] }
const prepared = new WeakMap<PreparedApprovalTeamAudience, Prepared>()

/** Read before locks, as the original author. The opaque receipt never survives serialization. */
export const prepareApprovalTeamAudience = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, resolver?: UoaAssuranceResolver,
): Promise<PreparedApprovalTeamAudience> => {
  const organizationId = actor.tenant.organizationId
  const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
  if (!teamId) throw new ApprovalTeamAudienceError('denied')
  const current = await consumeActorHumanAuthority(prisma, actor)
  if (current.status !== 'allowed') throw new ApprovalTeamAudienceError(
    current.status === 'unavailable' ? 'unavailable' : 'denied')
  if (current.entitlements.kind !== 'uoa' || !current.entitlements.teamIds.includes(teamId)) {
    throw new ApprovalTeamAudienceError('denied')
  }
  const team = await prisma.team.findFirst({ where: { id: teamId, project: { organizationId } },
    select: { externalOrgId: true, externalTeamId: true } })
  if (!team?.externalOrgId || !team.externalTeamId) throw new ApprovalTeamAudienceError('denied')
  const target = { externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId }
  const members: ApprovalAudienceMember[] = []
  const subjects = new Set<string>()
  let authorActive = false
  try {
    const deps = await withUoaRosterSubjectAssertion(target, actor.actionContext.uoaIdentity,
      { assuranceResolver: resolver })
    let cursor: string | undefined
    const cursors = new Set<string>()
    for (let pageNumber = 0; pageNumber < 50; pageNumber++) {
      const page = await listTeamMembers(target, { status: 'ACTIVE', limit: 100, ...(cursor ? { cursor } : {}) }, deps)
      for (const member of page.items) {
        if (subjects.has(member.uoaSub)) throw new ApprovalTeamAudienceError('unavailable')
        subjects.add(member.uoaSub)
        const isAuthor = member.uoaSub === actor.actionContext.uoaIdentity!.subject
        if (member.orgRole === null) {
          if (isAuthor) throw new ApprovalTeamAudienceError('denied')
          continue
        }
        if (!member.orgRole || !['owner', 'admin', 'member'].includes(member.orgRole)) {
          throw new ApprovalTeamAudienceError('unavailable')
        }
        if (isAuthor) authorActive = true
        const reference = await ensureUoaPrincipalReference(prisma, member.uoaSub)
        members.push({ userId: reference.id, role: member.orgRole, uoaMembershipVerified: true })
      }
      if (!page.meta.hasMore) {
        if (!authorActive) throw new ApprovalTeamAudienceError('denied')
        const receipt = Object.freeze(Object.create(null)) as PreparedApprovalTeamAudience
        prepared.set(receipt, { actor, organizationId, teamId, members })
        return receipt
      }
      if (!page.meta.nextCursor || cursors.has(page.meta.nextCursor)) break
      cursor = page.meta.nextCursor
      cursors.add(cursor)
    }
  } catch (error) {
    if (error instanceof ApprovalTeamAudienceError) throw error
    throw new ApprovalTeamAudienceError(error instanceof UoaRosterRejectedError
      || error instanceof UoaRosterIdentityError ? 'denied' : 'unavailable')
  }
  throw new ApprovalTeamAudienceError('unavailable')
}

/** Consume original custody/current entitlement under the delivery transaction, without HTTP. */
export const consumeApprovalTeamAudience = async (
  tx: Prisma.TransactionClient, receipt: PreparedApprovalTeamAudience,
  scope: { organizationId: string; teamId: string },
): Promise<ApprovalAudienceMember[]> => {
  const value = prepared.get(receipt)
  if (!value || value.organizationId !== scope.organizationId || value.teamId !== scope.teamId) {
    throw new ApprovalTeamAudienceError('denied')
  }
  const current = await consumeActorHumanAuthority(tx, value.actor)
  if (current.status !== 'allowed') throw new ApprovalTeamAudienceError(
    current.status === 'unavailable' ? 'unavailable' : 'denied')
  if (current.entitlements.kind !== 'uoa' || !current.entitlements.teamIds.includes(scope.teamId)) {
    throw new ApprovalTeamAudienceError('denied')
  }
  return value.members.map(member => ({ ...member }))
}
