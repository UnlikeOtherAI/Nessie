import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { LocalInferenceAttemptRequestSchema, PersonalInferenceRunSnapshotSchema } from '@nessie/schemas'
import { initialGoalBudget, settlePersonalInferenceAttemptUsage } from '@nessie/team-admin'
import { personalInferenceRequestAuthority, reservePersonalInferenceAttempt } from './personal-inference-attempt.js'

const fixture = () => {
  const rootRunId = randomUUID(), currentRunId = randomUUID()
  const principal = { serverOrigin: 'https://private.example', identityIssuer: 'https://identity.example',
    organizationId: randomUUID(), teamId: randomUUID(), ownerUserId: randomUUID(), ownerSubject: 'subject' }
  const authority = { principal, runId: rootRunId, rootRunId, soleReaderUserId: principal.ownerUserId,
    agent: { kind: 'private', id: randomUUID(), teamId: principal.teamId, ownerUserId: principal.ownerUserId },
    origin: { kind: 'interactive', requestingUserId: principal.ownerUserId, rootRunId } }
  const pin = PersonalInferenceRunSnapshotSchema.parse({ version: 1, personalAuthority: authority,
    inferenceSource: { kind: 'chatgpt', processing: 'openai_cloud', billingSource: 'personal_plan',
      profileId: randomUUID(), accountGeneration: 4, consentRevision: 2 }, provider: 'executor/chatgpt',
    modelName: 'chatgpt:gpt-6.1-sol', providerModelId: 'gpt-6.1-sol', modelDigest: 'a'.repeat(64),
    bindingId: randomUUID(), bindingRevision: 3, hostId: randomUUID(), hostEpoch: 5,
    contextWindowTokens: 1_050_000, naturalMaxOutputTokens: 128_000 })
  const request = LocalInferenceAttemptRequestSchema.parse(JSON.parse(JSON.stringify({
    ...personalInferenceRequestAuthority(pin, currentRunId), attemptId: randomUUID(),
    bindingId: pin.bindingId, bindingRevision: pin.bindingRevision, hostId: pin.hostId, hostEpoch: pin.hostEpoch,
    deadlineAt: new Date(Date.now() + 60_000).toISOString(), invocationId: randomUUID(),
    messages: [{ role: 'user', content: 'Continue the same private work.' }], modelDigest: pin.modelDigest,
    modelName: pin.modelName, numCtx: pin.contextWindowTokens, protocolVersion: 1, runId: currentRunId,
    runFence: 'claim:2', reasoningEffort: 'max', tools: [],
  })))
  const root = { id: rootRunId, goalOwnerKind: null, goalOwnerId: null, status: 'running',
    cancelRequestedAt: null, pauseRequestedAt: null, goalBudgetState: initialGoalBudget() }
  const delegation = { ...principal, id: randomUUID(), profileId: pin.inferenceSource.profileId,
    parentConnectionEpoch: 7n, publicKey: 'retained-key', publicKeyFingerprint: `sha256:${'b'.repeat(64)}`,
    revokedAt: null, receiptOnlyAt: null, expiresAt: new Date(Date.now() + 60_000) }
  const tx = { $executeRaw: async () => 0,
    localInferenceHost: { findFirst: async () => ({ executorId: randomUUID(), personalDelegation: delegation,
      publicKey: delegation.publicKey, publicKeyFingerprint: delegation.publicKeyFingerprint }) },
    executor: { findFirst: async () => ({ id: 'parent' }) },
    run: { findUniqueOrThrow: async (input: { where: { id: string } }) => {
      assert.equal(input.where.id, rootRunId); return root
    }, update: async (input: { data: { goalBudgetState: typeof root.goalBudgetState } }) => {
      root.goalBudgetState = input.data.goalBudgetState; return root
    } },
  } as unknown as Prisma.TransactionClient
  return { pin, request, root, delegation, tx }
}

test('serialized continuation projects only the current run while retaining source/root/principal/max', () => {
  const { pin, request } = fixture()
  assert.notEqual(request.runId, pin.personalAuthority.runId)
  assert.equal(request.personalAuthority?.runId, request.runId)
  assert.equal(request.personalAuthority?.rootRunId, pin.personalAuthority.rootRunId)
  assert.deepEqual(request.personalAuthority?.principal, pin.personalAuthority.principal)
  assert.deepEqual(request.inferenceSource, pin.inferenceSource)
  assert.equal(request.reasoningEffort, 'max')
  assert.equal(request.maxOutputTokens, undefined)
})

test('original deterministic reservation stays unbounded and rejects a second publication', async () => {
  const { pin, request, tx, root } = fixture()
  const publication = await reservePersonalInferenceAttempt(tx, request, pin)
  assert.equal(publication.rootReservationRunId, pin.personalAuthority.rootRunId)
  assert.equal(publication.personalDelegationSnapshot.parentConnectionEpoch, '7')
  assert.equal(root.goalBudgetState.reservations.length, 1)
  assert.equal(root.goalBudgetState.reservations[0]?.unboundedTokens, true)
  await assert.rejects(reservePersonalInferenceAttempt(tx, request, pin), /cannot be spent twice/)
  assert.equal(root.goalBudgetState.reservations.length, 1)
})

test('unknown usage reconciles only the original reservation after parent cancellation, never downgrades', async () => {
  const { pin, request, tx, root } = fixture()
  const publication = await reservePersonalInferenceAttempt(tx, request, pin)
  const attempt = { ...publication, runId: request.runId, invocationId: request.invocationId,
    acceptedAt: new Date(), modelDigest: pin.modelDigest }
  const result = { inferenceSource: pin.inferenceSource, modelDigest: pin.modelDigest,
    usage: { inputTokens: null, outputTokens: null } }
  const settle = (receipt: unknown) => settlePersonalInferenceAttemptUsage(tx,
    attempt as Parameters<typeof settlePersonalInferenceAttemptUsage>[1],
    receipt as Parameters<typeof settlePersonalInferenceAttemptUsage>[2])
  await settle(result)
  assert.equal(root.goalBudgetState.reservations[0]?.state, 'unknown')
  root.status = 'cancelled'
  await settle({ ...result, usage: { inputTokens: 19, outputTokens: 23 }, generationMs: 50 })
  assert.equal(root.goalBudgetState.reservations[0]?.state, 'confirmed')
  assert.equal(root.goalBudgetState.reservations[0]?.tokens, 42)
  await settle(result)
  assert.equal(root.goalBudgetState.reservations[0]?.state, 'confirmed')
  await assert.rejects(settle({ ...result, inferenceSource: {
    ...pin.inferenceSource, accountGeneration: 5 } }), /original reservation/)
  assert.equal(root.goalBudgetState.reservations.length, 1)
})


test('verified provider nonacceptance releases original liability without inventing usage', async () => {
  const { pin, request, tx, root } = fixture()
  const publication = await reservePersonalInferenceAttempt(tx, request, pin)
  const attempt = { ...publication, runId: request.runId, invocationId: request.invocationId,
    acceptedAt: new Date(), modelDigest: pin.modelDigest }
  const result = { inferenceSource: pin.inferenceSource, modelDigest: pin.modelDigest,
    personalNonacceptance: { kind: 'rejected', httpStatus: 429, structuredError: true },
    finishReason: 'error', content: null, toolCalls: [],
    usage: { inputTokens: null, outputTokens: null } }
  await settlePersonalInferenceAttemptUsage(tx,
    attempt as Parameters<typeof settlePersonalInferenceAttemptUsage>[1],
    result as Parameters<typeof settlePersonalInferenceAttemptUsage>[2])
  assert.equal(root.goalBudgetState.reservations[0]?.state, 'unused')
  assert.equal(root.goalBudgetState.reservations[0]?.tokens, 0)
  assert.equal(root.goalBudgetState.reservations[0]?.calls, 0)
})
