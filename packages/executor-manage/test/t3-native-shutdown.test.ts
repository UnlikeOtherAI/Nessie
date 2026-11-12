import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { T3ExecutionShutdownPreparationPayloadSchema, T3ExecutionShutdownAdmissionSchema,
  T3NativeExecutionShutdownInputSchema, T3_EXECUTION_SHUTDOWN_PREPARATION_DOMAIN }
  from '@nessie/schemas/t3-session'
import { executionIssuerKeyId } from '../src/t3-session/authorization/native-execution-crypto.js'
import { verifyT3ShutdownEvidence,
  matchesT3ShutdownEvidence } from '../src/t3-session/authorization/native-shutdown-evidence.js'
import { captureT3NativeShutdownAdmission, consumeT3NativeShutdownAdmission,
  type T3NativeShutdownAdmission } from '../src/t3-session/authorization/native-execution-shutdown.js'
import { signT3NativeShutdownAdmission } from '../src/t3-session/broker/native-shutdown-signing.js'
import type { T3NativeExecutionContext } from '../src/t3-session/authorization/native-execution-context.js'
import type { T3CredentialDb } from '../src/t3-session/authorization/credential-store.js'
import type { T3OperationAdmission } from '../src/t3-session/authorization/operation-admission.js'

// Synthetic crypto/context, not native enrollment or positive operation authority.
const fixture = () => {
  const raw = JSON.parse(readFileSync(new URL(
    '../../../executor/test/t3-session-runtime/fixtures/execution-shutdown.json', import.meta.url), 'utf8'))
  const keys = generateKeyPairSync('ed25519'), now = Date.now()
  raw.preparation.issuedAtMs = now - 100; raw.preparation.expiresAtMs = now + 4900
  raw.preparation.observation.observedAtMs = now - 100
  raw.preparation.observation.selectionAtMs = now - 100
  const observed = T3ExecutionShutdownPreparationPayloadSchema.parse(raw.preparation)
  const publicKey = keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  const keyId = executionIssuerKeyId(publicKey)
  const context = { binding: observed.binding, issuer: { publicKey, keyId },
    graph: { custody: observed.evidence.custody, nonce: observed.acceptedGraphNonce, issuedAtMs: now - 10000 },
    expiresAt: new Date(now + 60000), source: { admissions: [
      { sourceGrant: { expiresAt: new Date(now + 60000).toISOString() } },
    ] } } as unknown as T3NativeExecutionContext
  const signed = (value: unknown) => {
    const payload = JSON.stringify(value), domain = T3_EXECUTION_SHUTDOWN_PREPARATION_DOMAIN
    return { domain, keyId, payload,
      signature: sign(null, Buffer.from(`${domain}\n${payload}`), keys.privateKey).toString('base64url') }
  }
  return { observed, context, signed, now }
}
test('shutdown evidence uses the enrolled key, exact bytes, current original graph and complete target metadata', () => {
  const { observed: p, context, signed } = fixture(), receipt = signed(p)
  assert.deepEqual(verifyT3ShutdownEvidence(context, receipt).observed, p)
  assert.throws(() => verifyT3ShutdownEvidence(context, { ...receipt, payload: ` ${receipt.payload}` }))
  assert.throws(() => verifyT3ShutdownEvidence(context, { ...receipt, domain: 'another-purpose' }))
  for (const changed of [{ ...p, slotId: '0'.repeat(64), nonce: '0'.repeat(64) },
    { ...p, acceptedGraphNonce: '0'.repeat(64) }, { ...p, action: 'runtime-recover' },
    { ...p, binding: { ...p.binding, commandId: 'foreign-command' } },
    { ...p, evidence: { ...p.evidence, custody: { ...p.evidence.custody, serviceImageDigest: '0'.repeat(64) } } },
    { ...p, expiresAtMs: p.observation.selectionAtMs + 5001 }, { ...p, providerSessionId: 'not-authority' }]) {
    assert.throws(() => verifyT3ShutdownEvidence(context, signed(changed)))
  }
})
test('shutdown evidence never renews the original observation, parent or source window', () => {
  const { observed: p, context, signed, now } = fixture()
  context.expiresAt = new Date(now + 700)
  assert.equal(verifyT3ShutdownEvidence(context, signed(p)).expiresAtMs, now + 700)
  context.source = { ...context.source, admissions: context.source.admissions.map(scope => ({ ...scope,
    sourceGrant: { ...scope.sourceGrant, expiresAt: new Date(now + 300).toISOString() } })) }
  assert.equal(verifyT3ShutdownEvidence(context, signed(p)).expiresAtMs, now + 300)
  context.expiresAt = new Date(0)
  assert.throws(() => verifyT3ShutdownEvidence(context, signed(p)))
})
test('shutdown stored evidence compares all targets, source fields and exact preparation receipt', () => {
  const { observed: p, context, signed, now } = fixture()
  const evidence = verifyT3ShutdownEvidence(context, signed(p))
  const saved = T3ExecutionShutdownAdmissionSchema.parse({ ...p, issuerKeyId: context.issuer.keyId,
    preparationReceiptDigest: evidence.receiptDigest, nonce: 'c'.repeat(64), issuedAtMs: now, expiresAtMs: now + 1000 })
  assert.equal(matchesT3ShutdownEvidence(saved, evidence, context.issuer.keyId), true)
  for (const changed of [{ ...saved, preparationReceiptDigest: 'sha256:' + '0'.repeat(64) },
    { ...saved, evidence: { ...saved.evidence, destinationDatabaseIdentity: 'replacement' } },
    { ...saved, observation: { ...saved.observation, targets: [] } },
    { ...saved, expiresAtMs: evidence.expiresAtMs + 1 }]) {
    assert.equal(matchesT3ShutdownEvidence(changed, evidence, context.issuer.keyId), false)
  }
})
test('raw selectors, parsed admissions and unsealed operations cannot authorize or sign shutdown writes', async () => {
  const { observed, signed } = fixture(), input = { preparationReceipt: signed(observed) }
  for (const extra of [{ targets: [] }, { graphId: 'a'.repeat(64) }, { authorityDigest: observed.observation.authorityDigest }]) {
    assert.equal(T3NativeExecutionShutdownInputSchema.safeParse({ ...input, ...extra }).success, false)
  }
  assert.throws(() => captureT3NativeShutdownAdmission(observed as unknown as T3NativeShutdownAdmission))
  assert.throws(() => signT3NativeShutdownAdmission({ kid: 'not-a-signer', privateKeyPem: 'not-a-key' },
    observed as unknown as T3NativeShutdownAdmission))
  await assert.rejects(consumeT3NativeShutdownAdmission({} as T3CredentialDb, {} as T3OperationAdmission, input))
})
