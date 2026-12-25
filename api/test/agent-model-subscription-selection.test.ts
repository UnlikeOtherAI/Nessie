import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { FastifyReply } from 'fastify'
import { PrismaClient } from '@prisma/client'

import {
  AGENT_MODEL_SELECTION_ERROR_CODES,
  AgentModelSelectionError,
  assertAgentModelSelection,
  listSubscriptionModelOptions,
} from '@nessie/team-admin'
import { createInMemorySubscriptionSecretStore, requireSubscriptionAdapter,
  recordSubscriptionModelRestriction } from '@nessie/model-subscriptions'
import { UpdateAgentBodySchema } from '../src/contracts/agents.js'
import { sendAgentModelSelectionError } from '../src/routes/agent-route-errors.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

/**
 * Moving an agent between two personal model subscriptions.
 *
 * Every assertion here is a step on the path that produced a 500
 * "An unexpected error occurred" in the Agent Designer: the picker knew which
 * linked account each row spends, the save dropped it, the route substituted
 * the pointer the agent was *already* on, and the validator — correctly —
 * refused a GLM subscription id offered as a Kimi one. Nothing mapped that
 * refusal to a status, so it surfaced as an unexplained failure.
 */

const fakeReply = () => {
  const sent: { status?: number; body?: unknown } = {}
  const reply = {
    code(status: number) {
      sent.status = status
      return this
    },
    send(body: unknown) {
      sent.body = body
      return this
    },
  }
  return { reply: reply as unknown as FastifyReply, sent }
}

test('a subscription refusal is a 400 carrying its own code and message', () => {
  const { reply, sent } = fakeReply()
  const handled = sendAgentModelSelectionError(
    reply,
    new AgentModelSelectionError(
      AGENT_MODEL_SELECTION_ERROR_CODES.NOT_LINKED,
      'That personal subscription is not linked to this account.',
    ),
  )

  assert.equal(handled, true)
  assert.equal(sent.status, 400)
  assert.deepEqual(sent.body, {
    error: {
      code: 'AGENT_MODEL_SUBSCRIPTION_NOT_LINKED',
      message: 'That personal subscription is not linked to this account.',
      field: undefined,
      details: undefined,
    },
  })
})

test('an unrelated failure is left to the caller rather than reported as a bad request', () => {
  const { reply, sent } = fakeReply()

  assert.equal(sendAgentModelSelectionError(reply, new Error('boom')), false)
  assert.equal(sent.status, undefined)
})

test('the update contract carries which linked account a model spends', () => {
  const id = randomUUID()
  const parsed = UpdateAgentBodySchema.safeParse({
    model: 'kimi-for-coding',
    modelSubscriptionId: id,
    provider: 'subscription/kimi',
  })

  assert.equal(parsed.success, true)
  assert.equal(parsed.success ? parsed.data.modelSubscriptionId : undefined, id)
  // A Ledger selection says so explicitly, which is what takes an agent off
  // whatever personal plan it was on.
  assert.equal(
    UpdateAgentBodySchema.safeParse({ modelSubscriptionId: null }).success,
    true,
  )
})

type Seed = {
  glmSubscriptionId: string
  kimiSubscriptionId: string
  organizationId: string
  userId: string
}

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const org = await prisma.organization.create({
    data: { name: `model-subscription ${randomUUID()}` },
  })
  const user = await prisma.user.create({
    data: {
      displayName: 'Owner',
      email: `model-subscription-${randomUUID()}@test.local`,
    },
  })
  await prisma.organizationMember.create({
    data: { organizationId: org.id, role: 'owner', userId: user.id },
  })
  const link = async (provider: 'glm' | 'kimi') =>
    (await prisma.modelSubscription.create({
      data: {
        accountLabel: provider,
        organizationId: org.id,
        provider,
        providerAccountId: `${provider}-${randomUUID()}`,
        userId: user.id,
      },
    })).id
  return {
    glmSubscriptionId: await link('glm'),
    kimiSubscriptionId: await link('kimi'),
    organizationId: org.id,
    userId: user.id,
  }
}

const cleanup = async (prisma: PrismaClient, value: Seed) => {
  await prisma.modelSubscription.deleteMany({
    where: { organizationId: value.organizationId },
  })
  await prisma.organizationMember.deleteMany({ where: { userId: value.userId } })
  await prisma.user.deleteMany({ where: { id: value.userId } })
  await prisma.organization.deleteMany({ where: { id: value.organizationId } })
}

const discoveryFixture = async (
  prisma: PrismaClient, subscriptionId: string, t: { after: (fn: () => void) => void },
) => {
  const store = createInMemorySubscriptionSecretStore()
  const name = `model-fixture-${randomUUID()}`
  await store.write({ name, bundle: { accessToken: 'test-only-key' } })
  await prisma.modelSubscriptionCredential.create({
    data: { subscriptionId, vaultSecretName: name, vaultReference: name },
  })
  const adapter = requireSubscriptionAdapter('kimi')
  const original = adapter.discoverModels
  adapter.discoverModels = async () => [
    { model: 'kimi-for-coding', displayName: 'kimi-for-coding', availability: 'listed' },
  ]
  t.after(() => { adapter.discoverModels = original })
  return store
}

// The catalogue config is never reached: a `subscription/<key>` pair is decided
// entirely against this person's own links.
const NO_LEDGER = { apiKey: undefined, baseUrl: undefined }

runDatabaseTest('moving an agent to another provider’s plan resolves that plan', async (t) => {
  const prisma = new PrismaClient()
  const value = await seed(prisma)
  t.after(async () => {
    await cleanup(prisma, value)
    await prisma.$disconnect()
  })

  const subscriptionSecrets = await discoveryFixture(prisma, value.kimiSubscriptionId, t)
  const selection = await assertAgentModelSelection(prisma, {
    subscriptionSecrets,
    actingUserId: value.userId,
    config: NO_LEDGER,
    model: 'kimi-for-coding',
    // What the route now sends for an agent leaving its GLM plan: no pointer
    // to inherit, because the stored one belonged to the previous provider.
    organizationId: value.organizationId,
    ownerUserId: value.userId,
    provider: 'subscription/kimi',
  })

  assert.equal(selection.modelSubscriptionId, value.kimiSubscriptionId)
})

runDatabaseTest('the pointer of another provider’s plan is refused, not guessed', async (t) => {
  const prisma = new PrismaClient()
  const value = await seed(prisma)
  t.after(async () => {
    await cleanup(prisma, value)
    await prisma.$disconnect()
  })

  // Exactly what the route used to hand the validator: the agent's stored GLM
  // subscription, carried forward across a switch to Kimi.
  await assert.rejects(
    assertAgentModelSelection(prisma, {
      actingUserId: value.userId,
      config: NO_LEDGER,
      model: 'kimi-for-coding',
      modelSubscriptionId: value.glmSubscriptionId,
      organizationId: value.organizationId,
      ownerUserId: value.userId,
      provider: 'subscription/kimi',
    }),
    (error: unknown) =>
      error instanceof AgentModelSelectionError
      && error.code === AGENT_MODEL_SELECTION_ERROR_CODES.NOT_LINKED,
  )
})

runDatabaseTest('an explicit pointer picks between two accounts at one provider', async (t) => {
  const prisma = new PrismaClient()
  const value = await seed(prisma)
  const second = await prisma.modelSubscription.create({
    data: {
      accountLabel: 'kimi-second',
      organizationId: value.organizationId,
      provider: 'kimi',
      providerAccountId: `kimi-${randomUUID()}`,
      userId: value.userId,
    },
  })
  t.after(async () => {
    await cleanup(prisma, value)
    await prisma.$disconnect()
  })

  const subscriptionSecrets = await discoveryFixture(prisma, second.id, t)
  const selection = await assertAgentModelSelection(prisma, {
    subscriptionSecrets,
    actingUserId: value.userId,
    config: NO_LEDGER,
    model: 'kimi-for-coding',
    modelSubscriptionId: second.id,
    organizationId: value.organizationId,
    ownerUserId: value.userId,
    provider: 'subscription/kimi',
  })
  assert.equal(selection.modelSubscriptionId, second.id)

  // Without one the two accounts are indistinguishable, and guessing would
  // spend the wrong plan — which is why the picker must send the pointer.
  await assert.rejects(
    assertAgentModelSelection(prisma, {
      actingUserId: value.userId,
      config: NO_LEDGER,
      model: 'kimi-for-coding',
      organizationId: value.organizationId,
      ownerUserId: value.userId,
      provider: 'subscription/kimi',
    }),
    (error: unknown) =>
      error instanceof AgentModelSelectionError
      && error.code === AGENT_MODEL_SELECTION_ERROR_CODES.NOT_LINKED,
  )
})


runDatabaseTest('live model selection shares account discovery and rejects only a denied model', async (t) => {
  const prisma = new PrismaClient()
  const value = await seed(prisma)
  const store = createInMemorySubscriptionSecretStore()
  const secretName = `test-only-${randomUUID()}`
  await store.write({ name: secretName, bundle: { accessToken: 'test-only-key' } })
  await prisma.modelSubscriptionCredential.create({ data: {
    subscriptionId: value.kimiSubscriptionId, vaultSecretName: secretName, vaultReference: secretName,
  } })
  const adapter = requireSubscriptionAdapter('kimi')
  const original = adapter.discoverModels
  adapter.discoverModels = async () => [
    { model: 'k3', displayName: 'K3', contextWindowTokens: 1048576, availability: 'listed' },
    { model: 'kimi-for-coding', displayName: 'Kimi for Coding', availability: 'listed' },
  ]
  t.after(async () => { adapter.discoverModels = original; await cleanup(prisma, value); await prisma.$disconnect() })
  const input = { actingUserId: value.userId, ownerUserId: value.userId,
    organizationId: value.organizationId, config: NO_LEDGER, subscriptionSecrets: store,
    modelSubscriptionId: value.kimiSubscriptionId, provider: 'subscription/kimi', model: 'k3' }
  assert.equal((await assertAgentModelSelection(prisma, input)).modelSubscriptionId, value.kimiSubscriptionId)
  const subscription = await prisma.modelSubscription.findUniqueOrThrow({ where: { id: value.kimiSubscriptionId } })
  await recordSubscriptionModelRestriction({ prisma, secretStore: store }, {
    subscriptionId: value.kimiSubscriptionId, epoch: subscription.credentialEpoch, model: 'k3',
  })
  await assert.rejects(assertAgentModelSelection(prisma, input), AgentModelSelectionError)
  assert.equal((await assertAgentModelSelection(prisma, { ...input, model: 'kimi-for-coding' })).modelSubscriptionId,
    value.kimiSubscriptionId)
  assert.equal((await prisma.modelSubscription.findUniqueOrThrow({ where: { id: value.kimiSubscriptionId } })).status,
    'active')
  await assert.rejects(assertAgentModelSelection(prisma, { ...input, actingUserId: randomUUID() }),
    AgentModelSelectionError)
})

runDatabaseTest('picker keeps account order across batches when one plan is unavailable', async t => {
  const prisma = new PrismaClient()
  const value = await seed(prisma)
  t.after(async () => {
    await cleanup(prisma, value)
    await prisma.$disconnect()
  })
  const subscriptionSecrets = await discoveryFixture(prisma, value.kimiSubscriptionId, t)
  const expected = [[value.kimiSubscriptionId, 'kimi']]
  for (let i = 1; i <= 5; i++) {
    const accountLabel = 'account-' + i
    const account = await prisma.modelSubscription.create({ data: {
      accountLabel, organizationId: value.organizationId, userId: value.userId, provider: 'kimi',
      providerAccountId: randomUUID(), createdAt: new Date(Date.now() + i * 1000),
    } })
    const name = 'picker-' + randomUUID()
    await subscriptionSecrets.write({ name, bundle: { accessToken: randomUUID() } })
    await prisma.modelSubscriptionCredential.create({
      data: { subscriptionId: account.id, vaultSecretName: name, vaultReference: name },
    })
    expected.push([account.id, accountLabel])
  }
  // The GLM plan has no discovery fixture. It must not hide the working plans.
  const input = { organizationId: value.organizationId, userId: value.userId, subscriptionSecrets }
  const options = await listSubscriptionModelOptions(prisma, input)
  assert.deepEqual(options.map(row => [row.modelSubscriptionId, row.accountLabel]), expected)
  assert.deepEqual(await listSubscriptionModelOptions(prisma, { ...input, cachedOnly: true }), options)
})
