import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import test from 'node:test'
import { T3ExecutionSecretReadPreparationPayloadSchema, T3ExecutionSecretReadAdmissionSchema,
  T3_EXECUTION_SECRET_READ_PREPARATION_DOMAIN } from '@nessie/schemas/t3-session'
import { executionIssuerKeyId } from '../src/t3-session/authorization/native-execution-crypto.js'
import { verifyT3SecretReadEvidence,
  matchesT3SecretReadEvidence } from '../src/t3-session/authorization/native-secret-read-evidence.js'
import { T3NativeExecutionSecretReadInputSchema, captureT3NativeExecutionSecretReadAdmission,
  consumeT3NativeExecutionSecretReadAdmission,
  type T3NativeExecutionSecretReadAdmission } from '../src/t3-session/authorization/native-execution-secret-reads.js'
import type { T3NativeExecutionContext } from '../src/t3-session/authorization/native-execution-context.js'
import type { T3OperationAdmission } from '../src/t3-session/authorization/operation-admission.js'
import type { T3CredentialDb } from '../src/t3-session/authorization/credential-store.js'

const hex = (value: string) => value.repeat(64), sha = (value: string) => `sha256:${hex(value)}`
// Synthetic cryptographic evidence exercises validation only; it cannot supply
// a sealed operation, enrolled production issuer or successful service read.
const fixture = () => {
  const keys = generateKeyPairSync('ed25519'), now = Date.now()
  const publicKey = keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  const keyId = executionIssuerKeyId(publicKey)
  const generation = { pid: 100, startedAt: 'original-start', bootId: 'original-boot' }
  const custody = { service: generation, controller: generation, supervisor: generation, runtime: generation,
    jobName: `Global\\NessieCustody-${hex('a')}`, releaseDigest: hex('b'), serviceImageDigest: hex('c') }
  const binding = { executorId: 'executor', environmentId: 'environment', threadId: 'thread',
    providerInstanceId: 'selected-codex', connectionEpoch: '1', runtimeGeneration: 'runtime',
    correlationId: 'correlation', commandId: 'command', requestSha256: sha('a'),
    relayHmac: `hmac-sha256:${hex('b')}`, actorReference: sha('c'), initiationReference: sha('d'),
    sourceEvidenceDigest: sha('e'), sourceRootKey: 'root', sourceGeneration: 'generation', driver: 'codex',
    continuationHomeKey: 'continuation', historyHomeKey: 'history', credentialBindingId: hex('f') }
  const observed = T3ExecutionSecretReadPreparationPayloadSchema.parse({
    version: 1, action: 'selected-provider-secret-read', binding, acceptedGraphNonce: hex('1'),
    planId: hex('2'), planDigest: sha('3'), readId: hex('4'), evidence: {
      resourceId: hex('5'), resourceGeneration: sha('6'), settingsIdentity: 'settings', settingsDigest: hex('7'),
      providerInstanceId: binding.providerInstanceId, providerConfigDigest: sha('8'), secretProvidersDigest: sha('9'),
      credentialHomeReferenceId: binding.credentialBindingId, custody,
    }, slot: { index: 7, name: 'PROVIDER_KEY', reference: { provider: 'vault', reference: 'op://Vault/Item/field' } },
    recipient: { slotId: hex('a'), generation }, tool: { kind: 'one_password', installationDigest: sha('b'),
      imageDigest: sha('c'), version: '2.41.1', account: 'configured-account',
      ownerProfileIdentity: 'protected-profile',
      environmentDigest: sha('d'), processDescriptorDigest: sha('e') },
    maxValueBytes: 65536, nonce: hex('4'), issuedAtMs: now - 100, expiresAtMs: now + 4900,
  })
  const context = { binding: observed.binding, issuer: { publicKey, keyId },
    graph: { custody, nonce: observed.acceptedGraphNonce, issuedAtMs: now - 10000 },
    expiresAt: new Date(now + 60000), source: { admissions: [
      { sourceGrant: { expiresAt: new Date(now + 60000).toISOString() } },
    ] } } as unknown as T3NativeExecutionContext
  const signed = (value: unknown) => {
    const payload = JSON.stringify(value), domain = T3_EXECUTION_SECRET_READ_PREPARATION_DOMAIN
    return { domain, keyId, payload,
      signature: sign(null, Buffer.from(`${domain}\n${payload}`), keys.privateKey).toString('base64url') }
  }
  return { observed, context, signed, now }
}

test('secret read requires enrolled exact bytes and exact original graph, custody and recipient', () => {
  const { observed, context, signed, now } = fixture(), receipt = signed(observed)
  assert.deepEqual(verifyT3SecretReadEvidence(context, receipt).observed, observed)
  assert.throws(() => verifyT3SecretReadEvidence(context, { ...receipt, payload: ` ${receipt.payload}` }))
  assert.throws(() => verifyT3SecretReadEvidence(context, { ...receipt, keyId: hex('0') }))
  for (const changed of [
    { ...observed, acceptedGraphNonce: hex('0') },
    { ...observed, binding: { ...observed.binding, commandId: 'different-original-command' } },
    { ...observed, binding: { ...observed.binding, sourceEvidenceDigest: sha('0') } },
    { ...observed, evidence: { ...observed.evidence, custody: { ...observed.evidence.custody,
      serviceImageDigest: hex('0') } } },
    { ...observed, recipient: { ...observed.recipient, generation: { ...observed.recipient.generation, pid: 101 } } },
    { ...observed, evidence: { ...observed.evidence, credentialHomeReferenceId: hex('0') } },
    { ...observed, issuedAtMs: now + 1000, expiresAtMs: now + 2000 },
    { ...observed, issuedAtMs: now - 6000, expiresAtMs: now - 1000 },
    { ...observed, nonce: hex('0') },
    { ...observed, expiresAtMs: observed.issuedAtMs + 5001 },
    { ...observed, providerSessionId: 'fabricated' },
  ]) assert.throws(() => verifyT3SecretReadEvidence(context, signed(changed)))
  const other = fixture()
  assert.throws(() => verifyT3SecretReadEvidence(context, other.signed(other.observed)))
})

test('secret read retains observation deadline and every shorter current source or parent bound', () => {
  const { observed, context, signed, now } = fixture()
  const earlier = { ...observed, issuedAtMs: now - 4000, expiresAtMs: now + 1000 }
  assert.equal(verifyT3SecretReadEvidence(context, signed(earlier)).expiresAtMs, earlier.expiresAtMs)
  context.expiresAt = new Date(now + 800)
  assert.equal(verifyT3SecretReadEvidence(context, signed(earlier)).expiresAtMs, now + 800)
  context.source = { ...context.source, admissions: context.source.admissions.map(scope => ({ ...scope,
    sourceGrant: { ...scope.sourceGrant, expiresAt: new Date(now + 500).toISOString() } })) }
  assert.equal(verifyT3SecretReadEvidence(context, signed(earlier)).expiresAtMs, now + 500)
  context.expiresAt = new Date(0)
  assert.throws(() => verifyT3SecretReadEvidence(context, signed(earlier)))
})

test('reconciliation compares all observed evidence and cannot extend the original deadline', () => {
  const { observed, context, signed, now } = fixture()
  const evidence = verifyT3SecretReadEvidence(context, signed(observed)), issuerKeyId = context.issuer.keyId
  const saved = T3ExecutionSecretReadAdmissionSchema.parse({ ...observed, issuerKeyId,
    preparationReceiptDigest: evidence.receiptDigest, nonce: hex('0'), issuedAtMs: now,
    expiresAtMs: evidence.expiresAtMs })
  assert.equal(matchesT3SecretReadEvidence(saved, evidence, issuerKeyId), true)
  for (const changed of [
    { ...saved, planId: hex('0') }, { ...saved, readId: hex('0') },
    { ...saved, recipient: { ...saved.recipient, slotId: hex('0') } },
    { ...saved, slot: { ...saved.slot, index: 8 } },
    { ...saved, slot: { ...saved.slot, name: 'ANOTHER_DESTINATION' } },
    { ...saved, tool: { ...saved.tool, account: 'another-account' } },
    { ...saved, tool: { ...saved.tool, installationDigest: sha('0') } },
    { ...saved, evidence: { ...saved.evidence, resourceGeneration: sha('0') } },
    { ...saved, evidence: { ...saved.evidence, providerConfigDigest: sha('0') } },
    { ...saved, preparationReceiptDigest: sha('0') },
    { ...saved, expiresAtMs: observed.expiresAtMs + 1 },
  ]) assert.equal(matchesT3SecretReadEvidence(changed, evidence, issuerKeyId), false)
})

test('secret signer and consumer reject unsealed authority and injected selectors', async () => {
  const { observed, signed } = fixture(), input = { preparationReceipt: signed(observed) }
  assert.equal(T3NativeExecutionSecretReadInputSchema.safeParse(input).success, true)
  for (const field of ['readId', 'binding', 'tool', 'slot', 'account', 'recipient', 'value', 'callback',
    'reservationId', 'providerSessionId', 'nativeId', 'expiresAtMs']) {
    assert.equal(T3NativeExecutionSecretReadInputSchema.safeParse({ ...input, [field]: 'injected' }).success, false)
  }
  assert.throws(() => captureT3NativeExecutionSecretReadAdmission({ readId: observed.readId,
    expiresAt: new Date(Date.now() + 5000).toISOString() } as T3NativeExecutionSecretReadAdmission),
  { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
  await assert.rejects(consumeT3NativeExecutionSecretReadAdmission({} as T3CredentialDb,
    {} as T3OperationAdmission, input), { code: 'T3_ENVIRONMENT_AUTHORITY_CHANGED' })
})
