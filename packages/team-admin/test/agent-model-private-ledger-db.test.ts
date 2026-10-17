import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { assignAgentModelFunding } from '../src/agent-model-funding.js'
import { createLocalPrincipals } from './local-principal-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const catalogue = [
  { id: 'glm-5.2', service: { id: 'alibaba', name: 'Alibaba Cloud Model Studio' } },
  { id: 'deepseek-flash', service: { id: 'deepseek', name: 'DeepSeek' } },
  { id: 'mistral-small', service: { id: 'mistral', name: 'Mistral' } },
].map((entry) => ({ ...entry, kind: 'service', endpoints: ['chat/completions'] }))

dbTest('a built-in takes a private Ledger choice only from what the organisation and the team allow', async (t) => {
  const uoa = { domain: process.env.UOA_DOMAIN, config: process.env.UOA_CONFIG_URL }
  delete process.env.UOA_DOMAIN
  delete process.env.UOA_CONFIG_URL
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ data: catalogue }), {
    headers: { 'content-type': 'application/json' }, status: 200,
  }))
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `private-ledger-${randomUUID()}` } })
  const user = await prisma.user.create({ data: {
    email: `private-ledger-${randomUUID()}@test.local`, displayName: 'Private ledger person',
  } })
  await createLocalPrincipals(prisma, org.id, [user.id])
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'member' } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Private ledger' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Private ledger team' } })
  const builtIn = await prisma.agent.create({ data: { organizationId: null, systemManaged: true, name: 'Built-in' } })
  const ordinary = await prisma.agent.create({ data: {
    organizationId: org.id, ownerUserId: user.id, teamId: team.id, name: 'Ordinary',
  } })
  t.after(async () => {
    if (uoa.domain !== undefined) process.env.UOA_DOMAIN = uoa.domain
    if (uoa.config !== undefined) process.env.UOA_CONFIG_URL = uoa.config
    await prisma.agent.deleteMany({ where: { id: { in: [builtIn.id, ordinary.id] } } })
    await prisma.organizationMember.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  // The organisation switches DeepSeek Flash off; the team narrows further by Mistral Small.
  const provider = await prisma.inferenceProvider.create({ data: {
    organizationId: org.id, providerKey: 'deepseek', connectorKind: 'compiled', displayName: 'DeepSeek',
    createdByActorId: user.id, updatedByActorId: user.id,
  } })
  await prisma.inferenceModel.create({ data: {
    organizationId: org.id, providerId: provider.id, model: 'deepseek-flash', enabled: false,
    createdByActorId: user.id, updatedByActorId: user.id,
  } })
  const teamOff = (model: string, providerKey: string) => prisma.teamInferenceModelAvailability.create({ data: {
    teamId: team.id, provider: providerKey, model, enabled: false,
    createdByActorId: user.id, updatedByActorId: user.id,
  } })
  await teamOff('mistral-small', 'mistral')

  const actor = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
    tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() },
  })
  const choose = (agentId: string, expectedVersion: string | null,
    selection: { provider: string; model: string; subscriptionId?: string } | null) =>
    assignAgentModelFunding(prisma, { actor, agentId, expectedVersion, selection, teamId: team.id,
      config: { apiKey: 'test-only-key', baseUrl: 'https://ledger.unlikeotherai.com/v1' } })
  const readChoice = () => prisma.modelSubscriptionAgentGrant.findUnique({ where: {
    organizationId_agentId_scopeUserId: { organizationId: org.id, agentId: builtIn.id, scopeUserId: user.id },
  } })

  await assert.rejects(choose(builtIn.id, null, { provider: 'deepseek', model: 'deepseek-flash' }),
    /switched off for this organisation/)
  await assert.rejects(choose(builtIn.id, null, { provider: 'mistral', model: 'mistral-small' }),
    /switched off for this team/)
  await assert.rejects(choose(builtIn.id, null, { provider: 'alibaba', model: 'not-offered' }),
    /available Ledger models|not available/i)
  await assert.rejects(choose(ordinary.id, null, { provider: 'alibaba', model: 'glm-5.2' }),
    /Only a built-in agent/)
  await assert.rejects(choose(builtIn.id, null, { provider: 'subscription/kimi', model: 'kimi-for-coding' }),
    /which of your AI plans/)
  assert.equal(await readChoice(), null)

  await choose(builtIn.id, null, { provider: 'alibaba', model: 'glm-5.2' })
  const chosen = await readChoice()
  assert.deepEqual({ provider: chosen?.provider, model: chosen?.model, subscriptionId: chosen?.subscriptionId,
    supplierUserId: chosen?.supplierUserId }, { provider: 'alibaba', model: 'glm-5.2', subscriptionId: null,
    supplierUserId: user.id })
  assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: builtIn.id } })).model, null,
    'a private choice never edits the shared built-in')

  // Switching the pair off later does not refuse keeping it; moving onto another switched-off pair is refused.
  await teamOff('glm-5.2', 'alibaba')
  await choose(builtIn.id, chosen!.version, { provider: 'alibaba', model: 'glm-5.2' })
  const kept = await readChoice()
  await assert.rejects(choose(builtIn.id, kept!.version, { provider: 'mistral', model: 'mistral-small' }),
    /switched off for this team/)

  await choose(builtIn.id, kept!.version, null)
  assert.equal(await readChoice(), null, 'returning to the shared model clears the private choice')

  await assert.rejects(prisma.modelSubscriptionAgentGrant.create({ data: {
    organizationId: org.id, agentId: ordinary.id, scopeUserId: '', supplierUserId: user.id,
    provider: 'alibaba', model: 'glm-5.2',
  } }), /ledger_private_check|check constraint/i, 'an agent-wide grant always names a plan')
})
