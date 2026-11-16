import type { AuthorizedActionContext } from '@nessie/schemas'
import type { HumanAuthorityAdmission, HumanAuthorityAdmissionDb, HumanAuthorityDecision,
  HumanAuthorityReceipt, HumanAuthorityScope, HumanAuthorityPrepareOptions } from './uoa-human-admission.js'

// Immutable private key only: no process-global authority registry or state.
const authorityCarrier = Symbol('nessie.actor-human-authority')
type Carrier = { readonly admission: HumanAuthorityAdmission; readonly receipt: HumanAuthorityReceipt;
  readonly scope: HumanAuthorityScope; readonly binding: string;
  readonly readDecision: Extract<HumanAuthorityDecision, { status: 'allowed' }>; readonly readBy: number }
type CarriedActor = AuthorizedActionContext & { [authorityCarrier]?: Carrier }

const scopeOf = (actor: AuthorizedActionContext): HumanAuthorityScope | null => {
  if (actor.tenant.teamId && actor.actionContext.teamId
    && actor.tenant.teamId !== actor.actionContext.teamId) return null
  if (actor.actor.actorType === 'user' && actor.actionContext.effectiveUserId
    && actor.actionContext.effectiveUserId !== actor.actor.actorId) return null
  const userId = actor.actionContext.effectiveUserId
    ?? (actor.actor.actorType === 'user' ? actor.actor.actorId : undefined)
  const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
  return userId && teamId ? { userId, teamId, organizationId: actor.tenant.organizationId,
    ...(actor.actionContext.uoaIdentity ? { uoaIdentity: { ...actor.actionContext.uoaIdentity } } : {}) } : null
}
const bindingOf = (actor: AuthorizedActionContext, scope: HumanAuthorityScope) => JSON.stringify([
  actor.actor.actorType, actor.actor.actorId, scope.userId, scope.organizationId, scope.teamId,
  actor.tenant.teamId, actor.actionContext.teamId,
  scope.uoaIdentity?.subject, scope.uoaIdentity?.organizationId, scope.uoaIdentity?.teamId,
  scope.uoaIdentity?.tokenVersion, scope.uoaIdentity?.assuranceCredentialId,
])

/** Reuse only the verified actor's existing app resolver for canonical roster reads. */
export const actorHumanAssuranceResolver = (
  actor: AuthorizedActionContext,
): HumanAuthorityAdmission['assuranceResolver'] => {
  const carrier = (actor as CarriedActor)[authorityCarrier]
  const scope = scopeOf(actor)
  return carrier && scope && bindingOf(actor, scope) === carrier.binding
    ? carrier.admission.assuranceResolver : undefined
}

/** Prepare before locks; only a process-local actor receives the opaque carrier.
 * JSON, Zod parsing, queue persistence and a later login cannot recreate it.
 */
export const prepareActorHumanAuthority = async (
  admission: HumanAuthorityAdmission, actor: AuthorizedActionContext, options?: HumanAuthorityPrepareOptions,
): Promise<{ decision: HumanAuthorityDecision; actorContext?: AuthorizedActionContext }> => {
  const scope = scopeOf(actor)
  if (!scope) return { decision: { status: 'denied', interactionRequired: true } }
  const prepared = await admission.prepare(scope, options)
  if (prepared.decision.status !== 'allowed' || !prepared.receipt) return { decision: prepared.decision }
  if (scope.uoaIdentity) Object.freeze(scope.uoaIdentity)
  Object.freeze(scope)
  const live = prepared.decision.entitlements
  const readDecision = { ...prepared.decision, entitlements: live.kind === 'uoa'
    ? { ...live, teamIds: [...live.teamIds], teamRoles: { ...live.teamRoles } } : { ...live } }
  const carrier: Carrier = Object.freeze({ admission, receipt: prepared.receipt,
    scope, binding: bindingOf(actor, scope), readDecision,
    readBy: Math.min(Date.now() + 60_000, prepared.decision.recheckBy?.getTime() ?? Infinity) })
  const actorContext: CarriedActor = { ...actor, [authorityCarrier]: carrier }
  return { decision: prepared.decision, actorContext }
}

/** Read-only members of the same admitted request reuse its exact human/team decision.
 * Mutations still consume the receipt under their locks. This never renews its deadline,
 * grants another scope, survives serialization, or admits a later HTTP request.
 */
export const readPreparedActorHumanEntitlements = (actor: AuthorizedActionContext) => {
  const carrier = (actor as CarriedActor)[authorityCarrier]
  const scope = scopeOf(actor)
  if (!carrier || !scope || carrier.readBy <= Date.now()
    || bindingOf(actor, scope) !== carrier.binding) return undefined
  const live = carrier.readDecision.entitlements
  return live.kind === 'uoa' ? { ...live, teamIds: [...live.teamIds], teamRoles: { ...live.teamRoles } } : { ...live }
}

/** Under-lock use performs only same-factory receipt consumption and custody checks. */
export const consumeActorHumanAuthority = async (
  prisma: HumanAuthorityAdmissionDb, actor: AuthorizedActionContext,
): Promise<HumanAuthorityDecision | { status: 'expired' }> => {
  const carrier = (actor as CarriedActor)[authorityCarrier]
  const scope = scopeOf(actor)
  if (!carrier || !scope || bindingOf(actor, scope) !== carrier.binding) return { status: 'expired' }
  return carrier.admission.consume(prisma, scope, carrier.receipt)
}

/** Explicitly narrow an already prepared actor to the same effective human. */
export const prepareDerivedActorHumanAuthority = async (
  source: AuthorizedActionContext, target: AuthorizedActionContext,
): Promise<{ decision: HumanAuthorityDecision; actorContext?: AuthorizedActionContext }> => {
  const carrier = (source as CarriedActor)[authorityCarrier]
  const sourceScope = scopeOf(source)
  const targetScope = scopeOf(target)
  const denied = { decision: { status: 'denied' as const, interactionRequired: true } }
  if (!carrier || !sourceScope || !targetScope
    || bindingOf(source, sourceScope) !== carrier.binding) return denied
  if (JSON.stringify(sourceScope) !== JSON.stringify(targetScope)) return denied
  const sameActor = source.actor.actorType === target.actor.actorType
    && source.actor.actorId === target.actor.actorId
  const sameHuman = target.actor.actorType === 'user' && target.actor.actorId === sourceScope.userId
  if (!sameActor && !sameHuman) return denied
  return prepareActorHumanAuthority(carrier.admission, target)
}

/** Re-admit an independently saved original with this reader's application factory.
 * This carries no reader entitlement across: the saved original needs its own
 * current receipt, scope and credential custody before any grant can apply.
 */
export const prepareSavedActorHumanAuthority = async (
  reader: AuthorizedActionContext, original: AuthorizedActionContext, options?: HumanAuthorityPrepareOptions,
): Promise<{ decision: HumanAuthorityDecision; actorContext?: AuthorizedActionContext }> => {
  const carrier = (reader as CarriedActor)[authorityCarrier]
  const scope = scopeOf(reader)
  if (!carrier || !scope || bindingOf(reader, scope) !== carrier.binding) {
    return { decision: { status: 'denied', interactionRequired: true } }
  }
  return prepareActorHumanAuthority(carrier.admission, original, options)
}
