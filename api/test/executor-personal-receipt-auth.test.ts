import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient, Prisma } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { authorizeLocalInferenceDaemon, executorLocalInferenceDaemonStillAuthorized } from
  '../src/services/local-inference-daemon-auth.js'
import { personalCompanionKeyFingerprint } from '../src/services/executor-personal-key.js'

const id = (suffix: number) => `00000000-0000-4000-8000-${String(suffix).padStart(12, '0')}`
const config = loadConfig({ argv: [], env: {} })
const key = generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).toString('base64url')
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
  const admission = { id: termination.admissionId, resourceId: termination.resourceId,
    fence: termination.fence, runId: attempt.runId, attemptId: attempt.id as string | null }
  const storedRun = { id: attempt.runId, organizationId: host.organizationId, personalInferenceSnapshot: snapshot }
  const envelope = { hostId: id(1), organizationId: id(4), connectionEpoch: '3',
    executorConnectionEpoch: '1', purpose: 'termination' }
  const prisma = {
    localInferenceHost: { findFirst: async () => host },
    executorPersonalInferenceDelegation: { findFirst: async () => delegation },
    localInferenceAttempt: { findFirst: async ({ where }: { where: { id: string; hostId: string } }) =>
      where.id === attempt.id && where.hostId === attempt.hostId ? attempt : null },
    run: { findFirst: async ({ where }: { where: { id: string; thread: { channel: { organizationId: string } } } }) =>
      where.id === storedRun.id && where.thread.channel.organizationId === storedRun.organizationId ? storedRun : null },
    inferenceResourceAdmission: { findFirst: async ({ where }: {
      where: { id: string; fence: string; resourceId: string; runId: string; attemptId?: string },
    }) => where.id === admission.id && where.fence === admission.fence && where.resourceId === admission.resourceId
      && where.runId === admission.runId && (where.attemptId === undefined || where.attemptId === admission.attemptId)
      ? { id: admission.id } : null },
    executor: { findFirst: async () => { throw new Error('Receipt cannot authorize a new parent session') } },
  } as unknown as PrismaClient
  const options = { config, receipt: { purpose: 'termination' as const, body: termination,
    encryptionKeyRing: 'fixture-only-no-provider-secret' } }
  return { prisma, envelope, options, source, termination, attempt, authority, snapshot, host, admission, storedRun }
}

test('original accepted receipts authenticate after revoke/expiry/restart and prompt sweep', async () => {
  const world = fixture()
  const authorized = await authorizeLocalInferenceDaemon(world.prisma, world.envelope, world.options)
  assert.equal(authorized?.personalAuthority?.kind, 'personal_receipt')
  assert.equal(authorized?.executorConnectionEpoch, '1')
  // Current host is never rewritten into the old connection.
  assert.equal(authorized?.host.connectionEpoch, 8)
  assert.ok(authorized)
  const tx = world.prisma as unknown as Prisma.TransactionClient
  assert.equal(await executorLocalInferenceDaemonStillAuthorized(tx, authorized), false)
  assert.equal(await executorLocalInferenceDaemonStillAuthorized(tx, authorized, 'claim'), false)
  assert.equal(await executorLocalInferenceDaemonStillAuthorized(tx, authorized, 'termination'), true)
})

test('a later physical run projects only runId from the original immutable admission', async () => {
  const world = fixture()
  world.snapshot.personalAuthority = { ...world.authority }
  world.attempt.runId = id(15)
  world.storedRun.id = id(15)
  world.admission.runId = id(15)
  world.authority.runId = id(15)
  const authorized = await authorizeLocalInferenceDaemon(world.prisma, world.envelope, world.options)
  assert.equal(authorized?.personalAuthority?.kind, 'personal_receipt')
  if (authorized?.personalAuthority?.kind !== 'personal_receipt') assert.fail('Original receipt authority missing')
  assert.equal(authorized.personalAuthority.scope.runId, id(15))
  assert.equal(authorized.personalAuthority.scope.rootRunId, id(8))
  world.authority.origin = { ...world.authority.origin, rootRunId: id(99) }
  assert.equal(await authorizeLocalInferenceDaemon(world.prisma, world.envelope, world.options), null)
})

test('receipt authority rejects another source, root, epoch, attempt and admission fence', async () => {
  const mutations: { name: string; mutate: (world: ReturnType<typeof fixture>) => void }[] = [
    { name: 'account generation', mutate: (world) => {
      world.termination.inferenceSource = { ...world.source, accountGeneration: 2 }
    } },
    { name: 'root', mutate: (world) => { world.authority.rootRunId = id(99) } },
    { name: 'parent epoch', mutate: (world) => { world.envelope.executorConnectionEpoch = '2' } },
    { name: 'host epoch', mutate: (world) => { world.envelope.connectionEpoch = '8' } },
    { name: 'attempt', mutate: (world) => { world.termination.attemptId = id(99) } },
    { name: 'admission fence', mutate: (world) => { world.termination.fence = id(99) } },
    { name: 'resource', mutate: (world) => { world.termination.resourceId = id(99) } },
    { name: 'stored admission run', mutate: (world) => { world.admission.runId = id(99) } },
    { name: 'stored run organization', mutate: (world) => { world.storedRun.organizationId = id(99) } },
    { name: 'signed purpose', mutate: (world) => { world.envelope.purpose = 'poll' } },
  ]
  for (const { name, mutate } of mutations) {
    const world = fixture()
    mutate(world)
    assert.equal(await authorizeLocalInferenceDaemon(world.prisma, world.envelope, world.options), null, name)
  }
})

test('no acceptance proof or changed immutable snapshot cannot authorize late settlement', async () => {
  const world = fixture()
  world.snapshot.bindingId = id(99)
  assert.equal(await authorizeLocalInferenceDaemon(world.prisma, world.envelope, world.options), null)
  const neverAccepted = fixture()
  Object.assign(neverAccepted.attempt, { acceptedAt: null })
  assert.equal(await authorizeLocalInferenceDaemon(neverAccepted.prisma, neverAccepted.envelope,
    neverAccepted.options), null)
})


test('a released admission still authenticates an exact original termination retry', async () => {
  const world = fixture()
  world.admission.attemptId = null
  const authorized = await authorizeLocalInferenceDaemon(world.prisma, world.envelope, world.options)
  assert.equal(authorized?.personalAuthority?.kind, 'personal_receipt')
  assert.ok(authorized)
  assert.equal(await executorLocalInferenceDaemonStillAuthorized(world.prisma as unknown as Prisma.TransactionClient,
    authorized, 'termination'), true)
  world.termination.fence = id(99)
  assert.equal(await authorizeLocalInferenceDaemon(world.prisma, world.envelope, world.options), null)
})
