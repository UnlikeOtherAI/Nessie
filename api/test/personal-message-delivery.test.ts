import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema, globalAgentHomeKey, personalAssistantHomeKey,
  PERSON_MESSAGE_AUTHORSHIP } from '@nessie/schemas'
import { createThreadMessage } from '../src/services/message-create.js'
import { deliverCreatedMessage } from '../src/services/message-delivery.js'
import { personalAdmissionFixture } from './fixtures/personal-inference-admission.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

for (const builtin of [undefined, 'personal_assistant', 'agent-designer'] as const) {
  dbTest(`first ${builtin ?? 'custom'} personal send omits post-commit memory clients`, async t => {
    const f = await personalAdmissionFixture(t, builtin)
    await f.prisma.thread.update({ where: { id: f.thread.id }, data: { agentId: f.seed.agentId } })
    const home = { organizationId: f.seed.organizationId, userId: f.owner.id, teamId: f.teamId }
    if (builtin) await f.prisma.channel.update({ where: { id: f.thread.channelId }, data: {
      dmKey: builtin === 'personal_assistant' ? personalAssistantHomeKey(home)
        : globalAgentHomeKey({ ...home, slug: 'agent-designer' }),
    } })
    // A first send has no admitted Run pin: its saved source must be sufficient.
    await f.prisma.run.updateMany({ where: { threadId: f.thread.id },
      data: { personalInferenceSnapshot: Prisma.DbNull } })
    const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: f.owner.id },
      tenant: { organizationId: f.seed.organizationId, teamId: f.teamId },
      actionContext: { requestId: randomUUID() } })
    const created = await createThreadMessage(f.prisma, { actorContext: actor,
      authorship: PERSON_MESSAGE_AUTHORSHIP, threadId: f.thread.id, userId: f.owner.id,
      content: 'Soukromě to vyřeš pls, dík.' })
    assert.equal(created.kind, 'created')
    if (created.kind !== 'created') throw new Error('Fixture send failed')
    assert.equal(created.message.embeddingSource, 'omitted_private_source')
    const stored = await f.prisma.message.findUniqueOrThrow({ where: { id: created.message.id } })
    assert.equal(stored.embeddingSource, 'omitted_private_source')

    // Switching the current choice cannot rewrite the send's disclosure decision.
    await f.prisma.agent.update({ where: { id: f.seed.agentId }, data: {
      provider: 'openai', model: 'paid-fixture', localInferenceBindingId: null,
    } })
    await f.prisma.modelSubscriptionAgentGrant.deleteMany({ where: { agentId: f.seed.agentId } })
    let publications = 0
    await deliverCreatedMessage({ prisma: f.prisma,
      get messageMemoryCaptureConfig() { throw new Error('Personal send reached deployment memory clients') },
      buildChannelRealtimeScopes: () => [],
      realtimeHub: { publishWs: async () => { publications++; return null } },
    }, { actorContext: actor, result: created, thread: f.thread,
      log: { error: () => { throw new Error('Private delivery failed') } } })
    assert.ok(publications > 0, 'Omitting model work must still deliver the message')
  })
}

dbTest('an ordinary deployment send retains automatic memory admission', async t => {
  const f = await personalAdmissionFixture(t)
  await f.prisma.thread.update({ where: { id: f.thread.id }, data: { agentId: f.seed.agentId } })
  await f.prisma.run.updateMany({ where: { threadId: f.thread.id },
    data: { personalInferenceSnapshot: Prisma.DbNull } })
  await f.prisma.agent.update({ where: { id: f.seed.agentId }, data: {
    provider: 'openai', model: 'paid-fixture', localInferenceBindingId: null,
  } })
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: f.owner.id },
    tenant: { organizationId: f.seed.organizationId, teamId: f.teamId },
    actionContext: { requestId: randomUUID() } })
  const created = await createThreadMessage(f.prisma, { actorContext: actor,
    authorship: PERSON_MESSAGE_AUTHORSHIP, threadId: f.thread.id, userId: f.owner.id,
    content: 'Remember the ordinary deployment choice.' })
  assert.equal(created.kind, 'created')
  if (created.kind !== 'created') throw new Error('Fixture send failed')
  assert.equal(created.message.embeddingSource, 'deployment')
  let captureReads = 0
  await deliverCreatedMessage({ prisma: f.prisma,
    get messageMemoryCaptureConfig() { captureReads++; return null },
    buildChannelRealtimeScopes: () => [], realtimeHub: { publishWs: async () => null },
  }, { actorContext: actor, result: created, thread: f.thread, log: { error: () => undefined } })
  assert.equal(captureReads, 1)
})
