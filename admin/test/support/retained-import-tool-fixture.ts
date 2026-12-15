import type { ApiClient } from '../../src/lib/api-client'
import { ApiClientError } from '@nessie/client-core'

export const retainedToolIds = {
  executor: '10000000-0000-4000-8000-000000000001',
  other: '10000000-0000-4000-8000-000000000002',
  offer: '20000000-0000-4000-8000-000000000001',
  enrollment: '30000000-0000-4000-8000-000000000001',
  request: '40000000-0000-4000-8000-000000000001',
  grant: '50000000-0000-4000-8000-000000000001',
  generation: '60000000-0000-4000-8000-000000000001',
}
const ids = retainedToolIds
export const retainedImportToolFixture = (executorId = ids.executor) => {
  const source = { executorId, environmentId: 'original-environment',
    physicalRootKey: 'original-root', admittedRootKey: 'admitted-root',
    databaseIdentity: 'original-database', environmentIdentity: 'original-identity' }
  const recipient = { subject: 'uoa-subject-do-not-export', organizationId: ids.executor, teamId: ids.other }
  const offer = { ...source, offerId: ids.offer, publicKey: 'PUBLIC-KEY-NOT-TOOL-OUTPUT',
    keyId: 'a'.repeat(64), expiresAtMs: Date.now() + 240_000 }
  const review = { enrollmentId: ids.enrollment, status: 'active' as const,
    challenge: { ...source, publicKey: offer.publicKey, keyId: offer.keyId, expiresAtMs: offer.expiresAtMs,
      enrollmentId: ids.enrollment, nonce: 'N'.repeat(43), recipient },
    delegation: 'prospective-source-issuer' as const, historicalOwnership: 'unproven' as const }
  const request = { requestId: ids.request, issuerEnrollmentId: ids.enrollment,
    selection: { kind: 'threads' as const, threadIds: ['original-b', 'original-a'], projectIds: ['project-original'] },
    acceptedBaseline: 'not_attested_by_original_source' as const, grantExpiresAtMs: offer.expiresAtMs }
  const challenge = { ...source, ...request, captureGeneration: 'product-capture-generation', version: 1 as const,
    challengeId: ids.grant, nonce: 'N'.repeat(43), grantGeneration: ids.generation,
    organizationId: ids.executor, teamId: ids.other, recipient, purpose: 'retained-import-read-publish' as const,
    issuedAtMs: Date.now(), expiresAtMs: offer.expiresAtMs, issuerKeyId: offer.keyId }
  const grant = { grantId: ids.grant, generation: ids.generation, status: 'pending' as const,
    basis: 'prospective_import' as const, legacyCopyProvenance: 'not_attested_by_original_source' as const,
    challenge, selection: request.selection, expiresAtMs: offer.expiresAtMs }
  let issuerStatus: 'active' | 'pending-human' | 'revoked' = 'active'
  let grantStatus: 'pending' | 'revoked' = 'pending'
  let denied = false, loseNext = false
  let afterMutation: (() => void) | undefined
  let beforeRead: (() => void) | undefined
  const calls: { method: string; path: string; body?: unknown }[] = []
  const mutationSignals: AbortSignal[] = []
  const base = '/api/v1/executors/retained-t3-import'
  const currentIssuer = () => ({ ...review, status: issuerStatus })
  const currentGrant = () => ({ ...grant, status: grantStatus })
  type ResponseSchema = { parse(value: unknown): unknown }
  const get = async (path: string, schema: ResponseSchema) => {
    calls.push({ method: 'GET', path })
    beforeRead?.()
    if (denied) throw new ApiClientError('PRIVATE ERROR', 'SCOPE_ENTITLEMENT_DENIED', 403)
    if (path.startsWith(`${base}/issuers?`)) return schema.parse({ offers: [offer], enrollments: [currentIssuer()] })
    if (path === `${base}/issuer-enrollments/${ids.enrollment}`) return schema.parse(currentIssuer())
    if (path.startsWith(`${base}/grants?`)) return schema.parse([currentGrant()])
    if (path === `${base}/grants/${ids.grant}`) return schema.parse(currentGrant())
    throw new Error('Unexpected fixture read')
  }
  const mutate = async (method: string, path: string, body?: unknown) => {
    calls.push({ method, path, body })
    if (denied) throw new ApiClientError('PRIVATE ERROR', 'SCOPE_ENTITLEMENT_DENIED', 403)
    let result: unknown
    if (method === 'POST' && path === `${base}/issuer-enrollments`) result = currentIssuer()
    else if (method === 'POST' && path === `${base}/challenges`) result = challenge
    else if (method === 'DELETE' && path === `${base}/issuer-enrollments/${ids.enrollment}`) {
      issuerStatus = 'revoked'; result = currentIssuer()
    } else if (method === 'DELETE' && path === `${base}/grants/${ids.grant}`) {
      grantStatus = 'revoked'; result = { grantId: ids.grant, status: 'revoked' }
    } else throw new Error('Unexpected fixture mutation')
    afterMutation?.()
    if (loseNext) { loseNext = false; throw new Error('PRIVATE LOST RESPONSE') }
    return result
  }
  const api = { get,
    post: (path: string, body: unknown, _headers: unknown, schema: ResponseSchema,
      options?: { signal?: AbortSignal }) => {
      if (options?.signal) mutationSignals.push(options.signal)
      return mutate('POST', path, body).then(value => schema.parse(value))
    },
    delete: (path: string, _body: unknown, options?: { signal?: AbortSignal }) => {
      if (options?.signal) mutationSignals.push(options.signal)
      return mutate('DELETE', path)
    },
  } as unknown as ApiClient
  return { api, calls, mutationSignals, request, review, grant, offer, challenge,
    deny: () => { denied = true }, lose: () => { loseNext = true },
    pendingHuman: () => { issuerStatus = 'pending-human' },
    afterMutation: (callback: () => void) => { afterMutation = callback },
    beforeRead: (callback: () => void) => { beforeRead = callback },
  }
}
