import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { Prisma } from '@prisma/client'
import { openLocalInferenceAttempt, sealLocalInferenceAttempt } from '@nessie/runtime'
import { LocalInferenceAttemptRequestSchema, PersonalInferenceRunSnapshotSchema } from '@nessie/schemas'
import { setPersonalAutomationAuthorization } from '../src/services/personal-automation-authorization.js'
import { reconcilePersonalAutomationAttempts } from '../src/services/personal-automation-reconciliation.js'
import { createLocalInferenceRelayHub } from '../src/services/local-inference-wake.js'
import { holdTransaction, waitUntilBlockedBy } from '../../packages/db/test/run-liveness-fixture.js'
import { manualListener } from './local-inference-socket-harness.js'
import { personalAdmissionFixture } from './fixtures/personal-inference-admission.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const data = (answer: unknown) => {
  assert.ok(answer && typeof answer === 'object' && 'data' in answer)
  return (answer as { data: { attempt: unknown; state?: string } }).data
}
const fixture = async (t: TestContext) => {
  const f = await personalAdmissionFixture(t)
  const host = await f.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: f.host.id } })
  const inventory = host.inventory as Array<Record<string, unknown>>
  await f.prisma.localInferenceHost.update({ where: { id: f.host.id }, data: {
    inventory: inventory.map(model => ({ ...model, personalBackgroundConsentRevision: 7 })),
  } })
  const trigger = await f.prisma.agentTrigger.create({ data: { agentId: f.seed.agentId, type: 'scheduled',
    config: { cron: '0 12 * * *' }, targetChannelId: f.thread.channelId, targetThreadId: f.thread.id } })
  const authorize = { config: f.config, organizationId: f.seed.organizationId, teamId: f.teamId,
    ownerUserId: f.owner.id, triggerId: trigger.id, expectedRevision: 0, authorize: true }
  const grant = await setPersonalAutomationAuthorization(f.prisma, authorize)
  const authority = { ...f.pin.personalAuthority, origin: { kind: 'background' as const,
    authorizingUserId: f.owner.id, automationId: trigger.id, authorizationRevision: grant.revision,
    rootRunId: f.pin.personalAuthority.rootRunId, backgroundConsentRevision: 7 } }
  const pin = PersonalInferenceRunSnapshotSchema.parse({ ...f.pin, personalAuthority: authority })
  const request = LocalInferenceAttemptRequestSchema.parse({
    ...LocalInferenceAttemptRequestSchema.parse(openLocalInferenceAttempt(f.ring, f.attempt.encryptedRequest!)),
    personalAuthority: authority,
  })
  await f.prisma.run.update({ where: { id: f.attempt.runId }, data: {
    triggerId: trigger.id, personalInferenceSnapshot: pin,
  } })
  await f.prisma.localInferenceAttempt.update({ where: { id: f.attempt.id }, data: {
    personalAuthority: authority, encryptedRequest: Uint8Array.from(sealLocalInferenceAttempt(f.ring, request)),
  } })
  return { ...f, inventory, trigger, revoke: () => setPersonalAutomationAuthorization(f.prisma,
    { ...authorize, authorize: false, expectedRevision: grant.revision }) }
}

dbTest('signed private automation needs the exact owner grant and live local consent before acceptance', async t => {
  const f = await fixture(t)
  assert.ok(data(await f.invoke('claim', { requestId: randomUUID(), inferenceSource: f.source })).attempt)
  assert.equal(data(await f.invoke('accept', { attemptId: f.attempt.id,
    dispatchFence: f.attempt.dispatchFence })).state, 'active')
})

/**
 * The attempt's run continues an occurrence queued in the routine's own
 * conversation, which differs from its target; the continuation holds no
 * delivery of its own. `receiptTriggerId` names whose receipt the root holds:
 * another trigger's is a rejected ancestry.
 */
const reportingOccurrence = async (f: Awaited<ReturnType<typeof fixture>>, receiptTriggerId = f.trigger.id) => {
  const report = await f.prisma.thread.create({ data: { channelId: f.thread.channelId } })
  f.extraThreadIds.push(report.id)
  await f.prisma.agentTrigger.update({ where: { id: f.trigger.id }, data: { reportThreadId: report.id } })
  assert.equal((await f.prisma.agentTrigger.findUniqueOrThrow({ where: { id: f.trigger.id } })).reportThreadId,
    report.id, 'it reports into a conversation of its own')
  const run = await f.prisma.run.findUniqueOrThrow({ where: { id: f.attempt.runId } })
  const receipt = await f.prisma.agentTriggerDelivery.create({ data: { triggerId: receiptTriggerId,
    dedupeKey: `scheduled:${randomUUID()}`, status: 'delivered', runThreadId: report.id } })
  const root = await f.prisma.run.create({ data: { agentId: run.agentId, threadId: report.id, status: 'completed',
    triggerId: f.trigger.id, triggerDeliveryId: receipt.id, principalUserId: run.principalUserId } })
  await f.prisma.run.update({ where: { id: run.id }, data: { threadId: report.id, continuationOfRunId: root.id } })
  return { report, root }
}

/** A second routine of the same agent, whose receipt no run of the first may hold. */
const otherTrigger = (f: Awaited<ReturnType<typeof fixture>>) => f.prisma.agentTrigger.create({ data: {
  agentId: f.seed.agentId, type: 'scheduled', config: { cron: '0 8 * * *' },
  targetChannelId: f.thread.channelId, targetThreadId: f.thread.id } })

dbTest('a continuation in the routine\'s own conversation keeps the grant its root receipt holds', async t => {
  const f = await fixture(t)
  await reportingOccurrence(f)
  assert.ok(data(await f.invoke('claim', { requestId: randomUUID(), inferenceSource: f.source })).attempt)
  // Reconciliation reads the same receipt: the grant holds where the routine reports.
  assert.deepEqual(await reconcilePersonalAutomationAttempts(f.prisma, { automationId: f.trigger.id }), [])
  assert.equal(data(await f.invoke('accept', { attemptId: f.attempt.id,
    dispatchFence: f.attempt.dispatchFence })).state, 'active', 'admitted where its occurrence runs')
})

dbTest('a rejected ancestry is refused where the routine reports: no claim, and reconciliation fences it', async t => {
  const f = await fixture(t)
  await reportingOccurrence(f, (await otherTrigger(f)).id)
  assert.equal(data(await f.invoke('claim', { requestId: randomUUID(), inferenceSource: f.source })).attempt, null)
  assert.equal((await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })).acceptedAt,
    null)

  // Claimed while sound, then its root is found holding another routine's receipt.
  const g = await fixture(t)
  const { root } = await reportingOccurrence(g)
  assert.ok(data(await g.invoke('claim', { requestId: randomUUID(), inferenceSource: g.source })).attempt)
  const stray = await g.prisma.agentTriggerDelivery.create({ data: { triggerId: (await otherTrigger(g)).id,
    dedupeKey: `scheduled:${randomUUID()}`, status: 'delivered', runThreadId: root.threadId } })
  await g.prisma.run.update({ where: { id: root.id }, data: { triggerDeliveryId: stray.id } })
  assert.deepEqual(await reconcilePersonalAutomationAttempts(g.prisma, { automationId: g.trigger.id }), [g.attempt.id])
})

for (const withdrawn of ['grant', 'local_consent', 'local_consent_revision', 'definition'] as const) {
  dbTest(`automation ${withdrawn} withdrawal refuses private ciphertext before lease`, async t => {
    const f = await fixture(t)
    if (withdrawn === 'grant') await f.revoke()
    if (withdrawn === 'local_consent') await f.prisma.localInferenceHost.update({ where: { id: f.host.id },
      data: { inventory: f.inventory } })
    if (withdrawn === 'local_consent_revision') await f.prisma.localInferenceHost.update({ where: { id: f.host.id },
      data: { inventory: f.inventory.map(model => ({ ...model, personalBackgroundConsentRevision: 8 })) } })
    if (withdrawn === 'definition') await f.prisma.agentTrigger.update({ where: { id: f.trigger.id },
      data: { config: { cron: '0 13 * * *' } } })
    await f.prisma.localInferenceAttempt.update({ where: { id: f.attempt.id },
      data: { encryptedRequest: new Uint8Array([1, 2, 3]) } })
    assert.equal(data(await f.invoke('claim', { requestId: randomUUID(), inferenceSource: f.source })).attempt, null)
    const retained = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })
    assert.equal(retained.state, withdrawn === 'grant' ? 'cancelled' : 'queued')
    assert.equal(retained.acceptedAt, null)
    assert.equal(retained.resourceAdmissionId, null)
  })
}

dbTest('revoking a private automation after lease prevents original acceptance', async t => {
  const f = await fixture(t)
  assert.ok(data(await f.invoke('claim', { requestId: randomUUID(), inferenceSource: f.source })).attempt)
  await f.revoke()
  assert.equal(data(await f.invoke('accept', { attemptId: f.attempt.id,
    dispatchFence: f.attempt.dispatchFence })).state, 'fenced')
  const retained = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })
  assert.equal(retained.acceptedAt, null)
  const run = await f.prisma.run.findUniqueOrThrow({ where: { id: f.attempt.runId } })
  assert.equal((run.goalBudgetState as { reservations: { state: string }[] }).reservations[0]?.state, 'unused')
})

dbTest('acceptance before owner revocation retains the original unknown liability', async t => {
  const f = await fixture(t)
  assert.ok(data(await f.invoke('claim', { requestId: randomUUID(), inferenceSource: f.source })).attempt)
  const holder = await holdTransaction(f.prisma, async tx => {
    assert.equal(data(await f.invoke('accept', { attemptId: f.attempt.id,
      dispatchFence: f.attempt.dispatchFence }, tx)).state, 'active')
  })
  const revocation = f.revoke()
  await waitUntilBlockedBy(f.prisma, holder.pid)
  await holder.release()
  await revocation
  assert.equal(data(await f.invoke('accept', { attemptId: f.attempt.id,
    dispatchFence: f.attempt.dispatchFence })).state, 'fenced')
  const retained = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })
  assert.ok(retained.acceptedAt)
  assert.equal(retained.personalProviderTerminatedAt, null)
  const run = await f.prisma.run.findUniqueOrThrow({ where: { id: f.attempt.runId } })
  assert.equal((run.goalBudgetState as { reservations: { state: string }[] }).reservations[0]?.state, 'unknown')
  assert.equal(await f.prisma.tokenLedgerEvent.count({ where: { runId: retained.runId } }), 0)
})

dbTest('owner withdrawal committed before acceptance closes the original unused reservation', async t => {
  const f = await fixture(t)
  assert.ok(data(await f.invoke('claim', { requestId: randomUUID(), inferenceSource: f.source })).attempt)
  const holder = await holdTransaction(f.prisma, async tx => {
    await tx.agentTrigger.update({ where: { id: f.trigger.id }, data: {
      personalInferenceAuthorization: Prisma.DbNull, personalInferenceAuthorizationRevision: { increment: 1 },
    } })
  })
  const accepting = f.invoke('accept', { attemptId: f.attempt.id, dispatchFence: f.attempt.dispatchFence })
  await waitUntilBlockedBy(f.prisma, holder.pid)
  await holder.release()
  assert.equal(data(await accepting).state, 'fenced')
  assert.deepEqual(await reconcilePersonalAutomationAttempts(f.prisma, { automationId: f.trigger.id }), [f.attempt.id])
  assert.equal((await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })).acceptedAt,
    null)
  const run = await f.prisma.run.findUniqueOrThrow({ where: { id: f.attempt.runId } })
  assert.equal((run.goalBudgetState as { reservations: { state: string }[] }).reservations[0]?.state, 'unused')
})

for (const withdrawn of ['definition', 'local_consent', 'local_consent_revision'] as const) {
  dbTest(`replica reconciliation stops ${withdrawn} withdrawal after its immediate wake was lost`, async t => {
    const f = await fixture(t)
    assert.ok(data(await f.invoke('claim', { requestId: randomUUID(), inferenceSource: f.source })).attempt)
    assert.equal(data(await f.invoke('accept', { attemptId: f.attempt.id,
      dispatchFence: f.attempt.dispatchFence })).state, 'active')
    const stops: Array<{ id: string; state: string }> = []
    const hub = createLocalInferenceRelayHub({ listener: manualListener(), prisma: f.prisma,
      reconcileIntervalMs: 3_600_000, workerSecret: null })
    t.after(() => hub.close())
    hub.addHost({ hostId: f.host.id, organizationId: f.host.organizationId, resourceId: () => f.resource.id,
      trackedAttemptIds: () => [f.attempt.id], push: () => undefined, close: () => undefined,
      stop: (id, state) => { stops.push({ id, state }) } })
    if (withdrawn === 'definition') await f.prisma.agentTrigger.update({ where: { id: f.trigger.id },
      data: { config: { cron: '0 13 * * *' } } })
    else await f.prisma.localInferenceHost.update({ where: { id: f.host.id }, data: {
      inventory: withdrawn === 'local_consent' ? f.inventory
        : f.inventory.map(model => ({ ...model, personalBackgroundConsentRevision: 8 })),
    } })
    await hub.reconcile()
    assert.ok(stops.some(stop => stop.id === f.attempt.id && stop.state === 'fenced'))
    const run = await f.prisma.run.findUniqueOrThrow({ where: { id: f.attempt.runId } })
    assert.equal((run.goalBudgetState as { reservations: { state: string }[] }).reservations[0]?.state, 'unknown')
  })
}

dbTest('durable grant withdrawal recovers without reauthorizing or changing an interactive attempt', async t => {
  const f = await fixture(t), interactive = await personalAdmissionFixture(t)
  assert.ok(data(await interactive.invoke('claim', { requestId: randomUUID(),
    inferenceSource: interactive.source })).attempt)
  assert.equal(data(await interactive.invoke('accept', { attemptId: interactive.attempt.id,
    dispatchFence: interactive.attempt.dispatchFence })).state, 'active')
  // Commit the exact owner withdrawal, then omit its post-commit callback.
  await f.prisma.agentTrigger.update({ where: { id: f.trigger.id }, data: {
    personalInferenceAuthorization: Prisma.DbNull, personalInferenceAuthorizationRevision: { increment: 1 },
  } })
  assert.deepEqual(await reconcilePersonalAutomationAttempts(f.prisma,
    { hostIds: [f.host.id, interactive.host.id] }), [f.attempt.id])
  assert.deepEqual(await reconcilePersonalAutomationAttempts(f.prisma, { automationId: f.trigger.id }), [])
  assert.equal(data(await interactive.invoke('accept', { attemptId: interactive.attempt.id,
    dispatchFence: interactive.attempt.dispatchFence })).state, 'active')
  assert.equal((await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })).state,
    'cancelled')
})
