import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { originalContentSuiteFixture } from '../../../api/test/original-content-suite-fixture.js'
import { claimRunForExecution } from '../../../worker/src/run/execute/lifecycle.js'
import {
  claimLocalInferenceAttemptAdmission, releaseLocalInferenceResource,
  reserveLocalInferenceResource, settleLocalInferenceAttemptAdmission,
} from '../src/local-inference-resource-admission.js'

const originalFixture = originalContentSuiteFixture()
const databaseTest = process.env.DATABASE_URL ? test : test.skip

/** Product parents belong to the actual issuer and native attempt fence, never guessed UUID authorities. */
const resourceFixture = async () => {
  const original = originalFixture()
  const prisma = original.prisma
  const { org: organizationId, team: teamId, proj: projectId, sub: custodianUserId } = original.session.claims
  const resource = await prisma.localInferenceResource.create({ data: {
    organizationId, teamId, custodianUserId, publicKey: 'fixture', publicKeyFingerprint: randomUUID(),
  } })
  return { prisma, resource, original, organizationId, teamId, projectId, custodianUserId }
}

const originalAttempt = async (f: Awaited<ReturnType<typeof resourceFixture>>) => {
  const channel = await f.prisma.channel.create({ data: {
    organizationId: f.organizationId, teamId: f.teamId, projectId: f.projectId,
    label: 'Inference resource fixture', slug: randomUUID(),
  } })
  const thread = await f.prisma.thread.create({ data: { channelId: channel.id, startedByUserId: f.custodianUserId } })
  const agent = await f.prisma.agent.create({ data: {
    organizationId: f.organizationId, teamId: f.teamId, projectId: f.projectId,
    ownerUserId: f.custodianUserId, name: 'Inference resource fixture',
  } })
  const run = await f.prisma.run.create({ data: { agentId: agent.id, threadId: thread.id } })
  const claim = await claimRunForExecution(f.prisma, run.id)
  assert.ok(claim.claimed)
  const host = await f.prisma.localInferenceHost.create({ data: {
    organizationId: f.organizationId, custodianUserId: f.custodianUserId, inferenceResourceId: f.resource.id,
    transport: 'desktop', displayLabel: 'Inference resource fixture', publicKey: 'fixture', publicKeyFingerprint: randomUUID(),
  } })
  const binding = await f.prisma.agentLocalInferenceBinding.create({ data: {
    organizationId: f.organizationId, agentId: agent.id, hostId: host.id, modelName: 'fixture-model',
    manifestDigest: 'a'.repeat(64), capabilitySnapshot: {}, numCtx: 1024, agentEditRevision: new Date(), policyVersion: 1,
  } })
  const attempt = await f.prisma.localInferenceAttempt.create({ data: {
    invocationId: randomUUID(), organizationId: f.organizationId, runId: run.id, hostId: host.id, bindingId: binding.id,
    runFence: claim.token, hostEpoch: 1, modelDigest: 'b'.repeat(64), requestDigest: 'c'.repeat(64),
    deadlineAt: new Date(Date.now() + 60_000),
  } })
  return attempt
}

databaseTest('two replicas share one slot; stale time and cancellation cannot release uncertain inference', async () =>
  originalFixture().run(async () => {
    const f = await resourceFixture()
    // Concurrent callback transactions use independent native connections in the bounded serving pool.
    const first = f.prisma
    const second = f.prisma
    const resource = f.resource
    const attempt = await originalAttempt(f)
    const contenders = await Promise.all([first, second].map((client) => client.$transaction((tx) =>
      reserveLocalInferenceResource(tx, {
        resourceId: resource.id, reservationKey: randomUUID(), runId: attempt.runId,
      }))))
    const admitted = contenders.find((result) => result.kind === 'admitted')
    assert.ok(admitted && admitted.kind === 'admitted')
    assert.equal(contenders.filter((result) => result.kind === 'admitted').length, 1)
    const attemptId = attempt.id
    await first.run.update({
      where: { id: attempt.runId }, data: { inferenceResourceAdmissionId: admitted.admission.admissionId },
    })
    assert.equal((await first.$transaction((tx) => claimLocalInferenceAttemptAdmission(tx, {
      attemptId, runId: attempt.runId, resourceId: resource.id,
    }))).kind, 'admitted')
    await first.inferenceResourceAdmission.update({
      where: { id: admitted.admission.admissionId }, data: { updatedAt: new Date('2000-01-01') },
    })
    assert.equal(await second.$transaction((tx) => releaseLocalInferenceResource(tx, admitted.admission)), false)
    assert.deepEqual(await second.$transaction((tx) => reserveLocalInferenceResource(tx, {
      resourceId: resource.id, reservationKey: randomUUID(),
    })), { kind: 'waiting', reason: 'capacity' })
    assert.equal(await first.$transaction((tx) => settleLocalInferenceAttemptAdmission(tx, {
      ...admitted.admission, attemptId, confirmed: false,
    })), true)
    assert.deepEqual(await second.$transaction((tx) => reserveLocalInferenceResource(tx, {
      resourceId: resource.id, reservationKey: randomUUID(),
    })), { kind: 'waiting', reason: 'termination_uncertain' })
    assert.equal(await second.$transaction((tx) => settleLocalInferenceAttemptAdmission(tx, {
      ...admitted.admission, attemptId, confirmed: true, fence: randomUUID(),
    })), false)
    await first.run.update({ where: { id: attempt.runId }, data: { inferenceResourceAdmissionId: null } })
    assert.equal(await second.$transaction((tx) => settleLocalInferenceAttemptAdmission(tx, {
      ...admitted.admission, attemptId, confirmed: true,
    })), true)
    assert.equal((await second.$transaction((tx) => reserveLocalInferenceResource(tx, {
      resourceId: resource.id, reservationKey: randomUUID(),
    }))).kind, 'admitted')
    await first.run.update({ where: { id: attempt.runId }, data: { status: 'cancelled' } })
  }))

databaseTest('resource pause is checked before replaying an already reserved item', async () =>
  originalFixture().run(async () => {
    const { prisma, resource } = await resourceFixture()
    const input = { resourceId: resource.id, reservationKey: randomUUID() }
    assert.equal((await prisma.$transaction((tx) => reserveLocalInferenceResource(tx, input))).kind, 'admitted')
    await prisma.localInferenceResource.update({ where: { id: resource.id }, data: { pausedAt: new Date() } })
    assert.deepEqual(await prisma.$transaction((tx) => reserveLocalInferenceResource(tx, input)), {
      kind: 'waiting', reason: 'resource_paused',
    })}))
