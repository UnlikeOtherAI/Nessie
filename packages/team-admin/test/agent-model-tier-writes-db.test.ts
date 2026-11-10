import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AGENT_MODEL_TIER_ERROR_CODES, AuthorizedActionContextSchema, MODEL_RESIDENCY_SETTING_KEY } from '@nessie/schemas'

import { createAgentRecord } from '../src/agent-create.js'
import { assignAgentModelFunding } from '../src/agent-model-funding.js'
import { AgentModelSelectionError, assertAgentModelSelection } from '../src/agent-model-selection.js'
import { updateAgentRecord } from '../src/agent-update.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * No Ledger key: the catalogue is unreadable, so the offers are exactly the
 * plan's ladder, and there is no deployment default. Under the built-in plan
 * the EU residency then offers every tier on Mistral and Anywhere offers none.
 */
const config = { apiKey: undefined, baseUrl: undefined, modelName: undefined, provider: 'ledger' as const,
  serviceId: undefined } as never

const refusedWith = (code: string) => (error: unknown) =>
  error instanceof AgentModelSelectionError && error.code === code

dbTest('the organisation lane stores a tier and never a pair; the three refusals and the unchanged pass', async (t) => {
  const prisma = new PrismaClient()
  const owner = await prisma.user.create({ data: { email: `tiers-${randomUUID()}@test.local`, displayName: 'Owner' } })
  const [eu, anywhere] = await Promise.all(['eu', 'anywhere'].map(async (name) => {
    const org = await prisma.organization.create({ data: { name: `tiers-${name}-${randomUUID()}` } })
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: owner.id, role: 'member' } })
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Tier project' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Tier team' } })
    return { org, team }
  }))
  await prisma.scopedSetting.create({ data: { organizationId: eu!.org.id, scope: 'organization',
    key: MODEL_RESIDENCY_SETTING_KEY, value: 'eu', updatedByUserId: owner.id } })
  t.after(async () => {
    for (const { org } of [eu!, anywhere!]) {
      await prisma.agent.deleteMany({ where: { organizationId: org.id } })
      await prisma.organizationMember.deleteMany({ where: { organizationId: org.id } })
      await prisma.organization.delete({ where: { id: org.id } })
    }
    await prisma.user.delete({ where: { id: owner.id } })
    await prisma.$disconnect()
  })
  const place = { organizationId: eu!.org.id, ownerUserId: owner.id, teamId: eu!.team.id }
  const check = (input: Partial<Parameters<typeof assertAgentModelSelection>[1]>) => assertAgentModelSelection(prisma, {
    actingUserId: owner.id, config, model: undefined, organizationId: eu!.org.id, provider: undefined,
    teamId: eu!.team.id, ...input,
  })

  // A tier the residency offers is the organisation lane.
  assert.deepEqual(await check({ modelTier: 'high' }), { modelSubscriptionId: null, modelTier: 'high' })
  // A named organisation-paid pair is refused, at the validator and at the writer.
  await assert.rejects(check({ model: 'deepseek-flash', provider: 'deepseek' }),
    refusedWith(AGENT_MODEL_TIER_ERROR_CODES.TIER_REQUIRED))
  await assert.rejects(createAgentRecord(prisma, { ...place, model: 'deepseek-flash', name: 'Named', provider: 'deepseek',
    role: 'assistant' }), refusedWith(AGENT_MODEL_TIER_ERROR_CODES.TIER_REQUIRED))
  // Both at once is refused.
  await assert.rejects(check({ model: 'kimi-for-coding', modelTier: 'low', provider: 'subscription/kimi' }),
    refusedWith('AGENT_MODEL_SELECTION_CONFLICT'))
  // A residency with no model refuses a new choice and passes an unchanged one.
  const elsewhere = { organizationId: anywhere!.org.id, teamId: anywhere!.team.id }
  await assert.rejects(check({ ...elsewhere, modelTier: 'low' }),
    refusedWith(AGENT_MODEL_TIER_ERROR_CODES.RESIDENCY_HAS_NO_MODEL))
  assert.equal((await check({ ...elsewhere, modelTier: 'low', previousTier: 'low' })).modelTier, 'low')

  // Create with a tier, or with neither: no pair either way.
  const tiered = await createAgentRecord(prisma, { ...place, modelTier: 'xhigh', name: 'Tiered', role: 'assistant' })
  const plain = await createAgentRecord(prisma, { ...place, name: 'Plain', role: 'assistant' })
  const rowOf = (id: string) => prisma.agent.findUniqueOrThrow({ where: { id },
    select: { localInferenceBindingId: true, model: true, modelSubscriptionId: true, modelTier: true, provider: true } })
  assert.deepEqual(await rowOf(tiered.id), { localInferenceBindingId: null, model: null, modelSubscriptionId: null,
    modelTier: 'xhigh', provider: null })
  assert.equal((await rowOf(plain.id)).modelTier, 'medium')

  // A stale organisation-paid pair (an old replica wrote it) is nulled by the next write, a rename included.
  const actor = { organizationId: eu!.org.id, userId: owner.id }
  await prisma.agent.update({ where: { id: plain.id }, data: { model: 'deepseek-flash', provider: 'deepseek' } })
  await updateAgentRecord(prisma, plain.id, actor, { name: 'Renamed', organizationId: eu!.org.id })
  assert.deepEqual(await rowOf(plain.id), { localInferenceBindingId: null, model: null, modelSubscriptionId: null,
    modelTier: 'medium', provider: null })
  // A tier write moves the agent onto that tier; a named organisation pair is refused by the writer.
  await updateAgentRecord(prisma, plain.id, actor, { modelTier: 'low', organizationId: eu!.org.id })
  assert.equal((await rowOf(plain.id)).modelTier, 'low')
  await assert.rejects(updateAgentRecord(prisma, plain.id, actor, { model: 'deepseek-flash',
    organizationId: eu!.org.id, provider: 'deepseek' }), refusedWith(AGENT_MODEL_TIER_ERROR_CODES.TIER_REQUIRED))
  await assert.rejects(updateAgentRecord(prisma, plain.id, actor, { model: 'kimi-for-coding', modelTier: 'low',
    organizationId: eu!.org.id, provider: 'subscription/kimi' }), refusedWith('AGENT_MODEL_SELECTION_CONFLICT'))
})

dbTest('a built-in takes a private tier choice; a named organisation pair or a tier on another agent is refused', async (t) => {
  const prisma = new PrismaClient()
  const user = await prisma.user.create({ data: { email: `tiers-${randomUUID()}@test.local`, displayName: 'Person' } })
  const org = await prisma.organization.create({ data: { name: `tiers-funding-${randomUUID()}` } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'member' } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Funding project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Funding team' } })
  await prisma.scopedSetting.create({ data: { organizationId: org.id, scope: 'organization',
    key: MODEL_RESIDENCY_SETTING_KEY, value: 'eu', updatedByUserId: user.id } })
  const builtIn = await prisma.agent.create({ data: { organizationId: null, systemManaged: true, name: 'Built-in' } })
  const shared = await prisma.agent.create({ data: { organizationId: org.id, ownerUserId: user.id, teamId: team.id,
    name: 'Shared' } })
  t.after(async () => {
    await prisma.agent.deleteMany({ where: { id: { in: [builtIn.id, shared.id] } } })
    await prisma.organizationMember.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const actor = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
    tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() },
  })
  const assign = (agentId: string, selection: Parameters<typeof assignAgentModelFunding>[1]['selection'],
    expectedVersion: string | null = null) =>
    assignAgentModelFunding(prisma, { actor, agentId, config, expectedVersion, selection, teamId: team.id })

  await assign(builtIn.id, { modelTier: 'high' })
  const grant = await prisma.modelSubscriptionAgentGrant.findUniqueOrThrow({ where: {
    organizationId_agentId_scopeUserId: { organizationId: org.id, agentId: builtIn.id, scopeUserId: user.id },
  } })
  assert.equal(grant.modelTier, 'high')
  assert.equal(grant.provider, null)
  assert.equal(grant.model, null)
  assert.equal(grant.subscriptionId, null)
  await assert.rejects(assign(builtIn.id, { model: 'deepseek-flash', provider: 'deepseek' }, grant.version),
    refusedWith(AGENT_MODEL_TIER_ERROR_CODES.TIER_REQUIRED))
  await assert.rejects(assign(shared.id, { modelTier: 'high' }), /Only a built-in agent/)
  await assign(builtIn.id, null, grant.version)
  assert.equal(await prisma.modelSubscriptionAgentGrant.count({ where: { agentId: builtIn.id } }), 0)
})
