import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { assertAgentModelFunding, createInMemorySubscriptionSecretStore, requireSubscriptionAdapter } from '@nessie/model-subscriptions'
import { assignAgentModelFunding } from '../src/agent-model-funding.js'
import { updateAgentRecord } from '../src/agent-update.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('team agents refuse personal funding while private choices stay versioned and isolated', async (t) => {
  const uoa = { domain: process.env.UOA_DOMAIN, config: process.env.UOA_CONFIG_URL }
  delete process.env.UOA_DOMAIN
  delete process.env.UOA_CONFIG_URL
  t.after(() => {
    if (uoa.domain !== undefined) process.env.UOA_DOMAIN = uoa.domain
    if (uoa.config !== undefined) process.env.UOA_CONFIG_URL = uoa.config
  })
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `funding-${randomUUID()}` } })
  const users = await Promise.all([0, 1, 2].map(async (index) => {
    const user = await prisma.user.create({ data: { email: `funding-${randomUUID()}@test.local`, displayName: `Person ${index}` } })
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'member' } })
    return user
  }))
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Grant project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Grant team' } })
  const channel = await prisma.channel.create({ data: { organizationId: org.id, projectId: project.id,
    teamId: team.id, slug: 'grant-test', label: 'Grant test', visibility: 'public' } })
  const store = createInMemorySubscriptionSecretStore()
  const subscriptions = await Promise.all(users.map(async (user) => {
    const sub = await prisma.modelSubscription.create({ data: {
      organizationId: org.id, userId: user.id, provider: 'kimi', providerAccountId: randomUUID(),
    } })
    await store.write({ name: sub.id, bundle: { accessToken: 'test-only-key' } })
    await prisma.modelSubscriptionCredential.create({ data: {
      subscriptionId: sub.id, vaultReference: sub.id, vaultSecretName: sub.id,
    } })
    return sub
  }))
  const adapter = requireSubscriptionAdapter('kimi')
  const discover = adapter.discoverModels
  adapter.discoverModels = async () => [{ model: 'kimi-for-coding', displayName: 'Kimi', availability: 'listed' }]
  t.after(async () => {
    adapter.discoverModels = discover
    await prisma.agent.deleteMany({ where: { id: { in: agents.map((agent) => agent.id) } } })
    await prisma.channel.delete({ where: { id: channel.id } })
    await prisma.modelSubscription.deleteMany({ where: { organizationId: org.id } })
    await prisma.organizationMember.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } })
    await prisma.$disconnect()
  })
  const agents = await Promise.all([
    prisma.agent.create({ data: { organizationId: org.id, ownerUserId: users[0]!.id, teamId: team.id, name: 'Shared' } }),
    prisma.agent.create({ data: { organizationId: org.id, ownerUserId: users[0]!.id, teamId: team.id, visibility: 'private', name: 'Private' } }),
    prisma.agent.create({ data: { organizationId: null, systemManaged: true, name: 'Built-in' } }),
    prisma.agent.create({ data: { organizationId: org.id, ownerUserId: users[0]!.id, teamId: team.id, name: 'Other shared' } }),
  ])
  await prisma.agentBinding.createMany({ data: [agents[0]!, agents[3]!].map((agent) => ({
    agentId: agent.id, channelId: channel.id,
  })) })
  const actor = (index: number) => AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: users[index]!.id, roles: ['member'] },
    tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() },
  })
  const assign = (index: number, agentId: string, version: string | null, subscriptionIndex = index) =>
    assignAgentModelFunding(prisma, { actor: actor(index), agentId, expectedVersion: version,
      config: {}, subscriptionSecrets: store, teamId: team.id,
      selection: { subscriptionId: subscriptions[subscriptionIndex]!.id, provider: 'subscription/kimi', model: 'kimi-for-coding' } })
  const standing = (userId: string) => () => resolveLiveEntitlementDecision(prisma, { organizationId: org.id, userId })
  const readGrant = (agentId: string, scopeUserId = '') => prisma.modelSubscriptionAgentGrant.findUniqueOrThrow({
    where: { organizationId_agentId_scopeUserId: { organizationId: org.id, agentId, scopeUserId } },
  })
  const shared = agents[0]!.id
  const privateId = agents[1]!.id
  for (const person of [0, 1]) await assert.rejects(assign(person, shared, null), /private agent/)
  await assert.rejects(assign(1, privateId, null), /not available/)
  await assert.rejects(assign(0, privateId, null, 1), /not linked/)
  await assert.rejects(updateAgentRecord(prisma, shared, { organizationId: org.id, userId: users[0]!.id }, {
    organizationId: org.id, model: 'kimi-for-coding', provider: 'subscription/kimi',
    modelSubscriptionId: subscriptions[0]!.id,
  }), /private agent/)
  await prisma.agent.update({ where: { id: agents[3]!.id }, data: { ownerUserId: null } })
  await assert.rejects(assign(1, agents[3]!.id, null), /private agent/)
  assert.equal(await prisma.modelSubscriptionAgentGrant.count({ where: { agentId: shared } }), 0)

  await assign(0, privateId, null)
  const first = await readGrant(privateId)
  const pin = { agentId: privateId, version: first.version, privateUserId: null,
    provider: 'subscription/kimi', model: 'kimi-for-coding' }
  const grant = { organizationId: org.id, subscriptionId: subscriptions[0]!.id,
    ownerUserId: users[0]!.id, ownerAuthority: standing(users[0]!.id), pin }
  await assertAgentModelFunding(prisma, grant)
  await assert.rejects(assertAgentModelFunding(prisma, { ...grant,
    ownerAuthority: async () => ({ status: 'denied' }) }),
    (error: Error & { code?: string }) => error.code === 'MODEL_SUBSCRIPTION_OWNER_INACTIVE')
  const race = await Promise.allSettled([assign(0, privateId, first.version), assign(0, privateId, first.version)])
  assert.equal(race.filter(result => result.status === 'fulfilled').length, 1)
  await assert.rejects(assign(0, privateId, first.version), /changed/)
  await assert.rejects(assertAgentModelFunding(prisma, grant), /revoked/)
  await prisma.agent.update({ where: { id: privateId }, data: { visibility: 'team' } })
  assert.equal(await prisma.modelSubscriptionAgentGrant.count({ where: { agentId: privateId } }), 0)
  assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: privateId } })).modelSubscriptionId, null)
  await assign(1, agents[2]!.id, null)
  await assign(2, agents[2]!.id, null)
  assert.equal(await prisma.modelSubscriptionAgentGrant.count({ where: { agentId: agents[2]!.id } }), 2)
  assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: agents[2]!.id } })).modelSubscriptionId, null)
  const own = await readGrant(agents[2]!.id, users[1]!.id)
  await assert.rejects(assertAgentModelFunding(prisma, { organizationId: org.id,
    subscriptionId: own.subscriptionId!, ownerUserId: own.supplierUserId, ownerAuthority: standing(own.supplierUserId),
    pin: { ...pin, agentId: agents[2]!.id, version: own.version, privateUserId: users[2]!.id } }), /revoked/)
  await assert.rejects(assertAgentModelFunding(prisma, { organizationId: org.id,
    subscriptionId: own.subscriptionId!, ownerUserId: own.supplierUserId, ownerAuthority: standing(own.supplierUserId),
    pin: { ...pin, agentId: agents[2]!.id, version: own.version, privateUserId: null } }), /revoked/)
})
