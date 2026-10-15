import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { personalAdmissionFixture } from './fixtures/personal-inference-admission.js'
import { personalAutomationAuthorizationStatus } from '../src/services/personal-automation-status.js'
import { setPersonalAutomationAuthorization } from '../src/services/personal-automation-authorization.js'
import { createTriggerReader } from '../src/routes/trigger-readable.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

for (const builtin of [undefined, 'personal_assistant', 'agent-designer'] as const) {
  dbTest(`${builtin ?? 'private custom'} owner sees fresh automation permission without credential or prompt material`,
    async t => {
    const f = await personalAdmissionFixture(t, builtin)
    const trigger = await f.prisma.agentTrigger.create({ data: { agentId: f.seed.agentId, type: 'scheduled',
      config: { cron: '0 12 * * *', prompt: 'Soukromě zkontroluj schůzky pls.' },
      targetChannelId: f.thread.channelId, targetThreadId: f.thread.id } })
    const scope = { config: f.config, organizationId: f.seed.organizationId, teamId: f.teamId,
      ownerUserId: f.owner.id, triggerId: trigger.id }
    const before = await personalAutomationAuthorizationStatus(f.prisma, scope)
    assert.equal(before.status, 'local_consent_required')
    assert.equal(before.canAuthorize, false)
    const host = await f.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: f.host.id } })
    const inventory = host.inventory as Array<Record<string, unknown>>
    await f.prisma.localInferenceHost.update({ where: { id: f.host.id }, data: {
      inventory: inventory.map(model => ({ ...model, personalBackgroundConsentRevision: 7 })),
    } })
    const ready = await personalAutomationAuthorizationStatus(f.prisma, scope)
    assert.equal(ready.status, 'needs_authorization')
    assert.equal(ready.canAuthorize, true)
    assert.equal((await f.prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } }))
      .personalInferenceAuthorizationRevision, 0, 'a preview never grants permission')
    await setPersonalAutomationAuthorization(f.prisma, { ...scope, authorize: true, expectedRevision: 0 })
    const allowed = await personalAutomationAuthorizationStatus(f.prisma, scope)
    assert.equal(allowed.status, 'authorized')
    assert.equal(allowed.canRevoke, true)
    assert.equal(allowed.revision, 1)
    assert.deepEqual(Object.keys(allowed).sort(),
      ['eligible', 'usesChatgpt', 'canAuthorize', 'canRevoke', 'revision', 'status'].sort())
    await f.prisma.agentTrigger.update({ where: { id: trigger.id }, data: {
      config: { cron: '0 13 * * *', prompt: 'Změněné soukromé zadání.' },
    } })
    assert.equal((await personalAutomationAuthorizationStatus(f.prisma, scope)).status, 'needs_authorization')
    await f.prisma.localInferenceHost.update({ where: { id: f.host.id }, data: { inventory } })
    const withdrawn = await personalAutomationAuthorizationStatus(f.prisma, scope)
    assert.equal(withdrawn.status, 'local_consent_required')
    assert.equal(withdrawn.canRevoke, true)
    const hidden = await personalAutomationAuthorizationStatus(f.prisma, { ...scope, ownerUserId: randomUUID() })
    assert.equal(hidden.eligible, false)
    assert.deepEqual(await personalAutomationAuthorizationStatus(f.prisma, { ...scope, triggerId: randomUUID() }), hidden)
    assert.deepEqual(await personalAutomationAuthorizationStatus(f.prisma, { ...scope, teamId: randomUUID() }), hidden)

    const read = createTriggerReader({ prisma: f.prisma, isTriggerAccessibleToActor: async () => true })
    const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: f.owner.id,
      roles: ['member'] }, tenant: { organizationId: f.seed.organizationId, teamId: f.teamId },
    actionContext: { requestId: randomUUID() } })
    assert.equal((await read(actor, trigger.id))?.record.id, trigger.id)
    assert.equal(await read({ ...actor, actor: { ...actor.actor, actorId: randomUUID() } }, trigger.id), null)
    assert.equal(await read({ ...actor, tenant: { ...actor.tenant, teamId: randomUUID() } }, trigger.id), null)
    assert.equal(await createTriggerReader({ prisma: f.prisma,
      isTriggerAccessibleToActor: async () => false })(actor, trigger.id), null)
  })
}
