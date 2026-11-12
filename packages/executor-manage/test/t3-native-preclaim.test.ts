import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { T3ExecutionPreclaimPreparationPayloadSchema, T3ExecutionPreclaimAdmissionSchema,
  T3_EXECUTION_PRECLAIM_PREPARATION_DOMAIN, T3_EXECUTION_PRECLAIM_ID_DOMAIN,
  T3NativeExecutionPreclaimInputSchema } from '@nessie/schemas/t3-session'
import { executionDigest, executionIssuerKeyId } from '../src/t3-session/authorization/native-execution-crypto.js'
import { verifyT3PreclaimEvidence,
  matchesT3PreclaimEvidence } from '../src/t3-session/authorization/native-preclaim-evidence.js'
import { captureT3NativeExecutionPreclaimAdmission, consumeT3NativeExecutionPreclaimAdmission,
  type T3NativeExecutionPreclaimAdmission } from '../src/t3-session/authorization/native-execution-preclaims.js'
import { signT3NativeExecutionPreclaimAdmission } from '../src/t3-session/broker/native-preclaim-signing.js'
import type { T3NativeExecutionContext } from '../src/t3-session/authorization/native-execution-context.js'
import type { T3CredentialDb } from '../src/t3-session/authorization/credential-store.js'
import type { T3OperationAdmission } from '../src/t3-session/authorization/operation-admission.js'

const fixture = () => {
  // Synthetic crypto/context plus shared original row facts; no issuer enrollment,
  // sealed operation, SQL mutation or successful production admission is implied.
  const raw = JSON.parse(readFileSync(new URL(
    '../../../executor/test/t3-session-runtime/fixtures/execution-preclaim.json', import.meta.url), 'utf8'))
  const keys = generateKeyPairSync('ed25519'), now = Date.now()
  raw.preparation.issuedAtMs = now - 100
  raw.preparation.expiresAtMs = now + 4900
  raw.preparation.bound.observation.observedAtMs = now - 100
  const observed = T3ExecutionPreclaimPreparationPayloadSchema.parse(raw.preparation)
  const publicKey = keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  const keyId = executionIssuerKeyId(publicKey)
  const context = { binding: observed.binding, issuer: { publicKey, keyId },
    graph: { custody: observed.evidence.custody, nonce: observed.acceptedGraphNonce, issuedAtMs: now - 10000 },
    request: { input: { initialMessage: { messageId: observed.bound.original.messageId } } },
    expiresAt: new Date(now + 60000), source: { admissions: [
      { sourceGrant: { expiresAt: new Date(now + 60000).toISOString() } },
    ] } } as unknown as T3NativeExecutionContext
  const signed = (value: unknown) => {
    const payload = JSON.stringify(value), domain = T3_EXECUTION_PRECLAIM_PREPARATION_DOMAIN
    return { domain, keyId, payload,
      signature: sign(null, Buffer.from(`${domain}\n${payload}`), keys.privateKey).toString('base64url') }
  }
  return { observed, context, signed, now, expectedClaimId: raw.expectedClaimId as string }
}

test('preclaim uses the shared permanent Unicode graph/effect/attempt identity and exact enrolled bytes', () => {
  const { observed, context, signed, expectedClaimId } = fixture()
  assert.equal(executionDigest({ domain: T3_EXECUTION_PRECLAIM_ID_DOMAIN,
    executorId: observed.binding.executorId, sourceEvidenceDigest: observed.binding.sourceEvidenceDigest,
    acceptedGraphNonce: observed.acceptedGraphNonce, effectId: observed.bound.observation.effectId,
    attemptCount: observed.bound.observation.attemptCount }).slice(7), expectedClaimId)
  const receipt = signed(observed)
  assert.deepEqual(verifyT3PreclaimEvidence(context, receipt).observed, observed)
  assert.throws(() => verifyT3PreclaimEvidence(context, { ...receipt, payload: ` ${receipt.payload}` }))
  assert.throws(() => verifyT3PreclaimEvidence(context, { ...receipt, domain: 'another-domain' }))
  const other = fixture()
  assert.throws(() => verifyT3PreclaimEvidence(context, other.signed(observed)))
})

test('preclaim rejects another original parent, accepted row, message, custody or logical attempt', () => {
  const { observed: p, context, signed, now } = fixture()
  for (const changed of [
    { ...p, claimId: '0'.repeat(64), nonce: '0'.repeat(64) },
    { ...p, acceptedGraphNonce: '0'.repeat(64) },
    { ...p, binding: { ...p.binding, commandId: 'foreign-command' } },
    { ...p, evidence: { ...p.evidence, custody: { ...p.evidence.custody, serviceImageDigest: '0'.repeat(64) } } },
    { ...p, bound: { ...p.bound, observation: { ...p.bound.observation, attemptCount: 3 } } },
    { ...p, bound: { ...p.bound, observation: { ...p.bound.observation, commandId: 'foreign-release' } } },
    { ...p, bound: { ...p.bound, original: { ...p.bound.original, messageId: 'foreign-message' } } },
    { ...p, bound: { ...p.bound, original: { ...p.bound.original, parentCommandType: 'thread.metadata.update' } } },
    { ...p, issuedAtMs: now + 1000 }, { ...p, expiresAtMs: p.issuedAtMs + 5001 },
    { ...p, providerSessionId: 'no-process-authority' },
  ]) assert.throws(() => verifyT3PreclaimEvidence(context, signed(changed)))
  context.request.input.initialMessage = undefined
  assert.throws(() => verifyT3PreclaimEvidence(context, signed(p)))
})

test('preclaim never renews observation lifetime and retains shorter parent and source bounds', () => {
  const { observed, context, signed, now } = fixture()
  const p = { ...observed, issuedAtMs: now - 4000, expiresAtMs: now + 1000,
    bound: { ...observed.bound, observation: { ...observed.bound.observation, observedAtMs: now - 4000 } } }
  assert.equal(verifyT3PreclaimEvidence(context, signed(p)).expiresAtMs, now + 1000)
  context.expiresAt = new Date(now + 800)
  assert.equal(verifyT3PreclaimEvidence(context, signed(p)).expiresAtMs, now + 800)
  context.source = { ...context.source, admissions: context.source.admissions.map(scope => ({ ...scope,
    sourceGrant: { ...scope.sourceGrant, expiresAt: new Date(now + 500).toISOString() } })) }
  assert.equal(verifyT3PreclaimEvidence(context, signed(p)).expiresAtMs, now + 500)
  context.expiresAt = new Date(0)
  assert.throws(() => verifyT3PreclaimEvidence(context, signed(p)))
})

test('stored preclaim reconciliation compares all row/resource/lineage evidence and exact receipt digest', () => {
  const { observed, context, signed, now } = fixture()
  const evidence = verifyT3PreclaimEvidence(context, signed(observed)), issuerKeyId = context.issuer.keyId
  const saved = T3ExecutionPreclaimAdmissionSchema.parse({ ...observed, issuerKeyId,
    preparationReceiptDigest: evidence.receiptDigest, nonce: '0'.repeat(64), issuedAtMs: now })
  assert.equal(matchesT3PreclaimEvidence(saved, evidence, issuerKeyId), true)
  for (const changed of [
    { ...saved, evidence: { ...saved.evidence, resourceId: '0'.repeat(64) } },
    { ...saved, evidence: { ...saved.evidence, destinationDatabaseIdentity: 'replacement' } },
    { ...saved, bound: { ...saved.bound, observation: { ...saved.bound.observation, rowDigest: 'replacement' } } },
    { ...saved, bound: { ...saved.bound, original: { ...saved.bound.original, runId: 'replacement' } } },
    { ...saved, preparationReceiptDigest: 'replacement' }, { ...saved, expiresAtMs: observed.expiresAtMs + 1 },
  ]) assert.equal(matchesT3PreclaimEvidence(changed, evidence, issuerKeyId), false)
})

test('preclaim input cannot supply selectors and unsealed DTOs cannot reach the signer or consumer', async () => {
  const { observed, signed } = fixture(), input = { preparationReceipt: signed(observed) }
  assert.equal(T3NativeExecutionPreclaimInputSchema.safeParse(input).success, true)
  for (const field of ['binding', 'effectId', 'attemptCount', 'rowDigest', 'claimId', 'graphId', 'nonce',
    'deadline', 'expiresAtMs', 'providerSessionId', 'nativeId', 'sql']) {
    assert.equal(T3NativeExecutionPreclaimInputSchema.safeParse({ ...input, [field]: 'injected' }).success, false)
  }
  const forged = { claimId: observed.claimId,
    expiresAt: new Date(Date.now() + 5000).toISOString() } as T3NativeExecutionPreclaimAdmission
  assert.throws(() => captureT3NativeExecutionPreclaimAdmission(forged))
  let keyRead = false
  assert.throws(() => signT3NativeExecutionPreclaimAdmission({ kid: 'fixture', get privateKeyPem() {
    keyRead = true; throw new Error('signer reached')
  } }, forged))
  assert.equal(keyRead, false)
  await assert.rejects(consumeT3NativeExecutionPreclaimAdmission({} as T3CredentialDb,
    {} as T3OperationAdmission, input), { code: 'T3_ENVIRONMENT_AUTHORITY_CHANGED' })
})
