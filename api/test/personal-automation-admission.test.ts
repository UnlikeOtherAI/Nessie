import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { openLocalInferenceAttempt, sealLocalInferenceAttempt } from '@nessie/runtime'
import { LocalInferenceAttemptRequestSchema, PersonalInferenceRunSnapshotSchema } from '@nessie/schemas'
import { setPersonalAutomationAuthorization } from '../src/services/personal-automation-authorization.js'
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
    inventory: inventory.map(model => ({ ...model, personalBackgroundConsentRevision: f.source.consentRevision })),
  } })
  const trigger = await f.prisma.agentTrigger.create({ data: { agentId: f.seed.agentId, type: 'scheduled',
    config: { cron: '0 12 * * *' }, targetChannelId: f.thread.channelId, targetThreadId: f.thread.id } })
  const authorize = { config: f.config, organizationId: f.seed.organizationId, teamId: f.teamId,
    ownerUserId: f.owner.id, triggerId: trigger.id, expectedRevision: 0, authorize: true }
  const grant = await setPersonalAutomationAuthorization(f.prisma, authorize)
  const authority = { ...f.pin.personalAuthority, origin: { kind: 'background' as const,
    authorizingUserId: f.owner.id, automationId: trigger.id, authorizationRevision: grant.revision,
    rootRunId: f.pin.personalAuthority.rootRunId, backgroundConsentRevision: f.source.consentRevision } }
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

for (const withdrawn of ['grant', 'local_consent', 'definition'] as const) {
  dbTest(`automation ${withdrawn} withdrawal refuses private ciphertext before lease`, async t => {
    const f = await fixture(t)
    if (withdrawn === 'grant') await f.revoke()
    if (withdrawn === 'local_consent') await f.prisma.localInferenceHost.update({ where: { id: f.host.id },
      data: { inventory: f.inventory } })
    if (withdrawn === 'definition') await f.prisma.agentTrigger.update({ where: { id: f.trigger.id },
      data: { config: { cron: '0 13 * * *' } } })
    await f.prisma.localInferenceAttempt.update({ where: { id: f.attempt.id },
      data: { encryptedRequest: new Uint8Array([1, 2, 3]) } })
    assert.equal(data(await f.invoke('claim', { requestId: randomUUID(), inferenceSource: f.source })).attempt, null)
    const retained = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })
    assert.equal(retained.state, 'queued')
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
  assert.equal((await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })).acceptedAt, null)
})
