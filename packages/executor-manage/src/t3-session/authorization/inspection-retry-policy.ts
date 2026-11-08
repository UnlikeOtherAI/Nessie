import { matchesActorAuthorityReference } from '@nessie/schemas'
import type { T3OperationAdmission } from './operation-admission.js'
import { captureT3OperationReference } from './operation-admission.js'
import { executionDigest } from './native-execution-crypto.js'

/** Negative-only comparison after the actual initiating admission was consumed.
 * It allows a freshly prepared actor deadline to find the original inspection,
 * never replaces that reference or its original expiry/initiating actor.
 * Credential rotation is deliberately not reconciled by this comparison.
 */
export const matchesT3InspectionInitiator = (admission: T3OperationAdmission, saved: unknown): boolean => {
  const current = captureT3OperationReference(admission)
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return false
  const wrapper = saved as Record<string, unknown>
  if (wrapper.version !== 1 || !wrapper.credential || !wrapper.initiation || !admission.initiation
    || executionDigest(wrapper.initiation) !== executionDigest(admission.initiation)) return false
  if (executionDigest(wrapper.credential) === executionDigest(current)) return true
  if (current.kind !== 'actor' || typeof wrapper.credential !== 'object') return false
  const original = wrapper.credential as Record<string, unknown>
  if (original.kind !== 'actor' || original.version !== 1 || typeof original.expiresAt !== 'string'
    || !Number.isFinite(Date.parse(original.expiresAt)) || Date.parse(original.expiresAt) <= Date.now()
    || !matchesActorAuthorityReference(original.actor, admission.actor)
    || !original.actor || typeof original.actor !== 'object') return false
  const actor = original.actor as { actionContext?: { agentId?: unknown } }
  return actor.actionContext?.agentId === admission.actor.actionContext.agentId
    && original.purpose === current.purpose
    && executionDigest(original.operation) === executionDigest(current.operation)
    && executionDigest(original.target) === executionDigest(current.target)
    && executionDigest(original.initiation) === executionDigest(current.initiation)
}
