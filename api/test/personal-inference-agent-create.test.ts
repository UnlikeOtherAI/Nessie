import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { AuthorizedActionContextSchema, AgentModelOptionSchema } from '@nessie/schemas'
import { registerAgentModelCatalogRoutes } from '../src/routes/agent-model-catalog.js'
import { CreateAgentBodySchema } from '../src/contracts/agents.js'
import { AgentModelTeamQuerySchema } from '../src/routes/agent-model-team.js'
import { createExecutorAgentRecord } from '../src/services/executor-agent-create.js'
import { listLocalInferenceModelOptions } from '../src/services/local-inference-model-options.js'
import { personalAdmissionFixture } from './fixtures/personal-inference-admission.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const selection = { hostId: randomUUID(), modelName: 'observed model', manifestDigest: 'a'.repeat(64) }

test('executor creation derives provider and forbids mixed paid or workspace selection', () => {
  const input = { name: 'Private agent', visibility: 'private', executorModelSelection: selection }
  assert.equal(CreateAgentBodySchema.safeParse(input).success, true)
  for (const change of [{ visibility: 'workspace' }, { provider: 'openai' }, { model: 'paid' },
    { modelSubscriptionId: randomUUID() }]) {
    assert.equal(CreateAgentBodySchema.safeParse({ ...input, ...change }).success, false)
  }
  assert.equal(AgentModelTeamQuerySchema.safeParse({ scope: 'private_create' }).success, true)
  assert.equal(AgentModelTeamQuerySchema.safeParse({ scope: 'private_create', agentId: randomUUID() }).success, false)
})

dbTest('private draft lists exact own cloud model and creates home plus active binding atomically', async t => {
  const f = await personalAdmissionFixture(t)
  const models = await listLocalInferenceModelOptions(f.prisma, { config: f.config,
    organizationId: f.seed.organizationId, teamId: f.teamId, userId: f.owner.id, privateCreate: true })
  const observed = models.find(model => model.provider === 'executor/chatgpt')
  assert.ok(observed)
  assert.ok(observed.localManifestDigest)
  assert.deepEqual(observed.inferenceSource, f.source)
  const id = randomUUID()
  try {
    const created = await createExecutorAgentRecord(f.prisma, { id, name: 'Soukromý pomocník',
      role: 'assistant', visibility: 'private', ownerUserId: f.owner.id,
      organizationId: f.seed.organizationId, teamId: f.teamId }, {
      organizationId: f.seed.organizationId, teamId: f.teamId, userId: f.owner.id,
    }, { hostId: f.host.id, modelName: observed.model, manifestDigest: observed.localManifestDigest }, f.config)
    assert.equal(created.provider, 'executor/chatgpt')
    assert.equal(created.model, observed.model)
    assert.ok(created.homeChannelId)
    const stored = await f.prisma.agent.findUniqueOrThrow({ where: { id } })
    assert.equal(stored.modelSubscriptionId, null)
    assert.equal(stored.localInferenceBindingId, created.localInferenceBindingId)
    const binding = await f.prisma.agentLocalInferenceBinding.findUniqueOrThrow({
      where: { id: created.localInferenceBindingId! } })
    assert.equal(binding.status, 'active')
    assert.deepEqual(binding.inferenceSource, f.source)
    assert.deepEqual(binding.personalPrincipal, f.pin.personalAuthority.principal)
  } finally {
    await f.prisma.agent.updateMany({ where: { id }, data: { localInferenceBindingId: null } })
    await f.prisma.agentLocalInferenceBinding.deleteMany({ where: { agentId: id } })
    await f.prisma.channel.deleteMany({ where: { organizationId: f.seed.organizationId,
      dmKey: { contains: id } } })
    await f.prisma.agent.deleteMany({ where: { id } })
  }
})

dbTest('withdrawn source rolls back agent, private home and pending binding', async t => {
  const f = await personalAdmissionFixture(t), id = randomUUID()
  await f.prisma.localInferenceResource.update({ where: { id: f.resource.id },
    data: { inferenceSource: { ...f.source, consentRevision: 2 } } })
  await assert.rejects(createExecutorAgentRecord(f.prisma, { id, name: 'Failed private draft', role: 'assistant',
    visibility: 'private', ownerUserId: f.owner.id, organizationId: f.seed.organizationId, teamId: f.teamId }, {
    organizationId: f.seed.organizationId, teamId: f.teamId, userId: f.owner.id,
  }, { hostId: f.host.id, modelName: f.pin.modelName, manifestDigest: f.pin.modelDigest }, f.config))
  assert.equal(await f.prisma.agent.findUnique({ where: { id } }), null)
  assert.equal(await f.prisma.agentLocalInferenceBinding.count({ where: { agentId: id } }), 0)
  assert.equal(await f.prisma.channel.count({ where: { organizationId: f.seed.organizationId,
    dmKey: { contains: id } } }), 0)
})

dbTest('private draft HTTP catalogue never touches paid identity or subscription clients', async t => {
  const f = await personalAdmissionFixture(t), app = Fastify()
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: f.owner.id },
    tenant: { organizationId: f.seed.organizationId, teamId: f.teamId },
    actionContext: { requestId: randomUUID() } })
  registerAgentModelCatalogRoutes(app, { prisma: f.prisma, config: f.config,
    requireActorContext: () => actor, isAgentAccessibleToActor: async () => false,
    get ledgerIdentity() { throw new Error('Paid identity reached from personal draft') },
    get subscriptionSecrets() { throw new Error('Subscription client reached from personal draft') },
  })
  try {
    const response = await app.inject({ method: 'GET', url: '/api/agents/models?scope=private_create' })
    assert.equal(response.statusCode, 200, response.body)
    const models = AgentModelOptionSchema.array().parse(response.json().data)
    assert.equal(models.some(model => model.source === 'personal_plan'), true)
    assert.equal(models.some(model => model.source === 'ledger'), false)
  } finally { await app.close() }
})
