import { loadReadableCard, presentAgentCard } from '../src/services/agent-cards.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, WsScope } from '@nessie/schemas'
import Fastify from 'fastify'

import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { registerAgentCardRoutes } from '../src/routes/agent-cards.js'
import { createInMemorySubscriptionSecretStore, linkSubscription, recordSubscriptionModelRestriction,
  requireSubscriptionAdapter, type SubscriptionSecretStore } from '@nessie/model-subscriptions'
import { buildAgentModelReplacementCard, createAgentRecord } from '@nessie/team-admin'
import type { RouteDeps } from '../src/routes/types.js'
import { TeamAdmissionError } from '@nessie/runtime'
import type { CredentialStore } from '@nessie/dashboard'
import { bindHarnessPrismaToSession, createOriginalContentSessionFixture } from './original-session-content-fixture.js'
import { originalContentSuiteFixture } from './original-content-suite-fixture.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip
const originalForSuite = originalContentSuiteFixture()

type Original = Awaited<ReturnType<typeof createOriginalContentSessionFixture>>
type Seed = { cardId: string; organizationId: string; teamId: string; userId: string; agentId: string;
  subscriptionId: string; epoch: number; original: Original; secrets: SubscriptionSecretStore }

const seedCard = async (prisma: PrismaClient, original: Original, suffix: string): Promise<Seed> => {
  const { org: organizationId, team: teamId, sub: userId } = original.session.claims
  const project = await prisma.project.create({
    data: { name: `project-${suffix}`, organizationId, teamId },
  })
  const channel = await prisma.channel.create({
    data: {
      label: `designer-${suffix}`,
      organizationId,
      projectId: project.id,
      slug: `card-commit-${suffix.slice(0, 8)}`,
      teamId,
      type: 'standard',
      visibility: 'public',
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'main' } })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId } })
  const secrets = createInMemorySubscriptionSecretStore()
  const { subscription } = await linkSubscription({ prisma, secretStore: secrets }, {
    organizationId, userId, providerKey: 'kimi', bundle: { accessToken: 'test-only-key' },
    identity: { providerAccountId: suffix, accountLabel: 'Test plan' },
  })
  assert.ok(subscription.credentialEpoch > 0)
  const agent = await createAgentRecord(prisma, {
    name: `designer-${suffix}`, organizationId, projectId: project.id, teamId, ownerUserId: userId,
    provider: 'subscription/kimi', model: 'retired-model', modelSubscriptionId: subscription.id, role: 'assistant',
  })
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
      organizationId,
      teamId,
      respondentUserIds: [userId],
      runId: run.id,
      spec: buildAgentModelReplacementCard({ model: 'retired-model', models: [
        { model: 'next-model', displayName: 'next-model', availability: 'listed' },
        { model: 'other-model', displayName: 'Other model', availability: 'listed' },
      ] }) as never,
      modelReplacement: { schemaVersion: 1, subscriptionId: subscription.id, epoch: subscription.credentialEpoch,
        ownerUserId: userId, provider: 'subscription/kimi', model: 'retired-model' },
      status: 'open',
      threadId: thread.id,
    },
  })
  return { cardId: card.id, organizationId, teamId, userId,
    agentId: agent.id, subscriptionId: subscription.id, epoch: subscription.credentialEpoch, original, secrets }
}

/** Presses the card through the real route; `publishWs` is the stand-in. */
const press = async (
  prisma: PrismaClient,
  seed: Seed,
  publishWs: (scopes: WsScope[], input: { event: string }) => Promise<unknown>,
  secrets: SubscriptionSecretStore = createInMemorySubscriptionSecretStore(),
  model = "next-model",
  issued = seed.original.session,
) => {
  assert.equal(issued.claims.sub, seed.userId)
  assert.equal(issued.claims.org, seed.organizationId)
  assert.equal(issued.claims.team, seed.teamId)
  const actorContext = {
    actionContext: { requestId: `card-commit-${randomUUID()}`, uoaIdentity: issued.claims.uoaIdentity },
    actor: { actorId: seed.userId, actorType: 'user', roles: issued.claims.roles },
    tenant: { organizationId: seed.organizationId, teamId: seed.teamId },
  } as unknown as AuthorizedActionContext
  const app = Fastify()
  const errorFrames: string[] = []
  app.addHook('onError', async (_request, _reply, error) => {
    // Keep native refusal diagnostics to code locations; database parameters and claims stay private.
    errorFrames.push(...(error.stack ?? '').split('\n').filter((line) => /^\s+at\s/.test(line)))
  })
  registerAgentCardRoutes(app, {
    buildChannelRealtimeScopes: createRequestHelpers(prisma).buildChannelRealtimeScopes,
    config: { model: { apiKey: "test", baseUrl: "https://example.test" } },
    subscriptionSecrets: secrets,
    dashboardCredentials: {},
    mcpSecretStore: {},
    messageMemoryCaptureConfig: null,
    prisma,
    realtimeHub: { publishWs },
    requireActorContext: () => actorContext,
  } as unknown as RouteDeps & { dashboardCredentials: CredentialStore })
  try {
    const response = await seed.original.runSession(issued, () => app.inject({
      method: 'POST',
      payload: { actionKey: "replace", values: { model } },
      url: `/api/agent-cards/${seed.cardId}/respond`,
    }))
    return Object.assign(response, { errorFrames })
  } finally { await app.close() }
}

const withSeed = async (
  t: test.TestContext,
  run: (prisma: PrismaClient, seed: Seed) => Promise<void>,
): Promise<void> => {
  const original = originalForSuite()
  const prisma = bindHarnessPrismaToSession(original.prisma, original.run)
  const adapter = requireSubscriptionAdapter('kimi')
  const previous = adapter.discoverModels
  adapter.discoverModels = async () => [
    { model: 'next-model', displayName: 'next-model', availability: 'listed' },
    { model: 'other-model', displayName: 'Other model', availability: 'listed' },
  ]
  t.after(() => { adapter.discoverModels = previous })
  const seeded = await original.run(() => seedCard(original.prisma, original, randomUUID()))
  await run(prisma, seeded)
}


const secretsFor = async (prisma: PrismaClient, seed: Seed) => {
  await prisma.modelSubscriptionCredential.findUniqueOrThrow({
    where: { subscriptionId: seed.subscriptionId },
  })
  return seed.secrets
}

runDatabaseTest('owner saves through the card, once, queues the verification on the selected model', async (t) => {
  await withSeed(t, async (prisma, seed) => {
    const secrets = await secretsFor(prisma, seed)
    const response = await press(seed.original.prisma, seed, async () => {}, secrets)
    assert.equal(response.statusCode, 200, [response.body, ...response.errorFrames].join('\n'))
    const agent = await prisma.agent.findUniqueOrThrow({ where: { id: seed.agentId } })
    assert.equal(agent.model, 'next-model')
    assert.equal(agent.modelSubscriptionId, seed.subscriptionId)
    assert.equal(agent.provider, 'subscription/kimi')
    assert.equal((await prisma.agentCard.findUniqueOrThrow({ where: { id: seed.cardId } })).status, 'resolved')
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `orchestrate:card:${seed.cardId}` } }), 1)
    assert.equal((await press(seed.original.prisma, seed, async () => {}, secrets, 'other-model')).statusCode, 409)
    assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: seed.agentId } })).model, 'next-model')
  })
})

for (const change of ['model', 'epoch', 'owner', 'discovery', 'removed', 'disabled'] as const) {
  runDatabaseTest(`replacement refuses ${change} changes and leaves the card open`, async (t) => {
    await withSeed(t, async (prisma, seed) => {
      const secrets = await secretsFor(prisma, seed)
      if (change === 'model') await prisma.agent.update({ where: { id: seed.agentId }, data: { model: 'already-chosen' } })
      if (change === 'epoch') await seed.original.run(async () => linkSubscription({
        prisma: seed.original.prisma, secretStore: secrets,
      }, { organizationId: seed.organizationId, userId: seed.userId, providerKey: 'kimi',
        subscriptionId: seed.subscriptionId, bundle: { accessToken: 'test-only-successor-key' },
        identity: { providerAccountId: (await prisma.modelSubscription.findUniqueOrThrow({
          where: { id: seed.subscriptionId },
        })).providerAccountId } }))
      const adapter = requireSubscriptionAdapter('kimi')
      if (change === 'discovery') adapter.discoverModels = async () => { throw new Error('provider unavailable') }
      if (change === 'removed') adapter.discoverModels = async () => []
      if (change === 'disabled') await seed.original.run(() => recordSubscriptionModelRestriction({
        prisma: seed.original.prisma, secretStore: secrets,
      }, { subscriptionId: seed.subscriptionId, epoch: seed.epoch, model: 'next-model' }))
      if (change === 'owner') {
        // Revoke at the original issuer. No local membership row can supply this authority.
        seed.original.state.excluded = true
        let publishes = 0
        try {
          await assert.rejects(() => press(seed.original.prisma, seed, async () => { publishes += 1 }, secrets),
            (error: unknown) => error instanceof TeamAdmissionError)
          assert.equal(publishes, 0)
        } finally { seed.original.state.excluded = false }
      } else {
        const response = await press(seed.original.prisma, seed, async () => {}, secrets)
        assert.ok([403, 404, 409].includes(response.statusCode), response.body)
      }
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
    const person = `card-colleague-${randomUUID()}`
    seed.original.state.roles.set(person, 'admin')
    const viewer = await seed.original.login(seed.original.teams[0]!, person)
    assert.equal(seed.original.bootstrapErrors.length, 0)
    assert.equal(viewer.claims.team, seed.teamId)
    await seed.original.runSession(viewer, async () => {
      const card = await loadReadableCard(seed.original.prisma, { cardId: seed.cardId,
        organizationId: seed.organizationId, userId: viewer.claims.sub, uoaIdentity: viewer.claims.uoaIdentity })
      assert.ok(card)
      const presented = await presentAgentCard(seed.original.prisma, card, viewer.claims.sub)
      assert.equal(presented?.action, 'none')
      assert.equal(presented?.blocks.some((block) => block.type === 'input'), false)
    })
    const response = await press(seed.original.prisma, { ...seed, userId: viewer.claims.sub }, async () => {},
      await secretsFor(prisma, seed), 'next-model', viewer)
    assert.equal(response.statusCode, 403, response.body)
    assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: seed.agentId } })).model, 'retired-model')
  })
})
