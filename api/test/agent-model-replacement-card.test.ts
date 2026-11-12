import { loadReadableCard, presentAgentCard } from '../src/services/agent-cards.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { ModelConfigSchema } from '@nessie/config'

import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, WsScope } from '@nessie/schemas'
import Fastify from 'fastify'

import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { registerAgentCardRoutes } from '../src/routes/agent-cards.js'
import { createInMemorySubscriptionSecretStore, requireSubscriptionAdapter } from '@nessie/model-subscriptions'
import { buildAgentModelReplacementCard, createLivePersonDisplayResolver } from '@nessie/team-admin'
import type { RouteDeps } from '../src/routes/types.js'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Seed = {
  cardId: string; organizationId: string; teamId: string; userId: string; agentId: string; subscriptionId: string
}

const seedCard = async (prisma: PrismaClient, suffix: string): Promise<Seed> => {
  const organization = await prisma.organization.create({ data: { name: `card-commit-${suffix}` } })
  const project = await prisma.project.create({
    data: { name: `project-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({ data: { name: `team-${suffix}`, projectId: project.id } })
  const channel = await prisma.channel.create({
    data: {
      label: `designer-${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
      slug: `card-commit-${suffix.slice(0, 8)}`,
      teamId: team.id,
      type: 'standard',
      visibility: 'public',
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'main' } })
  const agent = await prisma.agent.create({
    data: { name: `designer-${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id },
  })
  const user = await prisma.user.create({
    data: { displayName: 'presser', email: `card-commit-${suffix}@example.test` },
  })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, role: 'member', userId: user.id },
  })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: user.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  await prisma.agent.update({ where: { id: agent.id }, data: { ownerUserId: user.id } })
  const subscription = await prisma.modelSubscription.create({ data: {
    organizationId: organization.id, userId: user.id, provider: 'kimi', status: 'active',
    providerAccountId: suffix, accountLabel: 'Test plan', credentialEpoch: 1,
  } })
  await prisma.modelSubscriptionCredential.create({ data: {
    subscriptionId: subscription.id, vaultSecretName: `replacement-${suffix}`, vaultReference: `replacement-${suffix}`,
  } })
  await prisma.agent.update({ where: { id: agent.id }, data: {
    provider: 'subscription/kimi', model: 'retired-model', modelSubscriptionId: subscription.id,
  } })
  const cardMessage = await prisma.message.create({
    data: { agentId: agent.id, content: 'Create the CTO?', role: 'assistant', threadId: thread.id },
  })
  const run = await prisma.run.create({
    data: { agentId: agent.id, status: 'completed', threadId: thread.id },
  })
  const card = await prisma.agentCard.create({
    data: {
      agentId: agent.id,
      channelId: channel.id,
      messageId: cardMessage.id,
      organizationId: organization.id,
      respondentUserIds: [user.id],
      runId: run.id,
      spec: buildAgentModelReplacementCard({ model: 'retired-model', models: [
        { model: 'next-model', displayName: 'next-model', availability: 'listed' },
        { model: 'other-model', displayName: 'Other model', availability: 'listed' },
      ] }) as never,
      modelReplacement: { schemaVersion: 1, subscriptionId: subscription.id, epoch: 1,
        ownerUserId: user.id, provider: 'subscription/kimi', model: 'retired-model' },
      status: 'open',
      threadId: thread.id,
    },
  })
  return {
    teamId: team.id, cardId: card.id, organizationId: organization.id, userId: user.id,
    agentId: agent.id, subscriptionId: subscription.id }
}

/** Presses the card through the real route; `publishWs` is the stand-in. */
const press = async (
  prisma: PrismaClient,
  seed: Seed,
  publishWs: (scopes: WsScope[], input: { event: string }) => Promise<unknown>,
  secrets = createInMemorySubscriptionSecretStore(),
  model = "next-model",
) => {
  const actorContext = {
    actionContext: { requestId: `card-commit-${randomUUID()}` },
    actor: { actorId: seed.userId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: seed.organizationId, teamId: seed.teamId },
  } as unknown as AuthorizedActionContext
  const app = Fastify()
  const humanAuthority = createUoaHumanAdmission(prisma, { uoaConfigured: false })
  let admittedActor: AuthorizedActionContext | undefined
  app.addHook('preHandler', async (_request, reply) => {
    const prepared = await prepareActorHumanAuthority(humanAuthority, actorContext, { fresh: true })
    if (!prepared.actorContext) return reply.code(403).send({ error: { code: 'FIXTURE_AUTHORITY_DENIED' } })
    admittedActor = prepared.actorContext
  })
  registerAgentCardRoutes(app, {
    buildChannelRealtimeScopes: createRequestHelpers(prisma).buildChannelRealtimeScopes,
    config: { model: ModelConfigSchema.parse({
      provider: 'openai', apiKey: 'test', baseUrl: 'https://example.test',
    }) },
    subscriptionSecrets: secrets,
    dashboardCredentials: {},
    mcpSecretStore: {},
    messageMemoryCaptureConfig: null,
    prisma,
    realtimeHub: { publishWs },
    humanAuthority,
    requireActorContext: () => { assert.ok(admittedActor); return admittedActor },
  } as unknown as RouteDeps & { dashboardCredentials: unknown })
  const response = await app.inject({
    method: 'POST',
    payload: { actionKey: "replace", values: { model } },
    url: `/api/agent-cards/${seed.cardId}/respond`,
  })
  await app.close()
  return response
}

const withSeed = async (
  t: test.TestContext,
  run: (prisma: PrismaClient, seed: Seed) => Promise<void>,
): Promise<void> => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  let seeded: Seed | null = null
  t.after(async () => {
    if (seeded) await prisma.queueJob.deleteMany({
      where: { idempotencyKey: `orchestrate:card:${seeded.cardId}` },
    })
    await prisma.organization.deleteMany({ where: { name: `card-commit-${suffix}` } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await prisma.$disconnect()
  })
  const adapter = requireSubscriptionAdapter('kimi')
  const previous = adapter.discoverModels
  adapter.discoverModels = async () => [
    { model: 'next-model', displayName: 'next-model', availability: 'listed' },
    { model: 'other-model', displayName: 'Other model', availability: 'listed' },
  ]
  t.after(() => { adapter.discoverModels = previous })
  seeded = await seedCard(prisma, suffix)
  await run(prisma, seeded)
}


const secretsFor = async (prisma: PrismaClient, seed: Seed) => {
  const secrets = createInMemorySubscriptionSecretStore()
  const pointer = await prisma.modelSubscriptionCredential.findUniqueOrThrow({
    where: { subscriptionId: seed.subscriptionId },
  })
  await secrets.write({ name: pointer.vaultSecretName, bundle: { accessToken: 'test-only-key' } })
  return secrets
}

runDatabaseTest('owner saves through the card, once, queues the verification on the selected model', async (t) => {
  await withSeed(t, async (prisma, seed) => {
    const secrets = await secretsFor(prisma, seed)
    const response = await press(prisma, seed, async () => {}, secrets)
    assert.equal(response.statusCode, 200, response.body)
    const agent = await prisma.agent.findUniqueOrThrow({ where: { id: seed.agentId } })
    assert.equal(agent.model, 'next-model')
    assert.equal(agent.modelSubscriptionId, seed.subscriptionId)
    assert.equal(agent.provider, 'subscription/kimi')
    assert.equal((await prisma.agentCard.findUniqueOrThrow({ where: { id: seed.cardId } })).status, 'resolved')
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `orchestrate:card:${seed.cardId}` } }), 1)
    assert.equal((await press(prisma, seed, async () => {}, secrets, 'other-model')).statusCode, 409)
    assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: seed.agentId } })).model, 'next-model')
  })
})

for (const change of ['model', 'epoch', 'owner', 'discovery', 'removed', 'disabled'] as const) {
  runDatabaseTest(`replacement refuses ${change} changes and leaves the card open`, async (t) => {
    await withSeed(t, async (prisma, seed) => {
      const secrets = await secretsFor(prisma, seed)
      if (change === 'model') await prisma.agent.update({ where: { id: seed.agentId }, data: { model: 'already-chosen' } })
      if (change === 'epoch') await prisma.modelSubscription.update({ where: { id: seed.subscriptionId }, data: { credentialEpoch: 2 } })
      if (change === 'owner') await prisma.organizationMember.update({
        where: { organizationId_userId: { organizationId: seed.organizationId, userId: seed.userId } },
        data: { deactivatedAt: new Date() },
      })
      const adapter = requireSubscriptionAdapter('kimi')
      if (change === 'discovery') adapter.discoverModels = async () => { throw new Error('provider unavailable') }
      if (change === 'removed') adapter.discoverModels = async () => []
      if (change === 'disabled') await prisma.modelSubscriptionModelRestriction.create({ data: {
        subscriptionId: seed.subscriptionId, epoch: 1, model: 'next-model', reason: 'Refused by provider',
      } })
      const response = await press(prisma, seed, async () => {}, secrets)
      assert.ok([403, 404, 409].includes(response.statusCode), response.body)
      const card = await prisma.agentCard.findUniqueOrThrow({ where: { id: seed.cardId } })
      assert.equal(card.status, 'open')
      assert.equal(card.responseMessageId, null)
      assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: seed.agentId } })).model,
        change === 'model' ? 'already-chosen' : 'retired-model')
    })
  })
}

runDatabaseTest('colleagues can read the notice but cannot see personal options or change the model', async (t) => {
  await withSeed(t, async (prisma, seed) => {
    const viewer = await prisma.user.create({ data: { email: `other-${randomUUID()}@test.local`, displayName: 'Colleague' } })
    t.after(() => prisma.user.delete({ where: { id: viewer.id } }))
    await prisma.organizationMember.create({ data: { organizationId: seed.organizationId, userId: viewer.id, role: 'admin' } })
    const card = await loadReadableCard(prisma, {
      cardId: seed.cardId, organizationId: seed.organizationId, teamId: seed.teamId, userId: viewer.id,
    })
    assert.ok(card)
    const displays = createLivePersonDisplayResolver()
    const presented = await presentAgentCard(prisma, card!, viewer.id, async (userIds) => {
      const people = await displays.resolve(prisma, {
        organizationId: seed.organizationId, teamId: seed.teamId, userIds,
      })
      return new Map(people.map(person => [person.userId, person.displayName]))
    })
    assert.equal(presented?.action, 'none')
    assert.equal(presented?.blocks.some((block) => block.type === 'input'), false)
    const response = await press(prisma, { ...seed, userId: viewer.id }, async () => {}, await secretsFor(prisma, seed))
    assert.equal(response.statusCode, 403, response.body)
    assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: seed.agentId } })).model, 'retired-model')
  })
})
