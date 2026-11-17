import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { LocalInferenceHostListSchema, ObservedLocalModelSchema } from '@nessie/schemas'
import { registerLocalInferenceRoutes } from '../src/routes/local-inference.js'
import { registerAgentActivityRoutes } from '../src/routes/agent-activity-routes.js'
import { projectAgentLocalInferenceAvailability, projectAgentLocalInferenceAvailabilities } from
  '../src/services/local-inference-availability.js'
import type { RouteDeps } from '../src/routes/types.js'
import { personalAdmissionFixture } from './fixtures/personal-inference-admission.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

for (const builtin of [undefined, 'personal_assistant', 'agent-designer'] as const) {
  dbTest(`actual ${builtin ?? 'private custom'} availability exposes own cloud source and computer`, async t => {
    const f = await personalAdmissionFixture(t, builtin)
    const input = { agentId: f.seed.agentId, organizationId: f.seed.organizationId,
      callerUserId: f.owner.id, selectedTeamId: f.teamId, config: f.config }
    const available = await projectAgentLocalInferenceAvailability(f.prisma, input)
    assert.equal(available.availability, 'online')
    assert.equal(available.reason, 'ready')
    assert.deepEqual(available.inference?.source, f.source)
    assert.equal(available.inference?.provider, 'executor/chatgpt')
    assert.equal(available.inference?.executorId, f.executorId)
    assert.equal(available.inference?.computerLabel, 'Admission parent')
    const page = await projectAgentLocalInferenceAvailabilities(f.prisma, { ...input, agentIds: [input.agentId] })
    assert.deepEqual([page[input.agentId]?.availability, page[input.agentId]?.reason, page[input.agentId]?.inference],
      [available.availability, available.reason, available.inference], 'the page uses the same personal source authority')
    assert.equal((await projectAgentLocalInferenceAvailability(f.prisma, {
      ...input, selectedTeamId: randomUUID(),
    })).inference, undefined)
    assert.equal((await projectAgentLocalInferenceAvailability(f.prisma, {
      ...input, callerUserId: randomUUID(),
    })).inference, undefined)
    await f.prisma.localInferenceResource.update({ where: { id: f.resource.id },
      data: { inferenceSource: { ...f.source, accountGeneration: 2 } } })
    const changed = await projectAgentLocalInferenceAvailability(f.prisma, input)
    assert.equal(changed.availability, 'offline')
    assert.equal(changed.reason, 'needs_reauthorization')
    const changedPage = await projectAgentLocalInferenceAvailabilities(f.prisma,
      { ...input, agentIds: [input.agentId] })
    assert.equal(changedPage[input.agentId]?.reason, changed.reason,
      'a page cannot revive a withdrawn account generation')
  })
}

dbTest('a saved Personal Assistant choice stands through a forced sign-out and a settings save', async t => {
  const f = await personalAdmissionFixture(t, 'personal_assistant')
  const input = { agentId: f.seed.agentId, organizationId: f.seed.organizationId,
    callerUserId: f.owner.id, selectedTeamId: f.teamId, config: f.config }
  assert.equal((await projectAgentLocalInferenceAvailability(f.prisma, input)).availability, 'online')
  // Ending the sign-in that saved it is not removing the choice; only its owner removes it.
  await f.prisma.user.update({ where: { id: f.owner.id }, data: { tokenVersion: { increment: 1 } } })
  await f.prisma.localInferencePolicyVersion.update({
    where: { organizationId: f.seed.organizationId }, data: { version: { increment: 1 } },
  })
  const standing = await projectAgentLocalInferenceAvailability(f.prisma, input)
  assert.equal(standing.availability, 'online')
  assert.equal(standing.reason, 'ready')
})

dbTest('own Personal Assistant availability is readable, while another person and team are denied', async t => {
  const f = await personalAdmissionFixture(t, 'personal_assistant')
  const binding = await f.prisma.agentBinding.create({ data: { agentId: f.seed.agentId,
    channelId: f.thread.channelId } })
  const app = Fastify()
  let userId = f.owner.id
  let teamId = f.teamId
  registerAgentActivityRoutes(app, {
    prisma: f.prisma,
    config: f.config,
    requireActorContext: () => ({ actor: { actorType: 'user', actorId: userId,
      roles: ['member'] }, tenant: { organizationId: f.seed.organizationId, teamId },
    actionContext: { requestId: 'personal-availability-read' } }),
    isAgentAccessibleToActor: async () => false,
  } as unknown as RouteDeps)
  const url = `/api/agents/${f.seed.agentId}/availability`
  try {
    const own = await app.inject({ method: 'GET', url })
    assert.equal(own.statusCode, 200, own.body)
    assert.equal(own.json().data.inference?.computerLabel, 'Admission parent')

    userId = randomUUID()
    const otherPerson = await app.inject({ method: 'GET', url })
    assert.equal(otherPerson.statusCode, 404)

    userId = f.owner.id
    teamId = randomUUID()
    const otherTeam = await app.inject({ method: 'GET', url })
    assert.equal(otherTeam.statusCode, 404)
  } finally {
    await app.close()
    await f.prisma.agentBinding.delete({ where: { id: binding.id } })
  }
})

dbTest('actual host list projects closed roles and excludes another team cloud profile', async t => {
  const f = await personalAdmissionFixture(t)
  const otherTeam = randomUUID(), otherProfile = randomUUID(), otherExecutor = randomUUID()
  const otherKey = generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' })
  const otherPublicKey = otherKey.toString('base64url')
  const otherFingerprint = `sha256:${createHash('sha256').update(otherKey).digest('hex')}`
  await f.prisma.executor.create({ data: { id: otherExecutor, organizationId: f.seed.organizationId,
    pairingOwnerUserId: f.owner.id, pairingTeamId: otherTeam, scopeKind: 'private', label: 'Other team parent' } })
  const delegation = await f.prisma.executorPersonalInferenceDelegation.create({ data: {
    ...f.pin.personalAuthority.principal, teamId: otherTeam, profileId: otherProfile, executorId: otherExecutor,
    publicKey: otherPublicKey, publicKeyFingerprint: otherFingerprint, parentConnectionEpoch: 1n,
    expiresAt: new Date(Date.now() + 60_000),
  } })
  const hidden = await f.prisma.localInferenceHost.create({ data: { organizationId: f.seed.organizationId,
    custodianUserId: f.owner.id, executorId: otherExecutor, transport: 'executor', role: 'chatgpt',
    personalProfileId: otherProfile, personalTeamId: otherTeam, personalDelegationId: delegation.id,
    publicKey: otherPublicKey, publicKeyFingerprint: otherFingerprint, displayLabel: 'Other team ChatGPT' } })
  const models = ObservedLocalModelSchema.array().parse(f.host.inventory)
  await f.prisma.localInferenceHost.update({ where: { id: f.host.id }, data: { inventory: [
    ...models, { ...models[0]!,
      name: 'chatgpt:other-team:model', inferenceSource: { ...f.source, profileId: otherProfile } },
  ] } })
  const weights = await f.prisma.localInferenceHost.create({ data: { organizationId: f.seed.organizationId,
    custodianUserId: f.owner.id, executorId: f.executorId, transport: 'executor',
    displayLabel: 'Owned local weights' } })
  const app = Fastify()
  registerLocalInferenceRoutes(app, { prisma: f.prisma, config: f.config, encryptionKeyRing: f.ring,
    requireActorContext: () => ({ actor: { actorType: 'user', actorId: f.owner.id },
      tenant: { organizationId: f.seed.organizationId, teamId: f.teamId }, actionContext: {} }),
    requireUserActor: () => true,
  } as unknown as RouteDeps)
  try {
    const response = await app.inject({ method: 'GET', url: '/api/local-inference/hosts' })
    assert.equal(response.statusCode, 200, response.body)
    const result = LocalInferenceHostListSchema.parse(response.json().data)
    assert.equal(result.chatgptAvailable, true)
    assert.equal(result.hosts.some(host => host.id === hidden.id), false)
    const cloud = result.hosts.find(host => host.id === f.host.id)
    assert.equal(cloud?.role, 'chatgpt')
    assert.equal(cloud?.personalTeamId, f.teamId)
    assert.equal(cloud?.personalProfileId, f.source.profileId)
    assert.equal(cloud?.models.length, 1)
    assert.equal(cloud?.models.some(model => model.inferenceSource?.kind === 'chatgpt'
      && model.inferenceSource.profileId === otherProfile), false)
    const local = result.hosts.find(host => host.id === weights.id)
    assert.equal(local?.role, 'local_weights')
    assert.equal(local?.personalProfileId, null)
    assert.equal(local?.personalTeamId, null)
    // The computer owns OAuth and provider requests, including when Nessie is hosted.
    const hosted = Fastify()
    registerLocalInferenceRoutes(hosted, { prisma: f.prisma, config: { ...f.config, mode: 'hosted' },
      encryptionKeyRing: f.ring, requireActorContext: () => ({ actor: { actorType: 'user', actorId: f.owner.id },
        tenant: { organizationId: f.seed.organizationId, teamId: f.teamId }, actionContext: {} }),
      requireUserActor: () => true,
    } as unknown as RouteDeps)
    try {
      const hostedList = await hosted.inject({ method: 'GET', url: '/api/local-inference/hosts' })
      assert.equal(LocalInferenceHostListSchema.parse(hostedList.json().data).chatgptAvailable, true)
    } finally {
      await hosted.close()
    }
  } finally {
    await app.close()
    await f.prisma.localInferenceHost.delete({ where: { id: hidden.id } })
    await f.prisma.executorPersonalInferenceDelegation.delete({ where: { id: delegation.id } })
    await f.prisma.executor.delete({ where: { id: otherExecutor } })
  }
})
