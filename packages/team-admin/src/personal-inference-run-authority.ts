import { PersonalInferenceAuthorityUnavailableError } from './personal-inference-authority-error.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { resolveLiveEntitlementDecision, type HumanAuthorityAdmission, type HumanAuthorityReceipt,
  type HumanAuthorityScope, type LiveEntitlements } from '@nessie/runtime'

declare const runBrand: unique symbol
export type PreparedPersonalInferenceRunAuthority = { readonly [runBrand]: true }
type Scope = { organizationId: string; teamId: string; ownerUserId: string }
const sources = new WeakMap<PreparedPersonalInferenceRunAuthority, { scope: HumanAuthorityScope;
  admission?: HumanAuthorityAdmission; receipt?: HumanAuthorityReceipt }>()

/** Only the immutable run origin supplies a configured authorizer. Never a tool identity. */
export async function preparePersonalInferenceRunAuthority(input: Scope & {
  actor?: AuthorizedActionContext; bound: boolean; humanAuthority?: HumanAuthorityAdmission;
}): Promise<PreparedPersonalInferenceRunAuthority> {
  const actor = input.actor
  const configured = actor?.actionContext.authorizerOrigin
  const effective = actor?.actionContext.effectiveUserId
  const userId = actor?.actor.actorType === 'user' ? actor.actor.actorId : effective
  if (actor && (actor.tenant.organizationId !== input.organizationId
    || (actor.tenant.teamId ?? actor.actionContext.teamId) !== input.teamId
    || actor.actor.actorType === 'user' && effective && effective !== userId)) {
    throw new Error('PERSONAL_RUN_ORIGIN_MISMATCH')
  }
  if (configured && (!actor || actor.actor.actorType !== 'agent' || userId
    || actor.actionContext.uoaIdentity || configured.userId !== input.ownerUserId
    || configured.organizationId !== input.organizationId || configured.teamId !== input.teamId)) {
    throw new Error('PERSONAL_RUN_ORIGIN_MISMATCH')
  }
  if (actor && !configured && userId !== input.ownerUserId) throw new Error('PERSONAL_RUN_ORIGIN_MISMATCH')
  const identity = configured?.uoaIdentity ?? actor?.actionContext.uoaIdentity
  if (input.bound && (!actor || !identity?.assuranceCredentialId)) {
    throw new Error('PERSONAL_RUN_PROOF_REQUIRED')
  }
  if (input.bound && !input.humanAuthority) throw new PersonalInferenceAuthorityUnavailableError()
  const scope: HumanAuthorityScope = { organizationId: input.organizationId, teamId: input.teamId,
    userId: input.ownerUserId, ...(identity ? { uoaIdentity: identity } : {}) }
  let receipt: HumanAuthorityReceipt | undefined
  if (input.humanAuthority) {
    const prepared = await input.humanAuthority.prepare(scope)
    if (prepared.decision.status === 'unavailable') throw new PersonalInferenceAuthorityUnavailableError()
    if (prepared.decision.status !== 'allowed' || !prepared.receipt) throw new Error('PERSONAL_RUN_PROOF_REQUIRED')
    receipt = prepared.receipt
  } else if (identity) throw new Error('PERSONAL_RUN_PROOF_REQUIRED')
  const value = Object.freeze(Object.create(null)) as PreparedPersonalInferenceRunAuthority
  sources.set(value, { scope, admission: input.humanAuthority, receipt })
  return value
}

/** Database custody only; configured human facts never become the agent's effective actor. */
export async function consumePersonalInferenceRunAuthority(db: PrismaClient | Prisma.TransactionClient,
  prepared: PreparedPersonalInferenceRunAuthority): Promise<Exclude<LiveEntitlements, { kind: 'denied' }>> {
  const source = sources.get(prepared)
  if (!source) throw new Error('PERSONAL_RUN_PROOF_REQUIRED')
  const decision = source.admission && source.receipt
    ? await source.admission.consume(db, source.scope, source.receipt)
    : await resolveLiveEntitlementDecision(db, { organizationId: source.scope.organizationId,
      userId: source.scope.userId })
  if (decision.status === 'unavailable' || decision.status === 'expired') {
    throw new PersonalInferenceAuthorityUnavailableError()
  }
  if (decision.status !== 'allowed' || !source.admission && decision.entitlements.kind !== 'local') {
    throw new Error('PERSONAL_RUN_PROOF_REQUIRED')
  }
  return decision.entitlements
}
