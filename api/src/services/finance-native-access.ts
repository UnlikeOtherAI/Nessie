import type { Prisma, PrismaClient } from '@prisma/client'
import { channelInTeamWhere, agentWorkingInTeamWhere } from '@nessie/db'
import { matchesActorAuthorityReference, type AuthorizedActionContext } from '@nessie/schemas'
import { consumeActorHumanAuthority, isExplicitToolGranted, prepareDerivedActorHumanAuthority,
  prepareSavedActorHumanAuthority } from '@nessie/runtime'
import { checkPolicy } from './policy.js'
import { financePolicyActor, requireFinanceHumanAccess, type FinanceAuthorityReject } from './finance-authority.js'

type Db = PrismaClient | Prisma.TransactionClient
export type FinanceNativeRequirement =
  | { resourceType: 'finance_issuer'; action: 'view' | 'admin' }
  | { resourceType: 'finance_invoice'; action: 'view' | 'create' | 'assign' }
  | { resourceType: 'finance_credit'; action: 'view' | 'create' }
  | { resourceType: 'finance_settlement'; action: 'view' | 'create' | 'link' | 'revoke' }
  | { resourceType: 'finance_forecast'; action: 'view' | 'create' }

const actions = {
  finance_issuer: ['view', 'admin'], finance_invoice: ['view', 'create', 'assign'],
  finance_credit: ['view', 'create'], finance_settlement: ['view', 'create', 'link', 'revoke'],
  finance_forecast: ['view', 'create'],
} as const
export type FinanceNativeAccessReason = 'scope_not_found' | 'authority_denied' | 'authority_unavailable'
  | 'pilot_denied' | 'policy_denied' | 'approval_required' | 'delegation_denied' | 'tool_grant_denied'
  | 'disclosure_unrepresentable'

/** Structural refusal only: never a document name, hidden count or provider diagnostic. */
export class FinanceNativeAccessError extends Error {
  readonly status: 'not_found' | 'denied' | 'unavailable'
  readonly statusCode: 403 | 404 | 503
  constructor(readonly reason: FinanceNativeAccessReason) {
    super('FINANCE_NATIVE_' + reason.toUpperCase())
    this.name = 'FinanceNativeAccessError'
    this.status = reason === 'scope_not_found' ? 'not_found'
      : reason === 'authority_unavailable' || reason === 'disclosure_unrepresentable' ? 'unavailable' : 'denied'
    this.statusCode = this.status === 'not_found' ? 404 : this.status === 'unavailable' ? 503 : 403
  }
}
const fail = (reason: FinanceNativeAccessReason): never => { throw new FinanceNativeAccessError(reason) }
const reject: FinanceAuthorityReject = failure => fail(failure === 'not_found' ? 'scope_not_found'
  : failure === 'unavailable' ? 'authority_unavailable' : failure === 'pilot_denied' ? failure : 'authority_denied')
const scope = (actor: AuthorizedActionContext) => {
  const teamId = actor.tenant.teamId
  const userId = actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId
  if (!teamId || !userId || actor.actor.actorType === 'service'
    || actor.actionContext.teamId && actor.actionContext.teamId !== teamId
    || actor.actor.actorType === 'user' && actor.actionContext.effectiveUserId
      && actor.actionContext.effectiveUserId !== userId) return fail('scope_not_found')
  return { organizationId: actor.tenant.organizationId, teamId, userId }
}

/** No agent/source grant can be represented by the current Finance disclosure contract.
 * Do not accept a caller's team stamp, empty sink, ready flag or fabricated requester.
 */
export const requireFinanceNativeSourceDelivery = (actor: AuthorizedActionContext): void => {
  if (actor.actor.actorType !== 'user' || actor.actionContext.agentId || actor.actionContext.toolId
    || actor.actionContext.agentCredentialId)
    fail('disclosure_unrepresentable')
}

/** Runtime IDs are comparisons against a live persisted run, never authorization by themselves. */
export type FinanceNativeRuntime = { runId: string }
export type PreparedFinanceNativeAccess = {
  readonly requirement: Readonly<FinanceNativeRequirement>
  readonly organizationId: string
  readonly teamId: string
  readonly sponsorUserId: string
  /** Consume after owning locks and immediately before effects, then before commit. No network refresh. */
  consume(db: Db): Promise<AuthorizedActionContext>
  /** Consume again before protected output or an error leaves the service. Agent sources stay unavailable. */
  recheckDelivery(db: Db): Promise<void>
}

/** Prepare the same original through its carried app factory before source I/O or transaction locks.
 * Native actions are independent. This adds no view prerequisite, default policy or Xero dependency.
 * The returned closure retains authority; JSON and caller-supplied actor objects cannot recreate it.
 */
export const prepareFinanceNativeAccess = async (db: PrismaClient, source: AuthorizedActionContext,
  input: FinanceNativeRequirement, runtime?: FinanceNativeRuntime): Promise<PreparedFinanceNativeAccess> => {
  source = { ...source, actor: { ...source.actor }, tenant: { ...source.tenant },
    actionContext: { ...source.actionContext,
      ...(source.actionContext.uoaIdentity ? { uoaIdentity: { ...source.actionContext.uoaIdentity } } : {}) } }
  const selected = scope(source)
  if (!Object.hasOwn(actions, input.resourceType)
    || !(actions[input.resourceType] as readonly string[]).includes(input.action)) return fail('policy_denied')
  const requirement = Object.freeze({
    resourceType: input.resourceType, action: input.action,
  }) as FinanceNativeRequirement
  const agentId = source.actionContext.agentId
    ?? (source.actor.actorType === 'agent' ? source.actor.actorId : undefined)
  if (source.actor.actorType === 'agent' && source.actionContext.agentId
    && source.actionContext.agentId !== source.actor.actorId) return fail('delegation_denied')
  if (source.actionContext.agentCredentialId) return fail('disclosure_unrepresentable')
  if (agentId && (!runtime?.runId || !source.actionContext.threadId || !source.actionContext.channelId
    || !source.actionContext.toolId)) return fail('delegation_denied')
  const runId = runtime?.runId
  const prepared = await prepareSavedActorHumanAuthority(source, source, { fresh: requirement.action !== 'view' })
  if (prepared.decision.status === 'unavailable') return fail('authority_unavailable')
  if (!prepared.actorContext) return fail('authority_denied')
  const original = prepared.actorContext
  const human = original.actor.actorType === 'user' ? original : (await prepareDerivedActorHumanAuthority(original,
    { ...original, actor: { actorType: 'user', actorId: selected.userId } })).actorContext
  if (!human) return fail('authority_denied')

  const consume = async (client: Db): Promise<AuthorizedActionContext> => {
    const current = await consumeActorHumanAuthority(client, original)
    if (current.status === 'expired' || current.status === 'unavailable') return fail('authority_unavailable')
    if (current.status !== 'allowed') return fail('authority_denied')
    // The existing shared guard supplies canonical roles, live selected-team membership and platform rollout.
    const sponsor = await requireFinanceHumanAccess(client, human, reject)
    const decision = await checkPolicy(client, financePolicyActor(sponsor),
      requirement.resourceType, requirement.action)
    if (!decision.allowed) return fail(decision.requiresApproval ? 'approval_required' : 'policy_denied')
    if (agentId) {
      const run = await client.run.findFirst({ where: { id: runId, agentId, status: 'running',
        cancelRequestedAt: null, pauseRequestedAt: null, authorityCapturePending: false,
        threadId: original.actionContext.threadId, thread: { channelId: original.actionContext.channelId,
          channel: { organizationId: selected.organizationId, deletedAt: null,
            AND: [channelInTeamWhere(selected.teamId)] } },
        agent: { organizationId: selected.organizationId, deletedAt: null,
          AND: [agentWorkingInTeamWhere(selected.teamId)] } },
      select: { authorizationOrigin: true, agent: { select: { toolPolicy: true } } } })
      if (!run || !matchesActorAuthorityReference(run.authorizationOrigin, original)
        || original.tenant.channelId && original.tenant.channelId !== original.actionContext.channelId)
        return fail('delegation_denied')
      if (!isExplicitToolGranted(run.agent.toolPolicy, original.actionContext.toolId!)) return fail('tool_grant_denied')
      // Policy-only projection. Never returned or consumed as a human/agent authority carrier.
      const agentPolicy = financePolicyActor(original)
      agentPolicy.actor = { actorType: 'agent', actorId: agentId, roles: [] }
      agentPolicy.actionContext = { ...agentPolicy.actionContext, agentId }
      const grant = await checkPolicy(client, agentPolicy, requirement.resourceType, requirement.action)
      if (!grant.allowed) return fail(grant.requiresApproval ? 'approval_required' : 'policy_denied')
    }
    return { ...original, actor: { ...original.actor,
      roles: original.actor.actorType === 'user' ? sponsor.actor.roles : [] },
    actionContext: { ...original.actionContext, uoaTeamRoles: sponsor.actionContext.uoaTeamRoles } }
  }
  await consume(db)
  return Object.freeze({ requirement, ...selected, sponsorUserId: selected.userId, consume,
    recheckDelivery: async (client: Db) => { await consume(client); requireFinanceNativeSourceDelivery(original) } })
}

/** Human protected reads recheck success AND failure delivery; held receipts never renew themselves. */
export const withFinanceNativeRead = async <T>(db: PrismaClient, source: AuthorizedActionContext,
  resourceType: FinanceNativeRequirement['resourceType'], work: (actor: AuthorizedActionContext) => Promise<T>,
  runtime?: FinanceNativeRuntime): Promise<T> => {
  const access = await prepareFinanceNativeAccess(db, source, { resourceType, action: 'view' }, runtime)
  await access.recheckDelivery(db)
  let result: T
  try { result = await work(await access.consume(db)) }
  catch (error) { await access.recheckDelivery(db); throw error }
  await access.recheckDelivery(db)
  return result
}
