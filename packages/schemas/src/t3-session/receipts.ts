import { createHmac, timingSafeEqual } from 'node:crypto'
import { encodeExecutorT3Request, requestTargets, type ExecutorT3Request } from '@nessie/executor-protocol/t3-session'
import type { AuthorizedActionContext } from '@nessie/executor-protocol/access-context'
import { captureActorAuthorityReference } from '../authority-reference.js'

// The original Effect JSON encoder owns DateTime, compact and branded encodings.
type Json = ReturnType<typeof encodeExecutorT3Request>
type JsonObject = Exclude<Extract<Json, object>, readonly Json[]>
const isJsonObject = (value: Json): value is JsonObject =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const canonical = (value: Json | AuthorizedActionContext): string => JSON.stringify(value, (_key, part: unknown) => {
  if (part !== null && typeof part === 'object' && !Array.isArray(part)) {
    return Object.fromEntries(Object.entries(part).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
  }
  return part
})

/** Keyed fingerprints do not reveal low-entropy prompts, answers or resource paths. */
// Retry reconciliation supplies the receipt's captured actor reference. A fresh
// UOA check is separate; a rotated credential is not a new application command.
export const fingerprintT3Command = (input: {
  readonly key: Uint8Array
  readonly actor: AuthorizedActionContext
  readonly request: ExecutorT3Request
}): string => {
  if (input.key.byteLength < 32) throw new Error('T3_FINGERPRINT_KEY_TOO_SHORT')
  const request = input.request
  if (!request.commandId) throw new Error('T3_COMMAND_ID_REQUIRED')
  const authority = captureActorAuthorityReference(input.actor)
  // Correlation, epoch, generation and relay ordinal may change during delivery
  // reconciliation. Application source, method, body and actor may not.
  const body = encodeExecutorT3Request(request)
  if (!isJsonObject(body)) throw new Error('T3_REQUEST_ENCODING_INVALID')
  const application = Object.fromEntries(Object.entries(body).filter(([field]) =>
    !['correlationId', 'relayOrdinal', 'connectionEpoch', 'runtimeGeneration', 'sourceSequence'].includes(field)))
  const hmac = createHmac('sha256', input.key)
  hmac.update('nessie-t3-command-v1\0')
  hmac.update(canonical(application))
  hmac.update('\0')
  // Authority capture is a strict, existing product reference, never a profile.
  hmac.update(canonical(authority))
  hmac.update('\0')
  hmac.update(JSON.stringify(requestTargets(request)))
  return `hmac-sha256:${hmac.digest('hex')}`
}

export const requireSameT3Command = (recorded: string, candidate: string): void => {
  const a = Buffer.from(recorded)
  const b = Buffer.from(candidate)
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new Error('T3_COMMAND_ID_CONFLICT')
}

export type T3ReceiptState = 'prepared' | 'admitted' | 'provider_observed' | 'unknown' | 'rejected'
export type T3ReceiptEvidence =
  | { readonly state: 'prepared' | 'unknown' }
  | { readonly state: 'admitted'; readonly sourceSequence: bigint }
  | { readonly state: 'provider_observed'; readonly sourceSequence: bigint; readonly providerObservationRef: string }
  | { readonly state: 'rejected'; readonly rejectionCode: string }

/** Evidence is supplied by the engine/provider boundary, never transport success. */
export const requireT3ReceiptTransition = (previous: T3ReceiptState, evidence: T3ReceiptEvidence): void => {
  const allowed: Record<T3ReceiptState, readonly T3ReceiptState[]> = {
    prepared: ['prepared', 'admitted', 'unknown', 'rejected'],
    admitted: ['admitted', 'provider_observed', 'unknown'],
    provider_observed: ['provider_observed'], unknown: ['unknown', 'admitted', 'provider_observed', 'rejected'],
    rejected: ['rejected'],
  }
  if (!allowed[previous].includes(evidence.state)) throw new Error('T3_RECEIPT_TRANSITION_INVALID')
  if ('sourceSequence' in evidence && evidence.sourceSequence < 0n) throw new Error('T3_RECEIPT_SEQUENCE_INVALID')
  if ('providerObservationRef' in evidence && !evidence.providerObservationRef.trim()) throw new Error('T3_PROVIDER_EVIDENCE_REQUIRED')
  if ('rejectionCode' in evidence && !evidence.rejectionCode.trim()) throw new Error('T3_REJECTION_EVIDENCE_REQUIRED')
}
