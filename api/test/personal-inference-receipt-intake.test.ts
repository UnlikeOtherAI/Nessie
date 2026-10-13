import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient, Prisma } from '@prisma/client'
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
