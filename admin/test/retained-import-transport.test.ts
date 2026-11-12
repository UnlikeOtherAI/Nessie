import assert from 'node:assert/strict'
import test from 'node:test'
import type { ApiClient } from '@nessie/client-core'
import { RetainedIssuerReviewSchema, RetainedImportChallengeSchema } from '@nessie/schemas'
import { createRetainedImportTransport } from '../src/facades/executors/retained-import-transport'

const executorId = '10000000-0000-4000-8000-000000000001'
const enrollmentId = '20000000-0000-4000-8000-000000000001'
const offerId = '30000000-0000-4000-8000-000000000001'
const requestId = '40000000-0000-4000-8000-000000000001'
const grantId = '50000000-0000-4000-8000-000000000001'
const source = { executorId, environmentId: 'original/env', physicalRootKey: 'physical-root', admittedRootKey: 'admitted',
  databaseIdentity: 'database', environmentIdentity: 'environment', publicKey: 'public-key', keyId: 'a'.repeat(64),
  expiresAtMs: 2_000_000_000_000 }
const issuer = RetainedIssuerReviewSchema.parse({ enrollmentId, status: 'pending-human',
  challenge: { ...source, enrollmentId, nonce: 'a'.repeat(43), recipient: {
    subject: 'current-uoa-subject', organizationId: 'current-org', teamId: 'selected-team' } },
  delegation: 'prospective-source-issuer', historicalOwnership: 'unproven' })
const input = { requestId, issuerEnrollmentId: enrollmentId, selection: { kind: 'whole_source' as const },
  acceptedBaseline: 'not_attested_by_original_source' as const, grantExpiresAtMs: source.expiresAtMs }
const physicalSource = { executorId, environmentId: source.environmentId, physicalRootKey: source.physicalRootKey,
  admittedRootKey: source.admittedRootKey, databaseIdentity: source.databaseIdentity,
  environmentIdentity: source.environmentIdentity }
const challenge = RetainedImportChallengeSchema.parse({ ...input, ...physicalSource, version: 1, challengeId: grantId,
  nonce: 'a'.repeat(43), captureGeneration: 'server-issued-generation', grantGeneration: requestId,
  organizationId: executorId, teamId: enrollmentId, recipient: issuer.challenge.recipient,
  purpose: 'retained-import-read-publish', issuedAtMs: source.expiresAtMs - 100_000,
  expiresAtMs: source.expiresAtMs, issuerKeyId: source.keyId })
const grant = { grantId, generation: requestId, status: 'pending', basis: 'prospective_import',
  legacyCopyProvenance: 'not_attested_by_original_source', challenge, selection: input.selection, expiresAtMs: source.expiresAtMs }

function fixture() {
  const calls: { method: string; path: string; body?: unknown }[] = []
  let issuerValue: unknown = structuredClone(issuer)
  let grantValue: unknown = structuredClone(grant)
  let deleted: unknown = { grantId, status: 'revoked' }
  let failPost = false
  const api = {
    get: async (path: string, schema: { parse?: (raw: unknown) => unknown; safeParse: (raw: unknown) => unknown }) => {
      calls.push({ method: 'GET', path })
      const value = path.includes('/issuers?') ? { offers: [{ ...source, offerId }], enrollments: [issuerValue] }
        : path.includes('/issuer-enrollments/') ? issuerValue : path.includes('/grants?') ? [grantValue] : grantValue
      // The production client validates each schema before returning data.
      return schema.parse!(value)
    },
    post: async (path: string, body: unknown) => {
      calls.push({ method: 'POST', path, body: structuredClone(body) })
      if (failPost) { failPost = false; throw new Error('Connection lost after write') }
      return path.endsWith('/challenges') ? structuredClone(challenge) : issuerValue
    },
    delete: async (path: string) => { calls.push({ method: 'DELETE', path }); return deleted },
  } as unknown as ApiClient
  return { transport: createRetainedImportTransport(api, executorId), calls,
    setIssuer: (value: unknown) => { issuerValue = value }, setGrant: (value: unknown) => { grantValue = value },
    setDeleted: (value: unknown) => { deleted = value }, failNextPost: () => { failPost = true } }
}

test('uncertain enrollment retries keep the same exact offer and request ID', async () => {
  const f = fixture()
  f.failNextPost()
  await assert.rejects(f.transport.requestIssuer({ offerId, requestId }), /Connection lost/)
  const result = await f.transport.requestIssuer({ offerId, requestId })
  assert.equal(result.enrollmentId, enrollmentId)
  assert.deepEqual(f.calls.filter(call => call.method === 'POST').map(call => call.body),
    [{ offerId, requestId }, { offerId, requestId }])
  assert.equal('approve' in f.transport, false)
  assert.equal('verification' in f.transport, false)
})

test('import sends only canonical selection and enrollment input, never invented source generation', async () => {
  const f = fixture()
  assert.equal((await f.transport.requestImport(input)).captureGeneration, 'server-issued-generation')
  assert.deepEqual(f.calls.find(call => call.method === 'POST')?.body, input)
})

test('a response for another computer or review ID cannot become current page authority', async () => {
  const f = fixture()
  f.setIssuer({ ...issuer, challenge: { ...issuer.challenge, executorId: requestId } })
  await assert.rejects(f.transport.discover(), /mismatch/)
  await assert.rejects(f.transport.readIssuer(enrollmentId), /mismatch/)
  await assert.rejects(f.transport.revokeIssuer(enrollmentId), /mismatch/)
  assert.equal(f.calls.some(call => call.method === 'DELETE'), false)
  f.setIssuer({ ...issuer, enrollmentId: grantId })
  await assert.rejects(f.transport.readIssuer(enrollmentId), /mismatch/)
})

test('grant reload checks exact ID and selection, and revoke parses a matching receipt', async () => {
  const f = fixture()
  assert.equal((await f.transport.listGrants())[0]?.status, 'pending')
  f.setGrant({ ...grant, grantId: requestId })
  await assert.rejects(f.transport.readGrant(grantId), /mismatch/)
  f.setGrant({ ...grant, selection: { kind: 'threads', threadIds: ['other'], projectIds: [] } })
  await assert.rejects(f.transport.readGrant(grantId), /mismatch/)
  f.setGrant(grant)
  f.setDeleted({ grantId, status: 'active' })
  await assert.rejects(f.transport.revokeGrant(grantId))
  f.setDeleted({ grantId: requestId, status: 'revoked' })
  await assert.rejects(f.transport.revokeGrant(grantId), /mismatch/)
  f.setDeleted({ grantId, status: 'revoked' })
  assert.deepEqual(await f.transport.revokeGrant(grantId), { grantId, status: 'revoked' })
})
