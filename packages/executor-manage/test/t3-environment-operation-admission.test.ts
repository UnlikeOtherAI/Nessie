import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { decodeExecutorT3Request } from '@nessie/schemas/t3-session'
import { consumeT3OperationAdmission, consumeT3NativeEffectAdmission, t3OperationPurpose,
  type T3OperationAdmission } from '../src/t3-session/authorization/operation-admission.js'
import { captureT3CredentialReference,
  type T3AuthenticatedCredential } from '../src/t3-session/authorization/credential-access.js'
import type { T3CredentialDb } from '../src/t3-session/authorization/credential-store.js'
import { captureT3InitiationReference, createT3GatewayInitiation,
  type T3OperationInitiation } from '../src/t3-session/authorization/operation-initiation.js'

test('original vcs.listRefs refresh is classified as a command despite the historical ledger receipt field', () => {
  const base = { transportVersion: 1, protocolVersion: 2,
    sourceRevision: '25bf84ab07f53f141c20239c63e383823a9d5ea0', executorId: randomUUID(),
    environmentId: 'exact:environment', connectionEpoch: '9007199254740993', runtimeGeneration: 'synthetic',
    correlationId: randomUUID(), relayOrdinal: 0, kind: 'request', method: 'vcs.listRefs' }
  assert.equal(t3OperationPurpose(decodeExecutorT3Request({ ...base, commandId: randomUUID(), input: { cwd: '/synthetic', refresh: true } })), 'command')
  assert.equal(t3OperationPurpose(decodeExecutorT3Request({ ...base, input: { cwd: '/synthetic', refresh: false } })), 'read')
})

test('serialized or caller-created objects cannot supply the in-process credential or operation brand', async () => {
  assert.throws(() => captureT3CredentialReference({ familyId: randomUUID(), credentialId: randomUUID() } as T3AuthenticatedCredential), { code: 'T3_ENVIRONMENT_CREDENTIAL_INVALID' })
  const forged = { actor: {}, reference: {}, deadline: new Date(Date.now() + 60_000).toISOString(),
    requestDigest: 'a'.repeat(64), request: {}, targets: [], purpose: 'command' } as unknown as T3OperationAdmission
  const unusedDb = {} as T3CredentialDb
  await assert.rejects(consumeT3OperationAdmission(unusedDb, forged), { code: 'T3_ENVIRONMENT_AUTHORITY_CHANGED' })
  await assert.rejects(consumeT3NativeEffectAdmission(unusedDb, forged,
    { providerSessionId: 'claimed' } as Parameters<typeof consumeT3NativeEffectAdmission>[2]),
    { code: 'T3_ENVIRONMENT_AUTHORITY_CHANGED' })
})

test('caller-supplied provenance cannot establish trusted initiation', () => {
  assert.throws(() => captureT3InitiationReference({ provenance: { createdBy: 'user', creationSource: 'web' } } as T3OperationInitiation), { code: 'T3_ENVIRONMENT_AUTHORITY_CHANGED' })
  assert.throws(() => createT3GatewayInitiation({ actor: { actor: { actorType: 'user', actorId: 'claimed' } } } as T3AuthenticatedCredential), { code: 'T3_ENVIRONMENT_CREDENTIAL_INVALID' })
})
