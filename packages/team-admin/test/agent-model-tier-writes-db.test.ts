import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  AGENT_MODEL_TIER_ERROR_CODES,
  AuthorizedActionContextSchema,
  MODEL_LEVEL_ACCESS_SETTING_KEY,
  MODEL_RESIDENCY_SETTING_KEY,
} from '@nessie/schemas'

import { createAgentRecord } from '../src/agent-create.js'
import { assignAgentModelFunding } from '../src/agent-model-funding.js'
import { AgentModelSelectionError, assertAgentModelSelection } from '../src/agent-model-selection.js'
import { updateAgentRecord } from '../src/agent-update.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * No Ledger key: the catalogue is unreadable, so nothing is dropped for it.
 * The built-in plan has no ladder anywhere, so each place offers the
 * deployment's model as Medium where its host is admitted: Claude on Amazon
 * Bedrock's EU service, which European Union only and Anywhere admit and
 * United States only does not. Medium runs at Standard `medium`, so Quick is
 * offered there and Deep is not.
 */
const config = { apiKey: undefined, baseUrl: undefined, modelName: 'claude-opus-5-5',
  provider: 'openai-compatible' as const, serviceId: 'bedrock-eu' } as never

const refusedWith = (code: string) => (error: unknown) =>
  error instanceof AgentModelSelectionError && error.code === code

dbTest('the organisation lane stores a tier and never a pair; the refusals and the unchanged pass', async (t) => {
  const prisma = new PrismaClient()
  const owner = await prisma.user.create({ data: { email: `tiers-${randomUUID()}@test.local`, displayName: 'Owner' } })
  const [eu, anywhere] = await Promise.all(['eu', 'us'].map(async (name) => {
    const org = await prisma.organization.create({ data: { name: `tiers-${name}-${randomUUID()}` } })
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: owner.id, role: 'member' } })
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Tier project' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Tier team' } })
    return { org, team }
  }))
  await prisma.scopedSetting.createMany({ data: [
    { organizationId: eu!.org.id, scope: 'organization', key: MODEL_RESIDENCY_SETTING_KEY, value: 'eu',
      updatedByUserId: owner.id },
    { organizationId: anywhere!.org.id, scope: 'organization', key: MODEL_RESIDENCY_SETTING_KEY, value: 'us',
      updatedByUserId: owner.id },
  ] })
  t.after(async () => {
    await prisma.teamMember.deleteMany({ where: { userId: owner.id } })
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

  // A tier the place offers is the organisation lane, at Standard thinking unless asked.
  assert.deepEqual(await check({ modelTier: 'medium' }), { modelSubscriptionId: null, modelTier: 'medium', thinking: null })
  // A tier the place does not offer is refused, even though a neighbour would run.
  await assert.rejects(check({ modelTier: 'high' }), refusedWith(AGENT_MODEL_TIER_ERROR_CODES.TIER_UNAVAILABLE))
  // A named organisation-paid pair is refused, at the validator and at the writer.
  await assert.rejects(check({ model: 'deepseek-flash', provider: 'deepseek' }),
    refusedWith(AGENT_MODEL_TIER_ERROR_CODES.TIER_REQUIRED))
  await assert.rejects(createAgentRecord(prisma, { ...place, model: 'deepseek-flash', name: 'Named', provider: 'deepseek',
    role: 'assistant' }), refusedWith(AGENT_MODEL_TIER_ERROR_CODES.TIER_REQUIRED))
  // Both at once is refused.
  await assert.rejects(check({ model: 'kimi-for-coding', modelTier: 'low', provider: 'subscription/kimi' }),
    refusedWith('AGENT_MODEL_SELECTION_CONFLICT'))
  // A place with no model refuses a new choice and passes an unchanged one.
  const elsewhere = { organizationId: anywhere!.org.id, teamId: anywhere!.team.id }
  await assert.rejects(check({ ...elsewhere, modelTier: 'low' }),
    refusedWith(AGENT_MODEL_TIER_ERROR_CODES.RESIDENCY_HAS_NO_MODEL))
  assert.equal((await check({ ...elsewhere, modelTier: 'low', previousTier: 'low' })).modelTier, 'low')

  // Thinking: one the level offers is kept; one it does not is refused; an unchanged one passes.
  assert.equal((await check({ modelTier: 'medium', thinking: 'quick' })).thinking, 'quick')
  await assert.rejects(check({ modelTier: 'medium', thinking: 'deep' }),
    refusedWith(AGENT_MODEL_TIER_ERROR_CODES.THINKING_UNAVAILABLE))
  assert.equal((await check({ previousThinking: 'deep', previousTier: 'medium' })).thinking, 'deep')
  assert.equal((await check({ previousThinking: 'deep', previousTier: 'medium', thinking: null })).thinking, null)

  // Admins only: a member is refused the level; an unchanged choice, an organisation admin and the
  // agent's team's own admin pass. Admins only never moves an agent already on it.
  await prisma.scopedSetting.create({ data: { organizationId: eu!.org.id, scope: 'organization',
    key: MODEL_LEVEL_ACCESS_SETTING_KEY, value: { medium: 'admins' }, updatedByUserId: owner.id } })
  await assert.rejects(check({ modelTier: 'medium' }), refusedWith(AGENT_MODEL_TIER_ERROR_CODES.TIER_ADMINS_ONLY))
  assert.equal((await check({ modelTier: 'medium', previousTier: 'medium' })).modelTier, 'medium')
  assert.equal((await check({ actingUserIsOrganizationAdmin: true, modelTier: 'medium' })).modelTier, 'medium')
  await prisma.teamMember.create({ data: { role: 'admin', teamId: eu!.team.id, userId: owner.id } })
  assert.equal((await check({ modelTier: 'medium' })).modelTier, 'medium')
  await prisma.teamMember.deleteMany({ where: { userId: owner.id } })
  // No one: not offered at all, even to an admin.
  await prisma.scopedSetting.updateMany({ where: { organizationId: eu!.org.id, key: MODEL_LEVEL_ACCESS_SETTING_KEY },
    data: { value: { medium: 'no_one' } } })
  await assert.rejects(check({ actingUserIsOrganizationAdmin: true, modelTier: 'medium' }),
    refusedWith(AGENT_MODEL_TIER_ERROR_CODES.TIER_UNAVAILABLE))
  await prisma.scopedSetting.deleteMany({ where: { organizationId: eu!.org.id, key: MODEL_LEVEL_ACCESS_SETTING_KEY } })

  // Create with a tier, or with neither: no pair either way.
  const tiered = await createAgentRecord(prisma, { ...place, modelTier: 'xhigh', name: 'Tiered', role: 'assistant',
    thinking: 'deep' })
  const plain = await createAgentRecord(prisma, { ...place, name: 'Plain', role: 'assistant' })
  const rowOf = (id: string) => prisma.agent.findUniqueOrThrow({ where: { id },
    select: { localInferenceBindingId: true, model: true, modelSubscriptionId: true, modelTier: true, provider: true } })
  assert.deepEqual(await rowOf(tiered.id), { localInferenceBindingId: null, model: null, modelSubscriptionId: null,
    modelTier: 'xhigh', provider: null })
  assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: tiered.id } })).thinking, 'deep')
  assert.equal((await rowOf(plain.id)).modelTier, 'medium')

  // A stale organisation-paid pair (an old replica wrote it) is nulled by the next write, a rename included.
  const actor = { organizationId: eu!.org.id, userId: owner.id }
  await prisma.agent.update({ where: { id: plain.id }, data: { model: 'deepseek-flash', provider: 'deepseek' } })
  await updateAgentRecord(prisma, plain.id, actor, { name: 'Renamed', organizationId: eu!.org.id })
  assert.deepEqual(await rowOf(plain.id), { localInferenceBindingId: null, model: null, modelSubscriptionId: null,
    modelTier: 'medium', provider: null })
  // A tier write moves the agent onto that tier; a named organisation pair is refused by the writer.
  await updateAgentRecord(prisma, plain.id, actor, { modelTier: 'low', organizationId: eu!.org.id, thinking: 'quick' })
  assert.equal((await rowOf(plain.id)).modelTier, 'low')
  assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: plain.id } })).thinking, 'quick')
  // A write that does not name Thinking leaves it; null puts the agent back on Standard.
  await updateAgentRecord(prisma, plain.id, actor, { name: 'Again', organizationId: eu!.org.id })
  assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: plain.id } })).thinking, 'quick')
  await updateAgentRecord(prisma, plain.id, actor, { organizationId: eu!.org.id, thinking: null })
  assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: plain.id } })).thinking, null)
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

  await assign(builtIn.id, { modelTier: 'medium' })
  const grant = await prisma.modelSubscriptionAgentGrant.findUniqueOrThrow({ where: {
    organizationId_agentId_scopeUserId: { organizationId: org.id, agentId: builtIn.id, scopeUserId: user.id },
  } })
  assert.equal(grant.modelTier, 'medium')
  assert.equal(grant.provider, null)
  assert.equal(grant.model, null)
  assert.equal(grant.subscriptionId, null)
  await assert.rejects(assign(builtIn.id, { model: 'deepseek-flash', provider: 'deepseek' }, grant.version),
    refusedWith(AGENT_MODEL_TIER_ERROR_CODES.TIER_REQUIRED))
  await assert.rejects(assign(shared.id, { modelTier: 'medium' }), /Only a built-in agent/)
  await assign(builtIn.id, null, grant.version)
  assert.equal(await prisma.modelSubscriptionAgentGrant.count({ where: { agentId: builtIn.id } }), 0)
})
