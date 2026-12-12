import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient, Prisma } from '@prisma/client'
import Fastify from 'fastify'
import { LocalInferenceAttemptResultReceiptSchema } from '@nessie/schemas'
import type { RouteDeps } from '../src/routes/types.js'
import { registerLocalInferenceReceiptRoutes } from '../src/routes/local-inference-receipt-routes.js'
import { personalAdmissionFixture } from './fixtures/personal-inference-admission.js'
import { loadConfig } from '@nessie/config'
import { signLocalInferenceEnvelope } from '@nessie/local-inference-host'
import { authenticateLocalInferenceDaemonEnvelope } from '../src/services/local-inference-daemon-intake.js'
import { personalCompanionKeyFingerprint } from '../src/services/executor-personal-key.js'

const id = (suffix: number) => `00000000-0000-4000-8000-${String(suffix).padStart(12, '0')}`
const config = loadConfig({ argv: [], env: {} })
const keys = generateKeyPairSync('ed25519')
const key = keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url')
const privateKey = keys.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url')
const fixture = () => {
  const source = { kind: 'chatgpt', processing: 'openai_cloud', billingSource: 'personal_plan',
    profileId: id(3), accountGeneration: 1, consentRevision: 1 }
  const principal = { serverOrigin: 'https://original.example', identityIssuer: 'https://identity.example',
    organizationId: id(4), teamId: id(5), ownerUserId: id(6), ownerSubject: 'stable-owner-reference' }
  const authority = { principal, agent: { kind: 'private', id: id(7), ownerUserId: id(6), teamId: id(5) },
    origin: { kind: 'interactive', requestingUserId: id(6), rootRunId: id(8) },
    runId: id(8), rootRunId: id(8), soleReaderUserId: id(6) }
  const host = { id: id(1), executorId: id(2), connectionEpoch: 8, organizationId: id(4), custodianUserId: id(6),
    transport: 'executor', role: 'chatgpt', publicKey: key, publicKeyFingerprint: personalCompanionKeyFingerprint(key),
    personalProfileId: id(3), personalTeamId: id(5), personalDelegationId: id(9), revokedAt: new Date() }
  const delegation = { id: id(9), executorId: id(2), profileId: id(3), teamId: id(5), ...principal,
    publicKey: key, publicKeyFingerprint: host.publicKeyFingerprint,
    parentConnectionEpoch: 2n, expiresAt: new Date(0), revokedAt: new Date(), receiptOnlyAt: new Date() }
  const originalDelegation = { delegationId: id(9), executorId: id(2), parentConnectionEpoch: '1',
    publicKeyFingerprint: host.publicKeyFingerprint }
  const attempt = { id: id(10), hostId: id(1), organizationId: id(4), runId: id(8), hostEpoch: 3,
    acceptedAt: new Date(0), deadlineAt: new Date(0), state: 'expired', encryptedRequest: null,
    rootReservationRunId: id(8), rootReservationInvocationId: 'original-root-invocation',
    personalAuthority: authority, inferenceSource: source, personalDelegationSnapshot: originalDelegation,
    dispatchFence: 1, bindingId: id(11), runFence: 'original-run-fence', invocationId: 'original-invocation',
    modelDigest: 'a'.repeat(64), requestDigest: 'b'.repeat(64), resourceAdmissionId: id(12) }
  const snapshot = { version: 1, inferenceSource: source, personalAuthority: authority, provider: 'executor/chatgpt',
    modelName: 'chatgpt/profile/gpt-6.1-sol', providerModelId: 'gpt-6.1-sol', modelDigest: attempt.modelDigest,
    bindingId: id(11), bindingRevision: 2, hostId: id(1), hostEpoch: 3,
    contextWindowTokens: 1_050_000, naturalMaxOutputTokens: 128_000 }
  const termination = { attemptId: id(10), inferenceSource: source, admissionId: id(12), fence: id(13),
    resourceId: id(14), confirmed: false }
  const envelope = { hostId: id(1), organizationId: id(4), connectionEpoch: '3',
    executorConnectionEpoch: '1', purpose: 'termination' }
  const database = {
    localInferenceHost: { findFirst: async () => host },
    executorPersonalInferenceDelegation: { findFirst: async () => delegation },
    localInferenceAttempt: { findFirst: async ({ where }: { where: { id: string; hostId: string } }) =>
      where.id === attempt.id && where.hostId === attempt.hostId ? attempt : null },
    run: { findFirst: async () => ({ personalInferenceSnapshot: snapshot }) },
    inferenceResourceAdmission: { findFirst: async ({ where }: { where: { id: string; fence: string } }) =>
      where.id === termination.admissionId && where.fence === termination.fence ? { id: where.id } : null },
    executor: { findFirst: async () => { throw new Error('Receipt cannot authorize a new parent session') } },
  }
  const prisma = Object.assign(database, {
    $transaction: async (work: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
      work(database as unknown as Prisma.TransactionClient),
  }) as unknown as PrismaClient
  const options = { config, receipt: { purpose: 'termination' as const, body: termination,
    encryptionKeyRing: 'fixture-only-no-provider-secret' } }
  return { prisma, envelope, options, source, termination, attempt, authority, snapshot, host }
}


test('fresh signed historical receipt reaches original scope after host revoke and epoch renewal', async () => {
  const f = fixture()
  const envelope = signLocalInferenceEnvelope({ body: f.termination, machinePrivateKey: privateKey,
    header: { ...f.envelope, purpose: 'termination', protocolVersion: 1,
      sentAt: new Date().toISOString(), sequence: 1 } })
  const accepted = await authenticateLocalInferenceDaemonEnvelope(f.prisma, {
    config, encryptionKeyRing: f.options.receipt.encryptionKeyRing, purpose: 'termination',
    body: f.termination, envelope,
  })
  assert.equal(accepted?.authorization.personalAuthority?.kind, 'personal_receipt')
  assert.equal(accepted?.authorization.host.connectionEpoch, 8)
  assert.ok(accepted)
  assert.equal(await accepted.stillAuthorized(f.prisma as unknown as Prisma.TransactionClient), true)
  assert.equal(await authenticateLocalInferenceDaemonEnvelope(f.prisma, {
    config, encryptionKeyRing: f.options.receipt.encryptionKeyRing, purpose: 'result',
    body: f.termination, envelope,
  }), null)
  const changed = { ...envelope, signature: 'a'.repeat(86) }
  assert.equal(await authenticateLocalInferenceDaemonEnvelope(f.prisma, {
    config, encryptionKeyRing: f.options.receipt.encryptionKeyRing, purpose: 'termination',
    body: f.termination, envelope: changed,
  }), null)
})


const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('completed original receipt status survives revocation without reading bytes or settling recovery outcomes',
  async t => {
  const f = await personalAdmissionFixture(t)
  const lease = await f.invoke('claim', { requestId: randomUUID(), inferenceSource: f.source })
  assert.ok(lease)
  const accepted = await f.invoke('accept', { attemptId: f.attempt.id, dispatchFence: f.attempt.dispatchFence })
  assert.ok(accepted)
  const app = Fastify()
  t.after(() => app.close())
  const deps = new Proxy({ prisma: f.prisma, config: f.config, encryptionKeyRing: f.ring, humanAuthority: undefined }, {
    get(target, property) {
      if (!Reflect.has(target, property)) throw new Error(`Status reader reached unrelated client: ${String(property)}`)
      return Reflect.get(target, property)
    },
  }) as RouteDeps
  registerLocalInferenceReceiptRoutes(app, deps)
  const receipt = LocalInferenceAttemptResultReceiptSchema.parse({ attemptId: f.attempt.id,
    dispatchFence: f.attempt.dispatchFence, result: { inferenceSource: f.source,
      capability: { provider: 'executor/chatgpt', model: f.pin.modelName, discoveredAt: new Date().toISOString(),
        source: 'live', structuredOutputMode: 'text-only', supportsChat: true, supportsEmbeddings: false,
        supportsModelDiscovery: true, supportsStreaming: true, supportsVision: false, systemPromptMode: 'native',
        toolCallingMode: 'disabled', toolResultMode: 'native-tool-message', usageReporting: {
          cachedInputTokens: false, cachedOutputTokens: false, cacheReadTokens: false, cacheWriteTokens: false,
          inputTokens: true, outputTokens: true, providerReportedCost: false,
        } },
      finishReason: 'stop', content: 'Původní odpověď.', remoteHost: null, remoteModel: null, generationMs: 10,
      modelDigest: f.attempt.modelDigest, toolCalls: [], usage: { inputTokens: 2, outputTokens: 1 } } })
  let sequence = 0
  const signed = (body: typeof receipt, changes: { hostId?: string; executorConnectionEpoch?: string } = {}) => ({
    receipt: body, envelope: signLocalInferenceEnvelope({ body, machinePrivateKey: f.companion.privateKey,
      header: { purpose: 'result', hostId: f.host.id, organizationId: f.seed.organizationId, connectionEpoch: '1',
        executorConnectionEpoch: '1', protocolVersion: 1, sequence: ++sequence, sentAt: new Date().toISOString(),
        ...changes } }),
  })
  const completed = await app.inject({ method: 'POST', url: '/api/local-inference/daemon/receipts/result',
    payload: signed(receipt) })
  assert.equal(completed.statusCode, 200, completed.body)
  const original = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })
  assert.equal(original.state, 'completed')
  assert.ok(original.resultDigest)
  await f.prisma.localInferenceHost.update({ where: { id: f.host.id },
    data: { revokedAt: new Date(), connectionEpoch: 8 } })
  await f.prisma.executorPersonalInferenceDelegation.update({ where: { id: f.delegation.id }, data: {
    revokedAt: new Date(), receiptOnlyAt: new Date(), parentConnectionEpoch: 2n,
  } })
  await f.prisma.executor.update({ where: { id: f.executorId },
    data: { activeConnectionEpoch: 2n, status: 'revoked' } })
  // Prompt/result sweeping does not remove the content-free original proof.
  await f.prisma.localInferenceAttempt.update({ where: { id: f.attempt.id }, data: {
    encryptedRequest: null, encryptedResult: null,
  } })
  const before = await f.prisma.run.findUniqueOrThrow({ where: { id: f.attempt.runId } })
  const ledger = await f.prisma.tokenLedgerEvent.findMany({ where: { runId: f.attempt.runId } })
  const recovery = LocalInferenceAttemptResultReceiptSchema.parse({ ...receipt, result: { ...receipt.result,
    finishReason: 'error', content: null, usage: { inputTokens: null, outputTokens: null } } })
  for (let retry = 0; retry < 2; retry++) {
    const proof = await app.inject({ method: 'POST', url: '/api/local-inference/daemon/receipts/status',
      payload: signed(recovery) })
    assert.equal(proof.statusCode, 200, proof.body)
    assert.deepEqual(proof.json().data, { acknowledged: true, resultDigest: original.resultDigest })
  }
  const badSignature = signed(recovery)
  badSignature.envelope.signature = 'a'.repeat(86)
  for (const forged of [badSignature, signed({ ...recovery, attemptId: randomUUID() }),
    signed({ ...recovery, dispatchFence: recovery.dispatchFence + 1 }),
    signed(recovery, { hostId: randomUUID() }), signed(recovery, { executorConnectionEpoch: '2' }),
    signed({ ...recovery, result: { ...recovery.result,
      inferenceSource: { ...f.source, profileId: randomUUID() } } })]) {
    const proof = await app.inject({ method: 'POST', url: '/api/local-inference/daemon/receipts/status',
      payload: forged })
    assert.equal(proof.statusCode, 404)
  }
  assert.equal((await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })).resultDigest,
    original.resultDigest)
  assert.deepEqual((await f.prisma.run.findUniqueOrThrow({ where: { id: f.attempt.runId } })).goalBudgetState,
    before.goalBudgetState)
  assert.deepEqual(await f.prisma.tokenLedgerEvent.findMany({ where: { runId: f.attempt.runId } }), ledger)
  assert.equal(await f.prisma.localInferenceAttempt.count({ where: { runId: f.attempt.runId } }), 1)
  assert.deepEqual(await f.invoke('claim', { requestId: randomUUID(), inferenceSource: f.source }),
    { code: 'LIVE_AUTH_REFUSED' })
})
