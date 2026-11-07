import type { HumanAuthorityAdmission } from '@nessie/runtime'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { MODEL_HOSTING_REGIONS_SETTING_KEY } from '@nessie/schemas'
import { holdTransaction, waitUntilBlockedBy } from '../../packages/db/test/run-liveness-fixture.js'
import { reconcilePersonalInferenceAttemptInterruption }
  from '../../worker/src/run/execute/personal-inference-attempt.js'
import { personalAdmissionFixture } from './fixtures/personal-inference-admission.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const data = (answer: unknown) => {
  assert.ok(answer && typeof answer === 'object' && 'data' in answer, JSON.stringify(answer))
  return (answer as { data: { attempt: unknown; state?: string } }).data
}

for (const builtin of [undefined, 'personal_assistant', 'agent-designer'] as const) {
  dbTest(`signed ${builtin ?? 'private custom'} queued source validates before lease and acceptance`, async t => {
    const f = await personalAdmissionFixture(t, builtin)
    const claimed = data(await f.invoke('claim', { requestId: randomUUID(), inferenceSource: f.source }))
    assert.ok(claimed.attempt)
    const leased = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })
    assert.equal(leased.state, 'leased')
    assert.equal(data(await f.invoke('accept', {
      attemptId: f.attempt.id, dispatchFence: f.attempt.dispatchFence,
    })).state, 'active')
    assert.ok((await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })).acceptedAt)
  })
}

dbTest('an unrelated local-model settings save leaves a queued private choice claimable', async t => {
  const f = await personalAdmissionFixture(t)
  // Every write of the setting advances the version; only the live setting decides at use.
  await f.prisma.localInferencePolicyVersion.update({
    where: { organizationId: f.seed.organizationId }, data: { version: { increment: 1 } },
  })
  assert.ok(data(await f.invoke('claim', { requestId: randomUUID(), inferenceSource: f.source })).attempt)
})

for (const revoked of ['setting', 'generation', 'binding', 'region', 'shared_origin',
  'missing_proof', 'changed_source', 'claim_fence', 'unknown_private_author'] as const) {
  dbTest(`${revoked} refuses queued private bytes before decryption, lease or provider spend`, async t => {
    const f = await personalAdmissionFixture(t)
    // Invalid ciphertext must never be opened after the independent source refusal.
    await f.prisma.localInferenceAttempt.update({ where: { id: f.attempt.id },
      data: { encryptedRequest: new Uint8Array([1, 2, 3]) } })
    if (revoked === 'setting') await f.prisma.scopedSetting.updateMany({
      where: { organizationId: f.seed.organizationId }, data: { value: false },
    })
    if (revoked === 'generation') await f.prisma.localInferenceResource.update({ where: { id: f.resource.id },
      data: { inferenceSource: { ...f.source, accountGeneration: 2 } } })
    if (revoked === 'binding') await f.prisma.agent.update({ where: { id: f.seed.agentId },
      data: { provider: 'openai', model: 'paid-model', localInferenceBindingId: null } })
    if (revoked === 'region') await f.prisma.scopedSetting.create({ data: { organizationId: f.seed.organizationId,
      scope: 'team', teamId: f.teamId, key: MODEL_HOSTING_REGIONS_SETTING_KEY, value: ['eu'],
      updatedByUserId: f.owner.id } })
    if (revoked === 'shared_origin') {
      const other = await f.prisma.user.create({ data: { email: `${randomUUID()}@other-source-fixture.test`,
        displayName: 'Other local source fixture' } })
      f.extraUserIds.push(other.id)
      await f.prisma.organizationMember.create({ data: { organizationId: f.seed.organizationId, userId: other.id } })
      await f.prisma.teamMember.create({ data: { teamId: f.teamId, userId: other.id } })
      const shared = await f.prisma.channel.create({ data: { organizationId: f.seed.organizationId,
        projectId: f.thread.channel.projectId, teamId: f.teamId, label: 'Shared attempted origin',
        slug: `shared-attempt-${randomUUID()}`, type: 'standard', visibility: 'public' } })
      f.extraChannelIds.push(shared.id)
      await f.prisma.channelMember.createMany({ data: [f.owner.id, other.id].map(userId => ({
        channelId: shared.id, userId })) })
      const thread = await f.prisma.thread.create({ data: { channelId: shared.id } })
      f.extraThreadIds.push(thread.id)
      const origin = await f.prisma.message.create({ data: { threadId: thread.id, userId: f.owner.id,
        role: 'user', content: 'Shared attempted source fixture.' } })
      await f.prisma.run.update({ where: { id: f.pin.personalAuthority.runId },
        data: { threadId: thread.id, triggerMessageId: origin.id } })
    }
    if (revoked === 'missing_proof') await f.prisma.localInferenceAttempt.update({ where: { id: f.attempt.id },
      data: { personalInputAuthority: Prisma.DbNull } })
    if (revoked === 'changed_source') await f.prisma.message.update({ where: { id: f.origin.id },
      data: { content: 'Changed private source after admission' } })
    if (revoked === 'unknown_private_author') await f.prisma.messageDisclosureSource.create({ data: {
      messageId: f.origin.id, organizationId: f.seed.organizationId, sourceChannelId: f.thread.channelId,
      sourceAuthorUserId: null,
    } })
    if (revoked === 'claim_fence') await f.prisma.run.update({ where: { id: f.attempt.runId },
      data: { executorToken: randomUUID() } })
    assert.equal(data(await f.invoke('claim', { requestId: randomUUID(), inferenceSource: f.source })).attempt, null)
    const retained = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })
    assert.equal(retained.state, 'queued')
    assert.equal(retained.acceptedAt, null)
    assert.equal(retained.resourceAdmissionId, null)
  })
}

dbTest('team revocation removes signed live authority before private claim', async t => {
  const f = await personalAdmissionFixture(t)
  await f.prisma.teamMember.deleteMany({ where: { teamId: f.teamId, userId: f.owner.id } })
  assert.deepEqual(await f.invoke('claim', { requestId: randomUUID(), inferenceSource: f.source }),
    { code: 'LIVE_AUTH_REFUSED' })
  const queued = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })
  assert.equal(queued.state, 'queued')
})

dbTest('consent publication holding the resource lock fences durable acceptance after the wait', async t => {
  const f = await personalAdmissionFixture(t)
  assert.ok(data(await f.invoke('claim', { requestId: randomUUID(), inferenceSource: f.source })).attempt)
  const holder = await holdTransaction(f.prisma, async tx => {
    await tx.localInferenceResource.update({ where: { id: f.resource.id },
      data: { inferenceSource: { ...f.source, consentRevision: 2 } } })
  })
  const accepting = f.invoke('accept', { attemptId: f.attempt.id, dispatchFence: f.attempt.dispatchFence })
  await waitUntilBlockedBy(f.prisma, holder.pid)
  await holder.release()
  assert.equal(data(await accepting).state, 'fenced')
  const fenced = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })
  assert.equal(fenced.acceptedAt, null)
  await f.prisma.$transaction(tx => reconcilePersonalInferenceAttemptInterruption(tx, f.attempt.id))
  const run = await f.prisma.run.findUniqueOrThrow({ where: { id: f.attempt.runId } })
  const budget = run.goalBudgetState as { reservations: { state: string }[] }
  assert.equal(budget.reservations[0]?.state, 'unused')
})

dbTest('accepted source loses future admission without converting original liability to estimated usage', async t => {
  const f = await personalAdmissionFixture(t)
  assert.ok(data(await f.invoke('claim', { requestId: randomUUID(), inferenceSource: f.source })).attempt)
  assert.equal(data(await f.invoke('accept', { attemptId: f.attempt.id,
    dispatchFence: f.attempt.dispatchFence })).state, 'active')
  assert.equal(data(await f.invoke('accept', { attemptId: f.attempt.id,
    dispatchFence: f.attempt.dispatchFence })).state, 'active')
  await f.prisma.localInferenceResource.update({ where: { id: f.resource.id },
    data: { inferenceSource: { ...f.source, consentRevision: 2 } } })
  assert.equal(data(await f.invoke('accept', { attemptId: f.attempt.id,
    dispatchFence: f.attempt.dispatchFence })).state, 'fenced')
  await f.prisma.$transaction(tx => reconcilePersonalInferenceAttemptInterruption(tx, f.attempt.id))
  const run = await f.prisma.run.findUniqueOrThrow({ where: { id: f.attempt.runId } })
  const budget = run.goalBudgetState as { reservations: { state: string }[] }
  assert.equal(budget.reservations[0]?.state, 'unknown')
})


dbTest('durable acceptance holding the original resource wins before later consent publication', async t => {
  const f = await personalAdmissionFixture(t)
  assert.ok(data(await f.invoke('claim', { requestId: randomUUID(), inferenceSource: f.source })).attempt)
  const holder = await holdTransaction(f.prisma, async tx => {
    assert.equal(data(await f.invoke('accept', { attemptId: f.attempt.id,
      dispatchFence: f.attempt.dispatchFence }, tx)).state, 'active')
  })
  const publication = f.prisma.localInferenceResource.update({ where: { id: f.resource.id },
    data: { inferenceSource: { ...f.source, consentRevision: 2 } } }).then(value => value)
  await waitUntilBlockedBy(f.prisma, holder.pid)
  await holder.release()
  await publication
  const accepted = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })
  assert.ok(accepted.acceptedAt)
  await f.prisma.$transaction(tx => reconcilePersonalInferenceAttemptInterruption(tx, f.attempt.id))
  const run = await f.prisma.run.findUniqueOrThrow({ where: { id: f.attempt.runId } })
  const budget = run.goalBudgetState as { reservations: { state: string }[] }
  assert.equal(budget.reservations[0]?.state, 'unknown')
})


dbTest('an accepted personal poll cannot return private input for a second provider execution', async t => {
  const f = await personalAdmissionFixture(t)
  const requestId = randomUUID()
  assert.ok(data(await f.invoke('claim', { requestId, inferenceSource: f.source })).attempt)
  assert.equal(data(await f.invoke('accept', { attemptId: f.attempt.id,
    dispatchFence: f.attempt.dispatchFence })).state, 'active')
  assert.equal(data(await f.invoke('claim', { requestId, inferenceSource: f.source })).attempt, null)
  const accepted = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })
  assert.equal(accepted.state, 'accepted')
  assert.ok(accepted.acceptedAt)
})

dbTest('an unavailable original authority preserves the queued attempt and recovers on the next signed poll', async t => {
  const f = await personalAdmissionFixture(t)
  const before = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })
  const unavailable: HumanAuthorityAdmission = Object.assign(async () => ({ status: 'unavailable' as const }), {
    prepare: async () => ({ decision: { status: 'unavailable' as const } }),
    consume: async () => { throw new Error('Unavailable authority cannot produce a receipt') },
  })
  await assert.rejects(f.invoke('claim', { requestId: randomUUID(), inferenceSource: f.source }, undefined, unavailable),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 503)
  const held = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })
  assert.equal(held.state, before.state)
  assert.equal(held.dispatchFence, before.dispatchFence)
  assert.deepEqual(held.encryptedRequest, before.encryptedRequest)
  assert.ok(data(await f.invoke('claim', { requestId: randomUUID(), inferenceSource: f.source })).attempt)
  assert.equal((await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })).state, 'leased')
})
