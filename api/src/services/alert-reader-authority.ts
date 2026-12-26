import type { Prisma, PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { UserAlertReaderAuthority } from '@nessie/db'
import { UoaSessionAdmissionError } from './uoa-session-admission.js'
import { requestAdmissionFactsOf } from './request-admission-cache.js'

export type AlertReaderInput = {
  organizationId: string
  teamId: string
  userId: string
  sourceActor?: AuthorizedActionContext
}

/**
 * One request's admitted alert reader: everything the bell's reads need from
 * the reader's current authority, decided from one consumed receipt.
 */
export type AlertReader = {
  /** `visibleUserAlertWhere`'s current UOA admission; absent for an unbound local organisation. */
  currentAuthority?: UserAlertReaderAuthority
  /** Request-bound UOA check, needed only if the read can include a financial notice. */
  loadBillingAuthority?: () => Promise<Pick<UserAlertReaderAuthority, 'billingManager' | 'billingScopeKey'>>
  /** The teams whose announcements the reader may see now: the selected team, or none. */
  currentTeamIds: string[]
  /** Every team the reader's current UOA entitlement names, for announcement backfill. */
  uoaTeamIds?: readonly string[]
}

/** Raised when the reader's current membership could not be checked; the route answers 503. */
export class AlertReaderMembershipUnavailableError extends Error {}

type Decision = Awaited<ReturnType<typeof consumeActorHumanAuthority>>

const refuseUnlessReaderScope = (actor: AuthorizedActionContext, input: AlertReaderInput): void => {
  const effectiveUserId = actor.actionContext.effectiveUserId
    ?? (actor.actor.actorType === 'user' ? actor.actor.actorId : undefined)
  if (effectiveUserId !== input.userId || actor.tenant.organizationId !== input.organizationId
    || (actor.tenant.teamId ?? actor.actionContext.teamId) !== input.teamId) {
    throw new UoaSessionAdmissionError('refused')
  }
}

/** The authority a consumed decision grants this reader, or the refusal it amounts to. */
const authorityFrom = (
  decision: Decision, input: AlertReaderInput, externalOrgId: string | null,
): UserAlertReaderAuthority | undefined => {
  if (decision.status !== 'allowed') throw new UoaSessionAdmissionError(
    decision.status === 'unavailable' || decision.status === 'expired' ? 'unavailable' : 'refused')
  const live = decision.entitlements
  if (live.organizationId !== input.organizationId || live.userId !== input.userId) {
    throw new UoaSessionAdmissionError('refused')
  }
  if (!externalOrgId) {
    if (live.kind !== 'local') throw new UoaSessionAdmissionError('refused')
    return undefined
  }
  if (live.kind !== 'uoa' || !live.teamIds.includes(input.teamId)) throw new UoaSessionAdmissionError('refused')
  return { organizationId: input.organizationId, userId: input.userId,
    teamId: input.teamId, organizationRole: live.organizationRole }
}

/** Consume the request's existing app-owned receipt; no HTTP or later-login reconstruction. */
export const consumeAlertReaderAuthority = async (
  prisma: PrismaClient | Prisma.TransactionClient, input: AlertReaderInput,
): Promise<UserAlertReaderAuthority | undefined> => {
  const organization = await prisma.organization.findUnique({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  if (!organization) throw new UoaSessionAdmissionError('refused')
  const actor = input.sourceActor
  if (!actor) {
    if (organization.externalOrgId) throw new UoaSessionAdmissionError('refused')
    return undefined // The query still requires current unbound local membership.
  }
  refuseUnlessReaderScope(actor, input)
  return authorityFrom(await consumeActorHumanAuthority(prisma, actor), input, organization.externalOrgId)
}

/**
 * Admit a bell read once per request. The visibility authority, the
 * announcement teams and the backfill's team list all come from the same
 * consumed receipt, so a list or summary read checks authority once rather than
 * once per question it asks.
 */
export const admitAlertReader = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, input: AlertReaderInput,
): Promise<AlertReader> => {
  refuseUnlessReaderScope(actor, input)
  const admitted = requestAdmissionFactsOf(actor)
  const knownOrg = admitted && admitted.organizationId === input.organizationId
    ? { externalOrgId: admitted.externalOrgId }
    : undefined
  const mayBeLocalUser = actor.actor.actorType === 'user' && (knownOrg ? !knownOrg.externalOrgId : !actor.actionContext.uoaIdentity)
  const [organization, decision, localTeams] = await Promise.all([
    knownOrg !== undefined
      ? Promise.resolve(knownOrg)
      : prisma.organization.findUnique({ where: { id: input.organizationId }, select: { externalOrgId: true } }),
    consumeActorHumanAuthority(prisma, actor),
    mayBeLocalUser
      ? prisma.teamMember.findMany({ where: { userId: input.userId, teamId: input.teamId,
          team: { project: { organizationId: input.organizationId } } }, select: { teamId: true } })
      : Promise.resolve(null),
  ])
  if (!organization) throw new UoaSessionAdmissionError('refused')
  if (decision.status === 'unavailable' && organization.externalOrgId) throw new AlertReaderMembershipUnavailableError()
  const currentAuthority = authorityFrom(decision, input, organization.externalOrgId)
  if (currentAuthority) {
    const teamIds = decision.status === 'allowed' && decision.entitlements.kind === 'uoa'
      ? decision.entitlements.teamIds : []
    return { currentAuthority, currentTeamIds: [input.teamId], uoaTeamIds: teamIds }
  }
  // An unbound local reader sees the selected team's announcements while a member of it.
  if (actor.actor.actorType !== 'user') return { currentTeamIds: [] }
  const teams = localTeams ?? await prisma.teamMember.findMany({ where: { userId: input.userId, teamId: input.teamId,
    team: { project: { organizationId: input.organizationId } } }, select: { teamId: true } })
  return { currentTeamIds: teams.map(team => team.teamId) }
}
