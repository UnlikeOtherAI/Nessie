import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { FileService, ModelClient } from '@nessie/runtime'
import type { RouteDeps } from '../src/routes/types.js'
import { registerAgentRoutes } from '../src/routes/agents.js'
import test from 'node:test'
import Fastify from 'fastify'
import { AuthorizedActionContextSchema, AgentModelOptionSchema } from '@nessie/schemas'
import { registerAgentModelCatalogRoutes } from '../src/routes/agent-model-catalog.js'
import { registerAgentModelFundingRoutes } from '../src/routes/agent-model-funding.js'
import { CreateAgentBodySchema } from '../src/contracts/agents.js'
import { AgentModelTeamQuerySchema } from '../src/routes/agent-model-team.js'
import { createExecutorAgentRecord } from '../src/services/executor-agent-create.js'
import { listLocalInferenceModelOptions } from '../src/services/local-inference-model-options.js'
import { executeKnowledgeEmbedJob } from '../../worker/src/control/knowledge-embed.js'
import { admitKnowledgeEmbeddingSourceInTransaction } from '@nessie/db'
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

dbTest('local built-in model funding stays inside the selected team', async t => {
  const f = await personalAdmissionFixture(t, 'agent-designer')
  const anchor = await f.prisma.project.create({ data: { organizationId: f.seed.organizationId,
    name: 'Other team anchor' } })
  const otherTeam = await f.prisma.team.create({ data: { projectId: anchor.id, name: 'Other team' } })
  await f.prisma.project.update({ where: { id: anchor.id }, data: { teamId: otherTeam.id } })
  const app = Fastify()
  const actor = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: f.owner.id },
    tenant: { organizationId: f.seed.organizationId, teamId: f.teamId },
    actionContext: { requestId: randomUUID() },
  })
  registerAgentModelFundingRoutes(app, {
    prisma: f.prisma, config: f.config, subscriptionSecrets: null, ledgerIdentity: null,
    requireActorContext: () => actor, isAgentAccessibleToActor: async () => true,
  })
  try {
    const response = await app.inject({ method: 'GET',
      url: `/api/agents/${f.seed.agentId}/model-funding?teamId=${otherTeam.id}` })
    assert.equal(response.statusCode, 404, response.body)
    assert.equal(await f.prisma.team.findFirst({ where: { id: otherTeam.id,
      project: { organizationId: f.seed.organizationId } }, select: { id: true } }) !== null, true,
    'the refused target is a real team in the same local organization')
  } finally { await app.close() }
})


dbTest('actual POST private executor creation reaches no paid catalogue, avatar or style model clients', async t => {
  const f = await personalAdmissionFixture(t), app = Fastify(), bytes = new Map<string, Buffer>()
  let createdId: string | undefined
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: f.owner.id },
    tenant: { organizationId: f.seed.organizationId, teamId: f.teamId, projectId: f.thread.channel.projectId },
    actionContext: { requestId: randomUUID() } })
  // Only local file I/O is substituted. Agent/home/binding and canonical core writers use the real DB.
  const files: Pick<FileService, 'store' | 'openStream' | 'delete'> = {
    store: async input => {
      const chunks: Buffer[] = []
      for await (const chunk of input.body) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      const value = Buffer.concat(chunks)
      const attachment = await f.prisma.attachment.create({ data: { organizationId: input.organizationId,
        uploaderId: input.uploaderId, filename: input.filename, mime: input.mime, kind: 'text',
        sizeBytes: value.byteLength, storageKey: randomUUID() } })
      bytes.set(attachment.id, value)
      return { attachment, bytesWritten: value.byteLength }
    },
    openStream: async (id, organizationId) => {
      const attachment = await f.prisma.attachment.findFirst({ where: { id, organizationId } })
      return attachment ? { attachment, stream: Readable.from([bytes.get(id) ?? Buffer.alloc(0)]) } : null
    },
    delete: async (id, organizationId) => {
      bytes.delete(id)
      return (await f.prisma.attachment.deleteMany({ where: { id, organizationId } })).count === 1
    },
  }
  const strictFiles = new Proxy(files, { get(target, property) {
    if (!Reflect.has(target, property)) throw new Error(`Unexpected file operation: ${String(property)}`)
    return Reflect.get(target, property)
  } }) as FileService
  const deps = { prisma: f.prisma, config: f.config, fileService: strictFiles,
    requireActorContext: () => actor, requireUserActor: () => true, requireOrgAdmin: () => false,
    createAgentVisibilityScope: () => ({ organizationId: f.seed.organizationId, userId: f.owner.id }),
    isAgentAccessibleToActor: async () => false,
    get ledgerIdentity() { throw new Error('Paid Ledger identity reached from private executor POST') },
    get subscriptionSecrets() { throw new Error('Paid subscription credential reached from private executor POST') },
    get sharedModelClient() { throw new Error('Avatar/style deployment model reached from private executor POST') },
  }
  // Other registered routes are not exercised; unsupported dependency access is refused explicitly.
  const strictDeps = new Proxy(deps, { get(target, property) {
    const optional = ['realtimeHub', 'knowledgeProvider', 'resolveLiveEntitlements', 'resolveDisclosureViewer']
    if (optional.includes(String(property))) {
      return undefined
    }
    if (!Reflect.has(target, property)) throw new Error(`Unexpected route dependency: ${String(property)}`)
    return Reflect.get(target, property)
  } }) as RouteDeps
  const failures: unknown[] = []
  try {
    registerAgentRoutes(app, strictDeps)
    const response = await app.inject({ method: 'POST', url: '/api/agents', payload: {
      name: 'Atomic private executor', visibility: 'private', systemPrompt: 'Private core instruction.',
      speakingStyle: 'Private style instruction.', executorModelSelection: {
        hostId: f.host.id, modelName: f.pin.modelName, manifestDigest: f.pin.modelDigest,
      },
    } })
    assert.equal(response.statusCode, 201, response.body)
    const created = response.json().data
    createdId = created.id
    assert.equal(created.provider, 'executor/chatgpt')
    assert.ok(created.homeChannelId)
    assert.ok(created.localInferenceBindingId)
    assert.equal((await f.prisma.agentLocalInferenceBinding.findUniqueOrThrow({
      where: { id: created.localInferenceBindingId } })).status, 'active')
    const core = await f.prisma.agentCoreDocument.findMany({ where: { agentId: created.id },
      include: { page: { include: { versions: true } } } })
    assert.equal(core.length, 2)
    for (const document of core) {
      assert.ok(document.page.versions.length > 0)
      assert.ok(document.page.versions.every(version => version.embeddingSource === 'omitted_private_source'))
    }
    // Delayed jobs retain original source after the mutable agent returns to a paid choice.
    await f.prisma.agent.update({ where: { id: created.id }, data: {
      provider: 'openai', model: 'paid-model', localInferenceBindingId: null,
    } })
    const refusedClient = new Proxy({}, { get() { throw new Error('Delayed private core reached model client') } })
    for (const document of core) for (const version of document.page.versions) {
      await executeKnowledgeEmbedJob({ prisma: f.prisma, modelClient: refusedClient as ModelClient }, {
        organizationId: f.seed.organizationId, pageId: document.page.id, versionId: version.id,
        origin: { actorType: 'user', actorId: f.owner.id, userId: f.owner.id, teamId: f.teamId,
          agentId: created.id, runId: f.pin.personalAuthority.runId, requestId: randomUUID() },
      })
      assert.equal(await f.prisma.$transaction(tx => admitKnowledgeEmbeddingSourceInTransaction(tx, {
        versionId: version.id, organizationId: f.seed.organizationId,
      })), false)
      await assert.rejects(f.prisma.knowledgePageVersion.update({ where: { id: version.id },
        data: { embeddingSource: 'deployment' } }))
    }
    assert.equal((await f.prisma.agentCoreDocumentMigration.findUniqueOrThrow({
      where: { agentId: created.id } })).documentCount, 2)
  } catch (error) { failures.push(error) }
  // Cleanup completes before the fixture's teardown hook; failures preserve the original assertions.
  try {
    await app.close()
    if (createdId) await f.prisma.$transaction(async tx => {
      await tx.agent.update({ where: { id: createdId }, data: { localInferenceBindingId: null } })
      await tx.agentLocalInferenceBinding.deleteMany({ where: { agentId: createdId } })
      await tx.channel.deleteMany({ where: { organizationId: f.seed.organizationId,
        dmKey: { contains: createdId } } })
      await tx.knowledgeSpace.deleteMany({ where: { organizationId: f.seed.organizationId,
        ownerAgentId: createdId } })
      await tx.agent.delete({ where: { id: createdId } })
    })
    await f.prisma.attachment.deleteMany({ where: { id: { in: [...bytes.keys()] } } })
  } catch (error) { failures.push(error) }
  if (failures.length === 1) throw failures[0]
  if (failures.length > 1) throw new AggregateError(failures, 'HTTP assertions and owned fixture cleanup failed')

})
