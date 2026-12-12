import assert from 'node:assert/strict'
import test from 'node:test'
import { T3NativeExecutionIntakeSchema } from '../src/t3-session/broker/native-execution-codec.js'
import { signT3NativeExecutionAdmission } from '../src/t3-session/broker/native-execution-signing.js'
import type { T3NativeExecutionAdmission } from '../src/t3-session/authorization/native-execution-admission.js'
import { exchangeT3NativeExecution, type T3NativeExecutionDeps } from '../src/t3-session/broker/native-execution.js'
import { t3BrokerFixture } from './t3-broker.fixture.js'
import { signT3NativeExecutionInspection } from '../src/t3-session/broker/inspection-signing.js'
import type { T3NativeExecutionInspection } from '../src/t3-session/authorization/native-execution-inspection.js'
import { parseT3LaneExchange } from '../src/t3-session/broker/lane-codec.js'
import { T3_EXECUTION_FRAME_PREPARATION_DOMAIN, T3_EXECUTION_SECRET_READ_PREPARATION_DOMAIN,
  T3_EXECUTION_PRECLAIM_PREPARATION_DOMAIN, T3NativeExecutionPreclaimInputSchema,
  T3NativeExecutionSecretReadInputSchema,
  T3_SOURCE_COMMIT } from '@nessie/schemas/t3-session'
import { signT3NativeExecutionFrameAdmission } from '../src/t3-session/broker/native-frame-signing.js'
import { signT3NativeExecutionSecretReadAdmission } from '../src/t3-session/broker/native-secret-read-signing.js'
import { T3NativeExecutionSecretReadInputSchema as ConsumerSecretReadInputSchema }
  from '../src/t3-session/authorization/native-execution-secret-reads.js'

const envelope = { executorId: '11111111-1111-4111-8111-111111111111', connectionEpoch: '1',
  observedAt: '2026-11-08T10:00:00.000Z', signature: 'a'.repeat(86) }
const selection = { ...envelope, environmentId: 'original/environment', correlationId: 'original/correlation',
  relayHmac: `hmac-sha256:${'a'.repeat(64)}`, operation: 'execution.phase',
  input: { phase: 'reserve', graphId: 'b'.repeat(64) } }
const frameInput = { reservationId: 'b'.repeat(64), frameReceipt: {
  domain: T3_EXECUTION_FRAME_PREPARATION_DOMAIN, payload: '{}', keyId: 'c'.repeat(64), signature: 'a'.repeat(86),
} }
const secretReadInput = { preparationReceipt: { domain: T3_EXECUTION_SECRET_READ_PREPARATION_DOMAIN,
  payload: '{}', keyId: 'c'.repeat(64), signature: 'a'.repeat(86) } }
const preclaimInput = { preparationReceipt: { ...secretReadInput.preparationReceipt,
  domain: T3_EXECUTION_PRECLAIM_PREPARATION_DOMAIN } }

test('preclaim intake has no caller-selected SQL, original row or lifetime authority', () => {
  const input = { ...selection, operation: 'execution.preclaim', input: preclaimInput }
  assert.equal(T3NativeExecutionPreclaimInputSchema.safeParse(preclaimInput).success, true)
  assert.equal(T3NativeExecutionIntakeSchema.safeParse(input).success, true)
  for (const field of ['binding', 'sql', 'effectId', 'rowDigest', 'attemptCount', 'claimId', 'expiresAtMs']) {
    assert.equal(T3NativeExecutionIntakeSchema.safeParse({ ...input, [field]: 'injected' }).success, false)
    assert.equal(T3NativeExecutionIntakeSchema.safeParse({ ...input,
      input: { ...preclaimInput, [field]: 'injected' } }).success, false)
  }
})

test('secret read intake accepts only the preparation envelope, never a tool or recipient assertion', () => {
  assert.equal(ConsumerSecretReadInputSchema, T3NativeExecutionSecretReadInputSchema)
  const input = { ...selection, operation: 'execution.secretRead', input: secretReadInput }
  // Wire parsing only. This empty unverified receipt cannot authorize a read.
  assert.equal(T3NativeExecutionIntakeSchema.safeParse(input).success, true)
  for (const field of ['binding', 'recipient', 'slot', 'reference', 'tool', 'readId', 'planId', 'account',
    'publicKey', 'value', 'bytes', 'nonce', 'expiresAtMs', 'environment', 'actor']) {
    assert.equal(T3NativeExecutionIntakeSchema.safeParse({ ...input, [field]: 'invented' }).success, false, field)
    assert.equal(T3NativeExecutionIntakeSchema.safeParse({ ...input,
      input: { ...secretReadInput, [field]: 'invented' } }).success, false, field)
  }
})

test('secret read signer rejects DTOs before accessing production signing material', () => {
  let keyRead = false
  const signer = { kid: 'fixture', get privateKeyPem() { keyRead = true; throw new Error('Key reached') } }
  const forged = { readId: 'a'.repeat(64), expiresAt: new Date(Date.now() + 5000).toISOString(), payload: '{}' }
  assert.throws(() => signT3NativeExecutionSecretReadAdmission(signer,
    forged as unknown as Parameters<typeof signT3NativeExecutionSecretReadAdmission>[1]))
  assert.equal(keyRead, false)
})

test('native intake selects protected state and rejects caller-authored authority', () => {
  assert.equal(T3NativeExecutionIntakeSchema.safeParse(selection).success, true)
  for (const field of ['actor', 'initiation', 'request', 'runtimeGeneration', 'launchDigest',
    'sourceRootKey', 'credentialBindingId', 'publicKey', 'nativeId', 'providerSessionId']) {
    assert.equal(T3NativeExecutionIntakeSchema.safeParse({ ...selection, [field]: 'invented' }).success, false, field)
    assert.equal(T3NativeExecutionIntakeSchema.safeParse({ ...selection,
      input: { ...selection.input, [field]: 'invented' } }).success, false, field)
  }
  assert.equal(T3NativeExecutionIntakeSchema.safeParse({ ...selection,
    input: { phase: 'launch', reservationId: 'b'.repeat(64) } }).success, false)
  assert.equal(T3NativeExecutionIntakeSchema.safeParse({ ...envelope,
    operation: 'execution.issuer.pending', executorIds: [envelope.executorId] }).success, false)
})

test('application signer cannot sign a DTO cast to an opaque native admission', () => {
  // There is deliberately no positive seal fixture or caller-supplied validator.
  // Capture must reject before touching the (intentionally invalid) signing key.
  let keyRead = false
  const issuer = { kid: 'fixture', get privateKeyPem() {
    keyRead = true; throw new Error('Signing key must not be read.')
  } }
  assert.throws(() => signT3NativeExecutionAdmission(issuer,
    { phase: 'reserve', reservationId: 'b'.repeat(64) } as unknown as T3NativeExecutionAdmission))
  assert.equal(keyRead, false)
})

test('frame intake carries only reservation and protected observation, never serializer claims', () => {
  const input = { ...selection, operation: 'execution.frame', input: frameInput }
  // This is envelope acceptance only; the empty signed payload cannot establish
  // a protected frame observation or acquire the consumer's opaque brand.
  assert.equal(T3NativeExecutionIntakeSchema.safeParse(input).success, true)
  for (const field of ['binding', 'providerSessionId', 'method', 'frameSha256', 'driver', 'bytes',
    'actorReference', 'initiationReference', 'launchDigest', 'nonce', 'expiresAtMs']) {
    assert.equal(T3NativeExecutionIntakeSchema.safeParse({ ...input,
      input: { ...frameInput, [field]: 'invented' } }).success, false, field)
    assert.equal(T3NativeExecutionIntakeSchema.safeParse({ ...input, [field]: 'invented' }).success, false, field)
  }
  assert.equal(T3NativeExecutionIntakeSchema.safeParse({ ...input,
    input: { reservationId: frameInput.reservationId } }).success, false)
})

test('frame signer refuses unsealed captured payloads before reading the production key', () => {
  let read = false
  const issuer = { kid: 'fixture', get privateKeyPem() { read = true; throw new Error('Private key reached') } }
  assert.throws(() => signT3NativeExecutionFrameAdmission(issuer,
    { ...frameInput, payload: '{}' } as unknown as Parameters<typeof signT3NativeExecutionFrameAdmission>[1]))
  assert.equal(read, false)
})

const databaseTest = process.env.DATABASE_URL ? test : test.skip
test('nonexecuting inspection signer also rejects caller-created payloads before accessing its key', () => {
  let read = false
  const issuer = { kid: 'fixture', get privateKeyPem() { read = true; throw new Error('Private key reached') } }
  assert.throws(() => signT3NativeExecutionInspection(issuer,
    { inspectionId: 'b'.repeat(64), expiresAt: Date.now() + 5000 } as unknown as T3NativeExecutionInspection))
  assert.equal(read, false)
})

test('inspection availability cannot name an unannounced runtime or smuggle a non-graph receipt', () => {
  const input = { ...envelope, operation: 't3.operations.exchange', frames: [], active: [], runtimes: [] }
  assert.throws(() => parseT3LaneExchange({ ...input,
    inspectionRuntimes: [{ environmentId: 'invented', runtimeGeneration: 'retained-is-not-executing' }] }))
  assert.throws(() => parseT3LaneExchange({ ...input, inspectionReceipts: [{ inspectionId: 'b'.repeat(64),
    receipt: { domain: 'nessie.t3.execution.reservation.v1', payload: '{}', keyId: 'a'.repeat(64),
      signature: 'a'.repeat(86) } }] }))
})

test('explicit cold inspection descriptor neither needs nor creates retained readiness', () => {
  const descriptor = { role: 'source-inspection', environmentId: 'cold:source', runtimeGeneration: 'cold:writer',
    sourceRevision: T3_SOURCE_COMMIT, physicalRootKey: 'root:original', captureGeneration: 'capture:original' }
  const input = { ...envelope, operation: 't3.operations.exchange', frames: [], active: [], runtimes: [],
    inspectionRuntimes: [descriptor] }
  const parsed = parseT3LaneExchange(input)
  assert.deepEqual(parsed.runtimes, [])
  assert.deepEqual(parsed.inspectionRuntimes, [descriptor])
  for (const change of [{ role: 'ready' }, { state: 'ready' }, { physicalRootKey: undefined },
    { sourceRevision: '0'.repeat(40) }]) {
    assert.throws(() => parseT3LaneExchange({ ...input, inspectionRuntimes: [{ ...descriptor, ...change }] }))
  }
  assert.throws(() => parseT3LaneExchange({ ...input, inspectionRuntimes: [descriptor, descriptor] }))
})

databaseTest('native machine intake verifies the enrolled daemon key and purpose before authority reads', async t => {
  const f = await t3BrokerFixture(t)
  // Missing authority and signing services are intentional: denied machine
  // requests must never reach human refresh, phase issuance or private key use.
  const deps = { prisma: f.prisma, publicOrigin: 'https://nessie.test' } as T3NativeExecutionDeps
  const signer = { kid: 'fixture', privateKeyPem: 'not-a-key' }
  const poll = { operation: 'execution.issuer.pending' }
  const forged = { ...f.signed('t3_native_execution', poll), signature: 'a'.repeat(86) }
  await assert.rejects(exchangeT3NativeExecution(deps, signer, forged), { code: 'EXECUTOR_DAEMON_PROOF_INVALID' })
  for (const domain of ['retained_import', 't3_effect_authority', 't3_operations']) {
    await assert.rejects(exchangeT3NativeExecution(deps, signer, f.signed(domain, poll)),
      { code: 'EXECUTOR_DAEMON_PROOF_INVALID' })
  }
  const stale = f.signed('t3_native_execution', { ...poll, connectionEpoch: '2' })
  await assert.rejects(exchangeT3NativeExecution(deps, signer, stale), { code: 'EXECUTOR_CONNECTION_FENCED' })
  const missingRelay = f.signed('t3_native_execution', { operation: 'execution.phase',
    environmentId: f.environmentId, correlationId: 'no-relay', relayHmac: `hmac-sha256:${'a'.repeat(64)}`,
    input: { phase: 'reserve', graphId: 'b'.repeat(64) } })
  await assert.rejects(exchangeT3NativeExecution(deps, signer, missingRelay),
    { code: 'T3_EXECUTION_RELAY_UNAVAILABLE' })
  const frame = { operation: 'execution.frame', environmentId: f.environmentId,
    correlationId: 'no-relay', relayHmac: `hmac-sha256:${'a'.repeat(64)}`, input: frameInput }
  await assert.rejects(exchangeT3NativeExecution(deps, signer, f.signed('t3_effect_authority', frame)),
    { code: 'EXECUTOR_DAEMON_PROOF_INVALID' })
  await assert.rejects(exchangeT3NativeExecution(deps, signer, f.signed('t3_native_execution', frame)),
    { code: 'T3_EXECUTION_RELAY_UNAVAILABLE' })
  const secretRead = { ...frame, operation: 'execution.secretRead', input: secretReadInput }
  await assert.rejects(exchangeT3NativeExecution(deps, signer, f.signed('t3_effect_authority', secretRead)),
    { code: 'EXECUTOR_DAEMON_PROOF_INVALID' })
  await assert.rejects(exchangeT3NativeExecution(deps, signer, f.signed('t3_native_execution', secretRead)),
    { code: 'T3_EXECUTION_RELAY_UNAVAILABLE' })
  const preclaim = { ...frame, operation: 'execution.preclaim', input: preclaimInput }
  await assert.rejects(exchangeT3NativeExecution(deps, signer, f.signed('t3_effect_authority', preclaim)),
    { code: 'EXECUTOR_DAEMON_PROOF_INVALID' })
  await assert.rejects(exchangeT3NativeExecution(deps, signer, f.signed('t3_native_execution', preclaim)),
    { code: 'T3_EXECUTION_RELAY_UNAVAILABLE' })
})
