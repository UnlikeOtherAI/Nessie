import type { Prisma, PrismaClient } from '@prisma/client'
import { channelInTeamWhere, agentWorkingInTeamWhere, teamViewerOf } from '@nessie/db'
import { matchesActorAuthorityReference, AgentIdSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { consumeActorHumanAuthority, isExplicitToolGranted, prepareDerivedActorHumanAuthority,
  prepareSavedActorHumanAuthority } from '@nessie/runtime'
import { createFinanceNativeSourceDelivery, financeNativeSourceBinding, hasConsumedFinanceNativeSourceDelivery,
  recheckFinanceNativeSourceDelivery, retireFinanceNativeSourceDelivery, matchesConsumedFinanceNativeSourceSelection,
  type FinanceNativeSourceDelivery } from '@nessie/runtime/finance-native-source'
import type { FinanceNativeSourceSelection } from '@nessie/schemas/finance-native-source'
import { PAYROLL_PEOPLE_ACTIONS, PAYROLL_RUN_ACTIONS } from '@nessie/schemas/finance-payroll-records'
import { FINANCE_CASH_POLICY_ACTIONS } from '@nessie/schemas/finance-cash'
import { checkPolicy, checkPolicyBatch } from './policy.js'
import { lockFinanceNativeCommitAuthority } from './finance-native-commit-fence.js'
import { financePolicyActor, requireFinanceHumanAccess, type FinanceAuthorityReject } from './finance-authority.js'
import { isPairedFinanceHuman, pairedFinanceScopes } from './finance-paired-access.js'

type Db = PrismaClient | Prisma.TransactionClient
export type FinanceNativeRequirement =
  | { resourceType: 'finance_books'; action: 'view' }
  | { resourceType: 'finance_issuer'; action: 'view' | 'admin' }
  | { resourceType: 'finance_draft'; action: 'view' }
  | { resourceType: 'finance_invoice'; action: 'view' | 'create' | 'assign' | 'edit' }
  | { resourceType: 'finance_credit'; action: 'view' | 'create' }
  | { resourceType: 'finance_settlement'; action: 'view' | 'create' | 'link' | 'revoke' }
  | { resourceType: 'finance_forecast'; action: 'view' | 'create' }
  | { resourceType: 'finance_payroll_setup'; action: 'view' | 'admin' | 'bind' }
  | { resourceType: 'finance_payroll_people'; action: typeof PAYROLL_PEOPLE_ACTIONS[number] }
  | { resourceType: 'finance_payroll_run'; action: typeof PAYROLL_RUN_ACTIONS[number] }
  | { resourceType: 'finance_cash'; action: typeof FINANCE_CASH_POLICY_ACTIONS[number] }

/** The only non-view admissions a paired program may ever hold, and only where the writer declares it. */
const pairedCashPreparation: readonly string[] = ['create', 'edit', 'link']
export type FinanceNativeAdmissionOptions = {
  /** This writer only prepares cash records a person can see and undo, so a paired program may hold it.
   * Never set it for a writer that posts, voids, signs off or changes what is owed. Without it a program
   * is refused every non-view admission, whatever its person's rules allow.
   */
  pairedPreparation?: boolean
  pairedDraftVoid?: boolean
  pairedAssociationRemap?: boolean
  /** Protected read of a competing setup namespace. It still checks the current issuer admin rule. */
  inspectIssuerNamespace?: boolean
  /** Protected read of a saved delivery attempt. It still checks the signed route's Create rule. */
  inspectDocumentDelivery?: boolean
}
const actions = {
  finance_books: ['view'],
  finance_issuer: ['view', 'admin'], finance_invoice: ['view', 'create', 'assign', 'edit'],
  finance_draft: ['view'],
  finance_credit: ['view', 'create'], finance_settlement: ['view', 'create', 'link', 'revoke'],
  finance_forecast: ['view', 'create'], finance_cash: FINANCE_CASH_POLICY_ACTIONS,
  finance_payroll_setup: ['view', 'admin', 'bind'],
  finance_payroll_people: PAYROLL_PEOPLE_ACTIONS, finance_payroll_run: PAYROLL_RUN_ACTIONS,
} as const
export type FinanceNativeAccessReason = 'scope_not_found' | 'authority_denied' | 'authority_unavailable'
  | 'policy_denied' | 'approval_required' | 'delegation_denied' | 'tool_grant_denied'
  | 'disclosure_unrepresentable' | 'agent_scope_missing' | 'person_required'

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
/** This caller may not do this one thing; the caller's standing itself is intact. */
export const isFinanceNativePermissionRefusal = (error: unknown): boolean => error instanceof FinanceNativeAccessError
  && ['policy_denied', 'approval_required', 'agent_scope_missing', 'person_required'].includes(error.reason)
const reject: FinanceAuthorityReject = failure => fail(failure === 'not_found' ? 'scope_not_found'
  : failure === 'unavailable' ? 'authority_unavailable' : 'authority_denied')
const scope = (actor: AuthorizedActionContext) => {
  const teamId = actor.tenant.teamId
  const userId = actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId
  if (!teamId || !userId || actor.actor.actorType === 'service'
    || actor.actionContext.teamId && actor.actionContext.teamId !== teamId
    || actor.actor.actorType === 'user' && actor.actionContext.effectiveUserId
      && actor.actionContext.effectiveUserId !== userId) return fail('scope_not_found')
  return { organizationId: actor.tenant.organizationId, teamId, userId }
}

/** A person at their own screen, or their paired program reading to them: no room, run or sink. */
const readsAsPerson = (actor: AuthorizedActionContext): boolean => isPairedFinanceHuman(actor)
  || actor.actor.actorType === 'user' && !actor.actionContext.agentId && !actor.actionContext.toolId
    && !actor.actionContext.agentCredentialId

/** In-house structured output requires the canonical source receipt already consumed by the real sink. */
export const requireFinanceNativeSourceDelivery = (actor: AuthorizedActionContext,
  delivery?: FinanceNativeSourceDelivery): void => {
  if (!readsAsPerson(actor) && !hasConsumedFinanceNativeSourceDelivery(delivery, actor))
    fail('disclosure_unrepresentable')
}

/** Runtime IDs are comparisons against a live persisted run, never authorization by themselves. */
export type FinanceNativeRuntime = { runId: string; sourceDelivery?: FinanceNativeSourceDelivery }
export type PreparedFinanceNativeAccess = {
  readonly requirement: Readonly<FinanceNativeRequirement>
  readonly organizationId: string
  readonly teamId: string
  readonly sponsorUserId: string
  /** Hold policy/run/tool/reference fences until transaction settlement; then consume the same original. */
  lockForCommit(tx: Prisma.TransactionClient): Promise<void>
  /** Consume after owning locks and immediately before effects, then before commit. No network refresh. */
  consume(db: Db): Promise<AuthorizedActionContext>
  /** Recheck protected success/error delivery. Agent sources require an exact consumed original. */
  recheckDelivery(db: Db, delivery?: FinanceNativeSourceDelivery): Promise<void>
}

/** Prepare the same original through its carried app factory before source I/O or transaction locks.
 * Native actions are independent. This adds no view prerequisite, default policy or Xero dependency.
 * The returned closure retains authority; JSON and caller-supplied actor objects cannot recreate it.
 */
export const prepareFinanceNativeAccess = async (db: PrismaClient, source: AuthorizedActionContext,
  input: FinanceNativeRequirement, runtime?: FinanceNativeRuntime,
  options: FinanceNativeAdmissionOptions = {}): Promise<PreparedFinanceNativeAccess> => {
  source = { ...source, actor: { ...source.actor }, tenant: { ...source.tenant },
    actionContext: { ...source.actionContext,
      ...(source.actionContext.uoaIdentity ? { uoaIdentity: { ...source.actionContext.uoaIdentity } } : {}) } }
  const selected = scope(source)
  if (input.resourceType.startsWith('finance_payroll_') && (source.actor.actorType !== 'user' || source.actionContext.agentId
    || source.actionContext.agentCredentialId || source.actionContext.toolId)) return fail('person_required')
  if (!Object.hasOwn(actions, input.resourceType)
    || !(actions[input.resourceType] as readonly string[]).includes(input.action)) return fail('policy_denied')
  const requirement = Object.freeze({
    resourceType: input.resourceType, action: input.action,
  }) as FinanceNativeRequirement
  const agentId = source.actionContext.agentId
    ?? (source.actor.actorType === 'agent' ? source.actor.actorId : undefined)
  if (agentId && input.resourceType === 'finance_books') return fail('disclosure_unrepresentable')
  if (source.actor.actorType === 'agent' && source.actionContext.agentId
    && source.actionContext.agentId !== source.actor.actorId) return fail('delegation_denied')
  const paired = isPairedFinanceHuman(source)
  const inspectNamespace = options.inspectIssuerNamespace && requirement.resourceType === 'finance_issuer'
    && requirement.action === 'admin'
  const inspectDelivery = options.inspectDocumentDelivery && requirement.action === 'create'
    && (requirement.resourceType === 'finance_invoice' || requirement.resourceType === 'finance_credit')
  const draftVoid = options.pairedDraftVoid && requirement.resourceType === 'finance_cash' && requirement.action === 'revoke'
  const associationRemap = options.pairedAssociationRemap && requirement.resourceType === 'finance_invoice'
    && requirement.action === 'assign'
  if (source.actionContext.agentCredentialId && !paired) return fail('disclosure_unrepresentable')
  // A program never writes a legal document or moves its money, whatever its person may do.
  if (paired && requirement.action !== 'view' && !inspectNamespace && !inspectDelivery && !draftVoid && !associationRemap && !(options.pairedPreparation
    && requirement.resourceType === 'finance_cash' && pairedCashPreparation.includes(requirement.action)))
    return fail('person_required')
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
    // The existing shared guard supplies canonical roles and live selected-team membership.
    const sponsor = await requireFinanceHumanAccess(client, human, reject)
    if (paired && !(await pairedFinanceScopes(client, original))
      ?.includes(requirement.action === 'view' || inspectNamespace || inspectDelivery ? 'finance_read' : 'finance_write'))
      return fail('agent_scope_missing')
    const decision = await checkPolicy(client, financePolicyActor(sponsor),
      requirement.resourceType, requirement.action)
    if (!decision.allowed) return fail(decision.requiresApproval ? 'approval_required' : 'policy_denied')
    if (agentId) {
      const run = await client.run.findFirst({ where: { id: runId, agentId, status: 'running',
        cancelRequestedAt: null, pauseRequestedAt: null, authorityCapturePending: false,
        threadId: original.actionContext.threadId, thread: { channelId: original.actionContext.channelId,
          channel: { organizationId: selected.organizationId, deletedAt: null,
            AND: [channelInTeamWhere(selected.teamId, teamViewerOf(original))] } },
        agent: { organizationId: selected.organizationId, deletedAt: null,
          AND: [agentWorkingInTeamWhere(selected.teamId, teamViewerOf(original))] } },
      select: { authorizationOrigin: true, agent: { select: { toolPolicy: true } } } })
      if (!run || !matchesActorAuthorityReference(run.authorizationOrigin, original)
        || original.tenant.channelId && original.tenant.channelId !== original.actionContext.channelId)
        return fail('delegation_denied')
      if (!isExplicitToolGranted(run.agent.toolPolicy, original.actionContext.toolId!)) return fail('tool_grant_denied')
      // Policy-only projection. Never returned or consumed as a human/agent authority carrier.
      const agentPolicy = financePolicyActor(original)
      agentPolicy.actor = { actorType: 'agent', actorId: agentId, roles: [] }
      agentPolicy.actionContext = { ...agentPolicy.actionContext, agentId: AgentIdSchema.parse(agentId) }
      const grant = await checkPolicy(client, agentPolicy, requirement.resourceType, requirement.action)
      if (!grant.allowed) return fail(grant.requiresApproval ? 'approval_required' : 'policy_denied')
    }
    return { ...original, actor: { ...original.actor,
      roles: original.actor.actorType === 'user' ? sponsor.actor.roles : [] },
    actionContext: { ...original.actionContext, uoaTeamRoles: sponsor.actionContext.uoaTeamRoles } }
  }
  await consume(db)
  return Object.freeze({ requirement, ...selected, sponsorUserId: selected.userId, consume,
    lockForCommit: (tx: Prisma.TransactionClient) => lockFinanceNativeCommitAuthority(tx, original,
      { ...selected, sponsorUserId: selected.userId, requirement }, runId),
    recheckDelivery: async (client: Db, delivery = runtime?.sourceDelivery) => {
      try {
        if (!delivery) {
          await consume(client)
          requireFinanceNativeSourceDelivery(original)
          return
        }
        if (requirement.resourceType === 'finance_payroll_setup' || requirement.resourceType === 'finance_payroll_people' || requirement.resourceType === 'finance_payroll_run'
          || requirement.resourceType === 'finance_cash' || requirement.resourceType === 'finance_draft'
          || requirement.resourceType === 'finance_books')
          return fail('disclosure_unrepresentable')
        requireFinanceNativeSourceDelivery(original, delivery)
        await recheckFinanceNativeSourceDelivery(client, delivery,
          financeNativeSourceBinding(original, runId!), requirement)
      } catch (error) {
        if (delivery) retireFinanceNativeSourceDelivery(delivery)
        throw error
      }
    } })
}

/** Agent reads need both current admission and the actual immutable selector in their consumed source. */
export const requireFinanceNativeReadSelection = (actor: AuthorizedActionContext,
  runtime?: FinanceNativeRuntime, selection?: FinanceNativeSourceSelection): void => {
  if (readsAsPerson(actor) && !runtime?.sourceDelivery) return
  if (!selection || !matchesConsumedFinanceNativeSourceSelection(runtime?.sourceDelivery, actor, selection))
    return fail('disclosure_unrepresentable')
}

const validateHumanRequirements = (
  source: AuthorizedActionContext,
  requirements: readonly FinanceNativeRequirement[],
  options: FinanceNativeAdmissionOptions = {},
): { paired: boolean; needWriteScope: boolean; hasFreshAction: boolean } => {
  scope(source)
  if (source.actor.actorType !== 'user' || source.actionContext.agentId || source.actionContext.toolId) {
    fail('delegation_denied')
  }
  const paired = isPairedFinanceHuman(source)
  if (source.actionContext.agentCredentialId && !paired) fail('disclosure_unrepresentable')
  let needWriteScope = false
  let hasFreshAction = false
  for (const requirement of requirements) {
    if (requirement.resourceType.startsWith('finance_payroll_') && source.actionContext.agentCredentialId) {
      fail('person_required')
    }
    if (!Object.hasOwn(actions, requirement.resourceType)
      || !(actions[requirement.resourceType] as readonly string[]).includes(requirement.action)) {
      fail('policy_denied')
    }
    if (requirement.action !== 'view') hasFreshAction = true
    const inspectNamespace = options.inspectIssuerNamespace && requirement.resourceType === 'finance_issuer'
      && requirement.action === 'admin'
    const inspectDelivery = options.inspectDocumentDelivery && requirement.action === 'create'
      && (requirement.resourceType === 'finance_invoice' || requirement.resourceType === 'finance_credit')
    const draftVoid = options.pairedDraftVoid && requirement.resourceType === 'finance_cash'
      && requirement.action === 'revoke'
    const associationRemap = options.pairedAssociationRemap && requirement.resourceType === 'finance_invoice'
      && requirement.action === 'assign'
    if (paired && requirement.action !== 'view' && !inspectNamespace && !inspectDelivery && !draftVoid
      && !associationRemap && !(options.pairedPreparation && requirement.resourceType === 'finance_cash'
        && pairedCashPreparation.includes(requirement.action))) {
      fail('person_required')
    }
    if (paired && requirement.action !== 'view' && !inspectNamespace && !inspectDelivery) {
      needWriteScope = true
    }
  }
  return { paired, needWriteScope, hasFreshAction }
}

const consumeHumanBatch = async (
  db: PrismaClient,
  original: AuthorizedActionContext,
  requirements: readonly FinanceNativeRequirement[],
  paired: boolean,
  needWriteScope: boolean,
): Promise<AuthorizedActionContext> => {
  const current = await consumeActorHumanAuthority(db, original)
  if (current.status === 'expired' || current.status === 'unavailable') return fail('authority_unavailable')
  if (current.status !== 'allowed') return fail('authority_denied')
  const sponsor = await requireFinanceHumanAccess(db, original, reject)
  if (paired) {
    const scopes = await pairedFinanceScopes(db, original)
    const needReadScope = requirements.some(r => r.action === 'view')
    if ((needReadScope && !scopes?.includes('finance_read')) || (needWriteScope && !scopes?.includes('finance_write'))) {
      return fail('agent_scope_missing')
    }
  }
  const decisions = await checkPolicyBatch(db, financePolicyActor(sponsor), [...requirements])
  for (const decision of decisions) {
    if (!decision?.allowed) return fail(decision?.requiresApproval ? 'approval_required' : 'policy_denied')
  }
  requireFinanceNativeSourceDelivery(original)
  return { ...original, actor: { ...original.actor, roles: sponsor.actor.roles },
    actionContext: { ...original.actionContext, uoaTeamRoles: sponsor.actionContext.uoaTeamRoles } }
}

/** Several independent admissions around one transport action, rechecked on success and failure delivery.
 * Batches human authority and policy evaluation into a single pass before and after the action.
 */
export const protectFinanceNativeAction = async <T>(db: PrismaClient, actor: AuthorizedActionContext,
  requirements: readonly FinanceNativeRequirement[], action: () => Promise<T>,
  options?: FinanceNativeAdmissionOptions): Promise<T> => {
  if (requirements.length === 0) return action()
  const isHuman = actor.actor.actorType === 'user' && !actor.actionContext.agentId && !actor.actionContext.toolId
  if (isHuman) {
    const { paired, needWriteScope, hasFreshAction } = validateHumanRequirements(actor, requirements, options)
    const prepared = await prepareSavedActorHumanAuthority(actor, actor, { fresh: hasFreshAction })
    if (prepared.decision.status === 'unavailable') return fail('authority_unavailable')
    if (!prepared.actorContext) return fail('authority_denied')
    const original = prepared.actorContext
    const verify = () => consumeHumanBatch(db, original, requirements, paired, needWriteScope)
    await verify()
    let result: T
    try { result = await action() }
    catch (error) { await verify(); throw error }
    await verify()
    return result
  }
  const accesses: PreparedFinanceNativeAccess[] = []
  for (const requirement of requirements)
    accesses.push(await prepareFinanceNativeAccess(db, actor, requirement, undefined, options))
  const recheck = async () => { for (const access of accesses) await access.recheckDelivery(db) }
  await recheck()
  let result: T
  try { result = await action() }
  catch (error) { await recheck(); throw error }
  await recheck()
  return result
}

/** Batched human read admission for multiple finance resources (one authority + policy pass before and after). */
export const protectFinanceNativeHumanRead = async <T>(
  db: PrismaClient,
  source: AuthorizedActionContext,
  resources: readonly FinanceNativeRequirement['resourceType'][],
  work: (actor: AuthorizedActionContext) => Promise<T>,
): Promise<T> => {
  const requirements = resources.map(resourceType => ({ resourceType, action: 'view' as const }))
  const { paired, needWriteScope } = validateHumanRequirements(source, requirements)
  const prepared = await prepareSavedActorHumanAuthority(source, source, { fresh: false })
  if (prepared.decision.status === 'unavailable') return fail('authority_unavailable')
  if (!prepared.actorContext) return fail('authority_denied')
  const original = prepared.actorContext
  const verify = () => consumeHumanBatch(db, original, requirements, paired, needWriteScope)
  const current = await verify()
  let result: T
  try { result = await work(current) }
  catch (error) { await verify(); throw error }
  await verify()
  return result
}

/** Batch capability checks for cash-book UI booleans without multiplying authority round trips. */
export const checkFinanceCashActions = async <A extends Exclude<typeof FINANCE_CASH_POLICY_ACTIONS[number], 'view'>>(
  db: PrismaClient,
  source: AuthorizedActionContext,
  requested: readonly A[],
): Promise<Record<A, boolean>> => {
  const out = Object.fromEntries(requested.map(a => [a, false])) as Record<A, boolean>
  if (requested.length === 0) return out
  const paired = isPairedFinanceHuman(source)
  if (source.actionContext.agentCredentialId && !paired) return fail('disclosure_unrepresentable')
  const eligible = requested.filter(action => !paired || pairedCashPreparation.includes(action))
  if (eligible.length === 0) return out
  const prepared = await prepareSavedActorHumanAuthority(source, source, { fresh: true })
  if (prepared.decision.status === 'unavailable') return fail('authority_unavailable')
  if (!prepared.actorContext) return fail('authority_denied')
  const original = prepared.actorContext
  const current = await consumeActorHumanAuthority(db, original)
  if (current.status === 'expired' || current.status === 'unavailable') return fail('authority_unavailable')
  if (current.status !== 'allowed') return fail('authority_denied')
  const sponsor = await requireFinanceHumanAccess(db, original, reject)
  if (paired && !(await pairedFinanceScopes(db, original))?.includes('finance_write')) return out
  const decisions = await checkPolicyBatch(
    db,
    financePolicyActor(sponsor),
    eligible.map(action => ({ resourceType: 'finance_cash', action })),
  )
  eligible.forEach((action, index) => { out[action] = Boolean(decisions[index]?.allowed) })
  return out
}

/** Human protected reads recheck success AND failure delivery; held receipts never renew themselves. */
export const withFinanceNativeRead = async <T>(db: PrismaClient, source: AuthorizedActionContext,
  resourceType: FinanceNativeRequirement['resourceType'], work: (actor: AuthorizedActionContext) => Promise<T>,
  runtime?: FinanceNativeRuntime, selection?: FinanceNativeSourceSelection): Promise<T> => {
  requireFinanceNativeReadSelection(source, runtime, selection)
  const access = await prepareFinanceNativeAccess(db, source, { resourceType, action: 'view' }, runtime)
  await access.recheckDelivery(db)
  let result: T
  try { result = await work(await access.consume(db)) }
  catch (error) { await access.recheckDelivery(db); throw error }
  await access.recheckDelivery(db)
  return result
}

/** Machine-only source preparation. No tool/reader is enabled here. Consume delivery in the run sink before reading. */
export const prepareFinanceNativeSourceRead = async (db: PrismaClient, actor: AuthorizedActionContext,
  resourceType: 'finance_invoice' | 'finance_credit' | 'finance_issuer' | 'finance_forecast',
  selection: FinanceNativeSourceSelection, runtime: FinanceNativeRuntime) => {
  const requirement = { resourceType, action: 'view' as const }
  const access = await prepareFinanceNativeAccess(db, actor, requirement, runtime)
  const binding = financeNativeSourceBinding(actor, runtime.runId)
  const delivery = await createFinanceNativeSourceDelivery(db, { binding, requirement, selection,
    consumeAuthority: client => access.consume(client) })
  return { access, delivery }
}
