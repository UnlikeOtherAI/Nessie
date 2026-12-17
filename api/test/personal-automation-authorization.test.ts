import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PersonalInferenceAutomationGrantSchema } from '@nessie/schemas'
import { readPersonalAutomationGrant } from '@nessie/team-admin'
import { personalAdmissionFixture } from './fixtures/personal-inference-admission.js'
import { setPersonalAutomationAuthorization } from '../src/services/personal-automation-authorization.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('explicit private owner automation grant requires local opt-in and preserves monotonic revocation', async t => {
  const f = await personalAdmissionFixture(t)
  const trigger = await f.prisma.agentTrigger.create({ data: { agentId: f.seed.agentId, type: 'scheduled',
    config: { cron: '0 12 * * *' }, targetChannelId: f.thread.channelId, targetThreadId: f.thread.id } })
  const input = { config: f.config, organizationId: f.seed.organizationId, teamId: f.teamId,
    ownerUserId: f.owner.id, triggerId: trigger.id, authorize: true, expectedRevision: 0 }
  await assert.rejects(setPersonalAutomationAuthorization(f.prisma, input))
  const inventory = await f.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: f.host.id } })
  const models = inventory.inventory as Array<Record<string, unknown>>
  await f.prisma.localInferenceHost.update({ where: { id: f.host.id }, data: {
    inventory: models.map(model => ({ ...model, personalBackgroundConsentRevision: 7 })),
  } })
  // Both concurrent owner actions observed revision zero; exactly one may publish the grant.
  const results = await Promise.allSettled([setPersonalAutomationAuthorization(f.prisma, input),
    setPersonalAutomationAuthorization(f.prisma, input)])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  const stored = await f.prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })
  const grant = PersonalInferenceAutomationGrantSchema.parse(stored.personalInferenceAuthorization)
  assert.equal(grant.revision, 1)
  assert.deepEqual(grant.inferenceSource, f.source)
  assert.equal(grant.principal.ownerUserId, f.owner.id)
  assert.equal(grant.automationId, trigger.id)
  assert.equal(grant.backgroundConsentRevision, 7)
  const read = { automationId: trigger.id, principal: f.pin.personalAuthority.principal, binding: f.pin,
    agentId: f.seed.agentId, rootThreadId: f.thread.id, rootOccurrence: null, rootChannelId: f.thread.channelId,
    backgroundConsentRevision: 7, authorizationRevision: grant.revision }
  assert.deepEqual(await readPersonalAutomationGrant(f.prisma, read), grant)
  // The root's occurrence (D1): its receipt's thread is asked, not the target;
  // `none` asks the target; a rejected ancestry is refused even in the target.
  assert.deepEqual(await readPersonalAutomationGrant(f.prisma, { ...read,
    rootOccurrence: { kind: 'none' } }), grant)
  assert.deepEqual(await readPersonalAutomationGrant(f.prisma, { ...read,
    rootOccurrence: { kind: 'found', runThreadId: f.thread.id } }), grant)
  assert.equal(await readPersonalAutomationGrant(f.prisma, { ...read,
    rootOccurrence: { kind: 'found', runThreadId: randomUUID() } }), null, 'its occurrence ran elsewhere')
  assert.equal(await readPersonalAutomationGrant(f.prisma, { ...read,
    rootOccurrence: { kind: 'invalid' } }), null, 'a rejected ancestry never falls back to the target')
  for (const change of [{ authorizationRevision: 2 }, { backgroundConsentRevision: null },
    { backgroundConsentRevision: 8 },
    { rootThreadId: randomUUID() }, { rootChannelId: randomUUID() },
    { principal: { ...read.principal, ownerUserId: randomUUID() } },
    { binding: { ...f.pin, inferenceSource: { ...f.source, accountGeneration: 2 } } }]) {
    assert.equal(await readPersonalAutomationGrant(f.prisma, { ...read, ...change }), null)
  }
  await f.prisma.agentTrigger.update({ where: { id: trigger.id }, data: { config: { cron: '0 13 * * *' } } })
  assert.equal(await readPersonalAutomationGrant(f.prisma, read), null)
  await f.prisma.agentTrigger.update({ where: { id: trigger.id }, data: { config: trigger.config } })
  assert.equal(PersonalInferenceAutomationGrantSchema.safeParse({ ...grant, email: 'forbidden' }).success, false)
  await assert.rejects(setPersonalAutomationAuthorization(f.prisma, { ...input, ownerUserId: randomUUID(),
    expectedRevision: 1 }))
  await f.prisma.localInferenceHost.update({ where: { id: f.host.id }, data: { inventory: models } })
  await assert.rejects(setPersonalAutomationAuthorization(f.prisma, { ...input, expectedRevision: 1 }))
  const revoked = await setPersonalAutomationAuthorization(f.prisma, { ...input, authorize: false,
    expectedRevision: 1 })
  assert.deepEqual(revoked, { revision: 2, authorized: false, grant: null })
  assert.equal(await readPersonalAutomationGrant(f.prisma, read), null)
  await assert.rejects(f.prisma.agentTrigger.update({ where: { id: trigger.id }, data: {
    personalInferenceAuthorization: grant, personalInferenceAuthorizationRevision: 1,
  } }))
})
