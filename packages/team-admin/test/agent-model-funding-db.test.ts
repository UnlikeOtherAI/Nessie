import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { assertAgentModelFunding, createInMemorySubscriptionSecretStore, requireSubscriptionAdapter } from '@nessie/model-subscriptions'
import { assignAgentModelFunding } from '../src/agent-model-funding.js'
import { assertAgentModelSelection } from '../src/agent-model-selection.js'
import { updateAgentRecord } from '../src/agent-update.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('shared grants authorize the supplier, permit replacement, forbid reuse and isolate built-in homes', async (t) => {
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
  await assign(1, agents[0]!.id, null)
  const first = await readGrant(agents[0]!.id)
  const pin = { agentId: agents[0]!.id, version: first.version, privateUserId: null,
    provider: 'subscription/kimi', model: 'kimi-for-coding' }
  await assertAgentModelFunding(prisma, { organizationId: org.id, subscriptionId: subscriptions[1]!.id,
    ownerUserId: users[1]!.id, ownerAuthority: standing(users[1]!.id), pin })
  assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: agents[0]!.id } })).ownerUserId, users[0]!.id)
  // The owner's standing is the caller's proof; a denial refuses without a reconnect remedy.
  await assert.rejects(assertAgentModelFunding(prisma, { organizationId: org.id, subscriptionId: subscriptions[1]!.id,
    ownerUserId: users[1]!.id, ownerAuthority: async () => ({ status: 'denied' }), pin }),
  (error: Error & { code?: string }) => error.code === 'MODEL_SUBSCRIPTION_OWNER_INACTIVE')
  await assert.rejects(assign(2, agents[3]!.id, null, 1), /not linked/)
  await assert.rejects(assign(1, agents[1]!.id, null), /not available/)
  await assert.rejects(assignAgentModelFunding(prisma, { actor: actor(2), agentId: agents[0]!.id,
    expectedVersion: first.version, selection: null, config: {}, teamId: team.id }), /Only its supplier/)
  // The agent owner can retain the exact supplier-funded selection during an unrelated edit.
  assert.equal((await assertAgentModelSelection(prisma, { agentId: agents[0]!.id, actingUserId: users[0]!.id,
    ownerUserId: users[0]!.id, organizationId: org.id, model: 'kimi-for-coding', provider: 'subscription/kimi',
    modelSubscriptionId: subscriptions[1]!.id, config: {} })).modelSubscriptionId, subscriptions[1]!.id)
  await assign(2, agents[0]!.id, first.version)
  await assert.rejects(assertAgentModelFunding(prisma, { organizationId: org.id,
    subscriptionId: subscriptions[1]!.id, ownerUserId: users[1]!.id,
    ownerAuthority: standing(users[1]!.id), pin }), /revoked/)
  await assert.rejects(assign(1, agents[0]!.id, first.version), /changed/)
  const current = await readGrant(agents[0]!.id)
  const competing = await Promise.allSettled([
    assign(1, agents[0]!.id, current.version), assign(2, agents[0]!.id, current.version),
  ])
  assert.equal(competing.filter((result) => result.status === 'fulfilled').length, 1)
  assert.equal(competing.filter((result) => result.status === 'rejected').length, 1)
  const winner = await readGrant(agents[0]!.id)
  const winnerPin = { ...pin, version: winner.version }
  await prisma.organizationMember.update({ where: {
    organizationId_userId: { organizationId: org.id, userId: winner.supplierUserId },
  }, data: { deactivatedAt: new Date() } })
  await assert.rejects(assertAgentModelFunding(prisma, { organizationId: org.id,
    subscriptionId: winner.subscriptionId!, ownerUserId: winner.supplierUserId,
    ownerAuthority: standing(winner.supplierUserId), pin: winnerPin }), /could not be confirmed/)
  await prisma.organizationMember.update({ where: {
    organizationId_userId: { organizationId: org.id, userId: winner.supplierUserId },
  }, data: { deactivatedAt: null } })
  await assignAgentModelFunding(prisma, { actor: actor(users.findIndex((user) => user.id === winner.supplierUserId)),
    agentId: agents[0]!.id, expectedVersion: winner.version, selection: null, config: {}, teamId: team.id })
  await assert.rejects(assertAgentModelFunding(prisma, { organizationId: org.id,
    subscriptionId: winner.subscriptionId!, ownerUserId: winner.supplierUserId,
    ownerAuthority: standing(winner.supplierUserId), pin: winnerPin }), /revoked/)
  const revokedAgent = await prisma.agent.findUniqueOrThrow({ where: { id: agents[0]!.id } })
  assert.equal(revokedAgent.modelSubscriptionId, null)
  assert.equal(revokedAgent.provider, 'subscription/kimi', 'revocation cannot silently move spending to Ledger')
  const replacement = await assertAgentModelSelection(prisma, { agentId: agents[0]!.id, actingUserId: users[1]!.id,
    ownerUserId: users[0]!.id, organizationId: org.id, model: 'kimi-for-coding', provider: 'subscription/kimi',
    modelSubscriptionId: subscriptions[1]!.id, config: {}, subscriptionSecrets: store })
  await prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: org.id, userId: users[1]!.id,
  } }, data: { role: 'admin' } })
  await updateAgentRecord(prisma, agents[0]!.id, { organizationId: org.id, userId: users[1]!.id }, {
    organizationId: org.id, model: 'kimi-for-coding', provider: 'subscription/kimi',
    modelSubscriptionId: replacement.modelSubscriptionId,
  })
  await prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: org.id, userId: users[1]!.id,
  } }, data: { role: 'member' } })
  assert.equal((await readGrant(agents[0]!.id)).supplierUserId, users[1]!.id)
  assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: agents[0]!.id } })).ownerUserId, users[0]!.id)
  await prisma.agent.update({ where: { id: agents[3]!.id }, data: { ownerUserId: null } })
  const selected = await assertAgentModelSelection(prisma, { agentId: agents[3]!.id, actingUserId: users[1]!.id,
    ownerUserId: null, organizationId: org.id, model: 'kimi-for-coding', provider: 'subscription/kimi',
    modelSubscriptionId: subscriptions[1]!.id, config: {}, subscriptionSecrets: store })
  await updateAgentRecord(prisma, agents[3]!.id, { organizationId: org.id, userId: users[1]!.id }, {
    organizationId: org.id, model: 'kimi-for-coding', provider: 'subscription/kimi',
    modelSubscriptionId: selected.modelSubscriptionId,
  })
  const teamOwnedGrant = await readGrant(agents[3]!.id)
  assert.equal(teamOwnedGrant.supplierUserId, users[1]!.id)
  assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: agents[3]!.id } })).ownerUserId, null)
  await assertAgentModelFunding(prisma, { organizationId: org.id, subscriptionId: subscriptions[1]!.id,
    ownerUserId: users[1]!.id,
    ownerAuthority: standing(users[1]!.id), pin: { ...pin, agentId: agents[3]!.id, version: teamOwnedGrant.version } })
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
