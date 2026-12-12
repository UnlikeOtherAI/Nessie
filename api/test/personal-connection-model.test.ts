import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import type { Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema, ObservedLocalModelSchema } from '@nessie/schemas'
import { readPersonalConnectionModel } from '@nessie/team-admin'
import { signLocalInferenceEnvelope, verifyLocalInferenceEnvelope } from '@nessie/local-inference-host'
import { authorizeLocalInferenceDaemon } from '../src/services/local-inference-daemon-auth.js'
import { recordLocalInferenceHeartbeat } from '../src/services/local-inference-daemon-messages.js'
import { selectPersonalConnectionModel } from '../src/services/personal-connection-model.js'
import { listLocalInferenceModelOptions } from '../src/services/local-inference-model-options.js'
import { prepareLocalInferenceBinding } from '../src/services/local-inference-bindings.js'
import { registerPersonalConnectionModelRoutes } from '../src/routes/personal-connection-model.js'
import type { RouteDeps } from '../src/routes/types.js'
import { personalAdmissionFixture } from './fixtures/personal-inference-admission.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const setup = async (t: Parameters<typeof personalAdmissionFixture>[0], builtin?: 'personal_assistant') => {
  const f = await personalAdmissionFixture(t, builtin)
  const sol = ObservedLocalModelSchema.array().parse(f.host.inventory)[0]!
  const terra = { ...sol, name: sol.name.replace('sol', 'terra'), displayName: 'GPT-6.1 Terra',
    providerModelId: 'gpt-6.1-terra', manifestDigest: 'c'.repeat(64), numCtxCap: 400_000, maxOutputTokens: 64_000 }
  const luna = { ...terra, name: sol.name.replace('sol', 'luna'), displayName: 'GPT-6.1 Luna',
    providerModelId: 'gpt-6.1-luna', manifestDigest: 'd'.repeat(64) }
  await f.prisma.localInferenceHost.update({ where: { id: f.host.id }, data: { inventory: [sol, terra, luna] } })
  const input = { organizationId: f.seed.organizationId, teamId: f.teamId, editorUserId: f.owner.id,
    hostId: f.host.id, config: f.config, expectedRevision: 0,
    modelName: terra.name, manifestDigest: terra.manifestDigest }
  const finish = () => f.prisma.run.update({ where: { id: f.pin.personalAuthority.runId }, data: { status: 'completed' } })
  const binding = () => f.prisma.agentLocalInferenceBinding.findUniqueOrThrow({ where: { id: f.binding.id } })
  const choice = () => readPersonalConnectionModel(f.prisma, { hostId: f.host.id,
    organizationId: f.seed.organizationId, ownerUserId: f.owner.id })
  return { ...f, sol, terra, luna, input, finish, binding, choice }
}

dbTest('a connection changes its private agents to the exact discovered model without rewriting run pins', async t => {
  const f = await setup(t)
  await assert.rejects(selectPersonalConnectionModel(f.prisma, f.input), { code: 'CONNECTION_BUSY' })
  assert.equal(await f.choice(), null)
  assert.equal((await f.binding()).revision, 1)
  await f.finish()
  const selected = await selectPersonalConnectionModel(f.prisma, f.input)
  assert.equal(selected.revision, 1)
  assert.deepEqual(selected.inferenceSource, f.source)
  const binding = await f.binding()
  assert.deepEqual([binding.modelName, binding.manifestDigest, binding.numCtx, binding.revision],
    [f.terra.name, f.terra.manifestDigest, f.terra.numCtxCap, 2])
  assert.equal((binding.capabilitySnapshot as { providerModelId: string }).providerModelId, 'gpt-6.1-terra')
  assert.deepEqual(binding.personalPrincipal, f.pin.personalAuthority.principal)
  assert.equal((await f.prisma.agent.findUniqueOrThrow({ where: { id: f.seed.agentId } })).model, f.terra.name)
  const originalRun = await f.prisma.run.findUniqueOrThrow({ where: { id: f.pin.personalAuthority.runId } })
  assert.deepEqual(originalRun.personalInferenceSnapshot, f.pin)
  const options = await listLocalInferenceModelOptions(f.prisma, { config: f.config,
    organizationId: f.seed.organizationId, teamId: f.teamId, userId: f.owner.id, privateCreate: true })
  assert.deepEqual(options.filter(option => option.provider === 'executor/chatgpt').map(option => option.model), [f.terra.name])
  await assert.rejects(prepareLocalInferenceBinding(f.prisma, { agentId: f.seed.agentId,
    config: f.config, editorUserId: f.owner.id, organizationId: f.seed.organizationId, selectedTeamId: f.teamId,
    hostId: f.host.id, modelName: f.sol.name, manifestDigest: f.sol.manifestDigest }), { code: 'MODEL_CONFLICT' })
})

dbTest('concurrent connection choices use a revision fence and change the binding only once', async t => {
  const f = await setup(t)
  await f.finish()
  let arrived = 0
  let release!: () => void
  const barrier = new Promise<void>(resolve => { release = resolve })
  const racing = new Proxy(f.prisma, { get(target, property) {
    if (property !== '$transaction') return Reflect.get(target, property)
    return async (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
      if (++arrived === 2) release()
      await barrier
      return target.$transaction(work)
    }
  } })
  const results = await Promise.allSettled([selectPersonalConnectionModel(racing, f.input),
    selectPersonalConnectionModel(racing, { ...f.input, modelName: f.luna.name, manifestDigest: f.luna.manifestDigest })])
  assert.equal(arrived, 2)
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  const refused = results.find(result => result.status === 'rejected')
  assert.ok(refused && refused.status === 'rejected')
  assert.equal(refused.reason.code, 'CHOICE_CONFLICT')
  assert.equal((await f.binding()).revision, 2)
  assert.equal((await f.choice())?.modelName, (await f.binding()).modelName)
})

dbTest('a private Personal Assistant choice updates only its owner overlay', async t => {
  const f = await setup(t, 'personal_assistant')
  await f.finish()
  await selectPersonalConnectionModel(f.prisma, f.input)
  const agent = await f.prisma.agent.findUniqueOrThrow({ where: { id: f.seed.agentId } })
  assert.equal(agent.model, null)
  const grant = await f.prisma.modelSubscriptionAgentGrant.findUniqueOrThrow({ where: {
    organizationId_agentId_scopeUserId: { organizationId: f.seed.organizationId,
      agentId: agent.id, scopeUserId: f.owner.id } } })
  assert.equal(grant.model, f.terra.name)
  assert.equal(grant.localInferenceBindingId, (await f.binding()).id)
})

dbTest('the HTTP control is owner and selected-team scoped, with no invented model or account substitution', async t => {
  const f = await setup(t)
  await f.finish()
  let actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: f.owner.id },
    tenant: { organizationId: f.seed.organizationId, teamId: f.teamId }, actionContext: { requestId: randomUUID() } })
  const app = Fastify()
  registerPersonalConnectionModelRoutes(app, { prisma: f.prisma, config: f.config,
    requireActorContext: () => actor, requireUserActor: () => true } as RouteDeps)
  t.after(() => app.close())
  const url = '/api/v1/inference/local/hosts/' + f.host.id + '/chatgpt-model'
  const payload = { expectedRevision: 0, modelName: f.terra.name, manifestDigest: f.terra.manifestDigest }
  for (const changed of [{ ...payload, modelName: 'invented-model' }, { ...payload, manifestDigest: 'e'.repeat(64) }]) {
    const response = await app.inject({ method: 'PUT', url, payload: changed })
    assert.equal(response.statusCode, 409, response.body)
    assert.equal(response.json().error.code, 'MODEL_CHANGED')
  }
  actor = { ...actor, tenant: { ...actor.tenant, teamId: randomUUID() } }
  assert.equal((await app.inject({ method: 'PUT', url, payload })).statusCode, 404)
  actor = { ...actor, tenant: { ...actor.tenant, teamId: f.teamId },
    actor: { actorType: 'user', actorId: randomUUID() } }
  assert.equal((await app.inject({ method: 'PUT', url, payload })).statusCode, 404)
  assert.equal(await f.choice(), null)
  assert.equal((await f.binding()).revision, 1)
})

dbTest('offline inventory and a replaced account generation cannot become a connection choice', async t => {
  const f = await setup(t)
  await f.finish()
  await f.prisma.localInferenceHost.update({ where: { id: f.host.id },
    data: { inventoryObservedAt: new Date(Date.now() - 61_000) } })
  await assert.rejects(selectPersonalConnectionModel(f.prisma, f.input), { code: 'MODEL_CHANGED' })
  await f.prisma.localInferenceHost.update({ where: { id: f.host.id }, data: { inventoryObservedAt: new Date() } })
  await f.prisma.localInferenceResource.update({ where: { id: f.resource.id },
    data: { inferenceSource: { ...f.source, accountGeneration: 2 } } })
  await assert.rejects(selectPersonalConnectionModel(f.prisma, f.input), { code: 'MODEL_CHANGED' })
  assert.equal(await f.choice(), null)
})


dbTest('the named account reaches Nessie only through its current signed heartbeat', async t => {
  const f = await setup(t)
  const heartbeat = { inventory: ObservedLocalModelSchema.array().parse(f.host.inventory), paused: false,
    displayLabel: 'ChatGPT OR Main' }
  const envelope = signLocalInferenceEnvelope({ body: heartbeat, machinePrivateKey: f.companion.privateKey,
    header: { purpose: 'heartbeat', hostId: f.host.id, organizationId: f.seed.organizationId,
      connectionEpoch: '1', executorConnectionEpoch: '1', protocolVersion: 1,
      sequence: 1, sentAt: new Date().toISOString() } })
  const daemon = await authorizeLocalInferenceDaemon(f.prisma, envelope, { config: f.config })
  assert.ok(daemon)
  assert.equal(verifyLocalInferenceEnvelope({ envelope, body: heartbeat, machinePublicKey: daemon.machinePublicKey }).ok, true)
  assert.equal(await recordLocalInferenceHeartbeat(f.prisma, { authorization: daemon,
    heartbeat, sequence: 1 }), 'recorded')
  assert.equal(await recordLocalInferenceHeartbeat(f.prisma, { authorization: daemon,
    heartbeat, sequence: 1 }), 'replay')
  assert.equal((await f.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: f.host.id } })).displayLabel,
    'ChatGPT OR Main')
  assert.equal(verifyLocalInferenceEnvelope({ envelope, machinePublicKey: daemon.machinePublicKey,
    body: { ...heartbeat, displayLabel: 'Unsigned replacement' } }).ok, false)
})
