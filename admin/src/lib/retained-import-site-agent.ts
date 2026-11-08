import {
  RETAINED_IMPORT_TOOL_OPERATIONS, projectRetainedImportToolResult,
  RetainedIssuerEnrollmentInputSchema, RetainedImportChallengeInputSchema, RetainedIssuerSourceSchema,
  type RetainedImportToolMethod,
} from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import { zodToJsonSchema } from 'zod-to-json-schema'
import type { SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'
import type { RetainedImportTransport } from '../facades/executors/retained-import-transport'

type Owner = {
  executorId: string
  transport: RetainedImportTransport
  /** Mounted document/team/source fence only; the canonical service decides authority. */
  active: () => boolean
  /** Existing panel mutation controls are disabled while its canonical UI mutation is pending. */
  blocked: () => boolean
  changed: () => void
}
class Refusal extends Error { constructor(readonly reason: string) { super(reason) } }
const refuse = (reason: string): never => { throw new Refusal(reason) }
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length
const sourceKey = (source: Record<string, unknown>) => JSON.stringify(RetainedIssuerSourceSchema.parse(
  Object.fromEntries(Object.keys(RetainedIssuerSourceSchema.shape).map(key => [key, source[key]])),
))
const digest = async (value: unknown) => Array.from(new Uint8Array(await crypto.subtle.digest(
  'SHA-256', new TextEncoder().encode(JSON.stringify(value)),
)), byte => byte.toString(16).padStart(2, '0')).join('')

/** Eight canonical finite actions. No human approval, daemon operation, lease or alternate API. */
export const createRetainedImportSiteAgentCapabilities = (owner: Owner): SiteAgentCapabilityDefinition[] => {
  const attempted = new Map<string, string>()
  let writing = false
  const active = (signal: AbortSignal) => {
    if (signal.aborted || !owner.active()) refuse('page_retired')
  }
  const sameComputer = (executorId: string) => {
    if (executorId !== owner.executorId) refuse('computer_changed')
  }
  const issuer = async (enrollmentId: string, signal: AbortSignal) => {
    const review = await owner.transport.readIssuer(enrollmentId)
    active(signal)
    sameComputer(review.challenge.executorId)
    if (review.enrollmentId !== enrollmentId || review.challenge.enrollmentId !== enrollmentId) {
      refuse('issuer_changed')
    }
    return review
  }
  const grant = async (grantId: string, signal: AbortSignal) => {
    const review = await owner.transport.readGrant(grantId)
    active(signal)
    sameComputer(review.challenge.executorId)
    if (review.grantId !== grantId || review.challenge.challengeId !== grantId) refuse('grant_changed')
    return review
  }
  return RETAINED_IMPORT_TOOL_OPERATIONS.map(operation => ({
    name: operation.name, description: `${operation.description} Current computer and selected team only. `
      + 'Human verification and local confirmation cannot be performed by a tool. '
      + 'After an uncertain response retain the exact IDs and input; cancellation does not undo accepted work.',
    inputSchema: zodToJsonSchema(operation.inputSchema, { $refStrategy: 'none' }),
    annotations: { readOnlyHint: operation.scope === 'coding_sessions_read',
      consequentialHint: operation.scope !== 'coding_sessions_read', untrustedContentHint: true },
    execute: async (raw, { signal }) => {
      const mutation = operation.scope === 'coding_sessions_execute'
      let dispatched = false, ownsWrite = false
      let references: Record<string, unknown> = {}
      try {
        active(signal)
        if (bytes(raw) > 16_000) refuse('invalid_arguments')
        const parsed = operation.inputSchema.safeParse(raw)
        if (!parsed.success) refuse('invalid_arguments')
        const input = parsed.data as Record<string, unknown>
        references = Object.fromEntries(['requestId', 'enrollmentId', 'grantId']
          .filter(key => typeof input[key] === 'string').map(key => [key, input[key]]))
        if ('executorId' in input) sameComputer(String(input.executorId))
        if (mutation) {
          if (owner.blocked()) refuse('control_disabled')
          if (writing) refuse('operation_in_progress')
          writing = true; ownsWrite = true
          const id = String(input.requestId ?? input.enrollmentId ?? input.grantId)
          const key = `${operation.method}:${id}`
          const hash = await digest(input)
          active(signal)
          if (attempted.has(key) && attempted.get(key) !== hash) refuse('request_id_conflict')
          if (!attempted.has(key) && attempted.size >= 32) refuse('page_operation_limit')
          // Fingerprints only, no challenges, proofs or request bodies are retained.
          attempted.set(key, hash)
        }
        const dispatch = async <T>(call: () => Promise<T>) => {
          active(signal)
          if (owner.blocked()) refuse('control_disabled')
          dispatched = true
          return call()
        }
        const execute = async (method: RetainedImportToolMethod): Promise<unknown> => {
          switch (method) {
            case 'discover': {
              const result = await owner.transport.discover()
              active(signal)
              for (const offer of result.offers) sameComputer(offer.executorId)
              for (const review of result.enrollments) sameComputer(review.challenge.executorId)
              return result
            }
            case 'listGrants': {
              const result = await owner.transport.listGrants()
              active(signal)
              for (const review of result) sameComputer(review.challenge.executorId)
              return result
            }
            case 'readIssuer': return issuer(String(input.enrollmentId), signal)
            case 'readGrant': return grant(String(input.grantId), signal)
            case 'requestIssuer': {
              const request = RetainedIssuerEnrollmentInputSchema.parse(input)
              const discovery = await owner.transport.discover()
              active(signal)
              const offer = discovery.offers.find(row => row.offerId === request.offerId)
              if (!offer) return refuse('offer_unavailable')
              sameComputer(offer.executorId)
              const result = await dispatch(() => owner.transport.requestIssuer(request, { signal }))
              active(signal)
              sameComputer(result.challenge.executorId)
              if (result.challenge.keyId !== offer.keyId || sourceKey(result.challenge) !== sourceKey(offer)) {
                refuse('issuer_changed')
              }
              return result
            }
            case 'requestImport': {
              const request = RetainedImportChallengeInputSchema.parse(input)
              const review = await issuer(request.issuerEnrollmentId, signal)
              if (review.status !== 'active') return refuse('issuer_not_active')
              const result = await dispatch(() => owner.transport.requestImport(request, { signal }))
              active(signal)
              sameComputer(result.executorId)
              const echoed = RetainedImportChallengeInputSchema.parse(Object.fromEntries(
                Object.keys(request).map(key => [key, result[key as keyof typeof result]]),
              ))
              if (JSON.stringify(echoed) !== JSON.stringify(request)
                || sourceKey(result) !== sourceKey(review.challenge) || result.issuerKeyId !== review.challenge.keyId) {
                refuse('grant_changed')
              }
              return result
            }
            case 'revokeIssuer': {
              const id = String(input.enrollmentId)
              await issuer(id, signal)
              const result = await dispatch(() => owner.transport.revokeIssuer(id, { signal }))
              active(signal)
              sameComputer(result.challenge.executorId)
              if (result.enrollmentId !== id || result.status !== 'revoked') refuse('issuer_changed')
              return result
            }
            case 'revokeGrant': {
              const id = String(input.grantId)
              await grant(id, signal)
              const result = await dispatch(() => owner.transport.revokeGrant(id, { signal }))
              active(signal)
              if (result.grantId !== id || result.status !== 'revoked') refuse('grant_changed')
              return result
            }
          }
        }
        const result = await execute(operation.method)
        active(signal)
        const value = projectRetainedImportToolResult(operation.method, result)
        if (bytes(value) > 24_000) refuse('result_exceeds_page_limit')
        if (mutation) owner.changed()
        return { status: 'observed', operation: operation.method, kind: operation.kind, value }
      } catch (error) {
        if (dispatched) {
          owner.changed()
          if (!(error instanceof ApiClientError && [400, 401, 403, 404, 409, 422].includes(error.status))) {
            return { status: 'outcome_unknown', operation: operation.method, ...references, retry: operation.retry }
          }
        }
        return { status: 'refused', reason: error instanceof Refusal ? error.reason : 'canonical_operation_refused',
          operation: operation.method, ...references }
      } finally { if (ownsWrite) writing = false }
    },
  }))
}
