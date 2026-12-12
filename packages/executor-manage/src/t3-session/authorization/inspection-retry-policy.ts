import { matchesActorAuthorityReference, type AuthorizedActionContext } from '@nessie/schemas'
import type { T3OperationAdmission, T3OperationReference } from './operation-admission.js'
import { captureT3OperationReference } from './operation-admission.js'
import { executionDigest } from './native-execution-crypto.js'

/** Negative-only comparison after the actual initiating admission was consumed.
 * It allows a freshly prepared actor deadline to find the original inspection,
 * never replaces that reference or its original expiry/initiating actor.
 * Credential rotation is deliberately not reconciled by this comparison.
 */
export const matchesT3InspectionInitiator = (admission: T3OperationAdmission, saved: unknown): boolean => {
  const current = captureT3OperationReference(admission)
  return matchesSavedInitiator(current, admission.actor, admission.initiation, saved, true)
}

/** Negative-only metadata comparison, never authority or a refresh. The caller
 * must consume a fresh sealed inspection and verify the saved relay/fingerprint.
 * Only the saved actor-reference deadline is excluded; credentials never rotate.
 */
export const matchesT3ReceiptInitiatorReference = (
  current: T3OperationReference, actor: AuthorizedActionContext,
  initiation: T3OperationAdmission['initiation'], saved: unknown,
): boolean => matchesSavedInitiator(current, actor, initiation, saved, false)

const matchesSavedInitiator = (
  current: T3OperationReference, actualActor: AuthorizedActionContext,
  initiation: T3OperationAdmission['initiation'], saved: unknown, requireLiveActor: boolean,
): boolean => {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return false
  const wrapper = saved as Record<string, unknown>
  if (wrapper.version !== 1 || !wrapper.credential || !wrapper.initiation || !initiation
    || executionDigest(wrapper.initiation) !== executionDigest(initiation)) return false
  if (executionDigest(wrapper.credential) === executionDigest(current)) return true
  if (current.kind !== 'actor' || typeof wrapper.credential !== 'object') return false
  const original = wrapper.credential as Record<string, unknown>
  if (original.kind !== 'actor' || original.version !== 1 || typeof original.expiresAt !== 'string'
    || !Number.isFinite(Date.parse(original.expiresAt))
    || requireLiveActor && Date.parse(original.expiresAt) <= Date.now()
    || !matchesActorAuthorityReference(original.actor, actualActor)
    || !original.actor || typeof original.actor !== 'object'
    || !original.operation || !original.target || !original.initiation) return false
  const actor = original.actor as { actionContext?: { agentId?: unknown } }
  return actor.actionContext?.agentId === actualActor.actionContext.agentId
    && original.purpose === current.purpose
    && executionDigest(original.operation) === executionDigest(current.operation)
    && executionDigest(original.target) === executionDigest(current.target)
    && executionDigest(original.initiation) === executionDigest(current.initiation)
}
