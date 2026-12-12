import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { InferenceRoutingProfileRecordSchema } from '../src/contracts/inference-control-plane.js'
import { registerInferenceControlPlaneRoutes } from '../src/routes/inference-control-plane.js'

const databaseTest = process.env['DATABASE_URL'] ? test : test.skip

databaseTest('curated profiles publish an immutable revision on every owner or admin save', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `profile-revisions-${randomUUID()}` } })
  const foreign = await prisma.organization.create({ data: { name: `profile-foreign-${randomUUID()}` } })
  const ownerId = randomUUID()
  let context = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: ownerId, roles: ['owner'] },
    tenant: { organizationId: organization.id }, actionContext: { requestId: randomUUID() },
  })
  const app = Fastify()
  registerInferenceControlPlaneRoutes(app, {
    prisma,
    requireActorContext: () => context,
    requireOrgAdmin: (actor, reply) => {
      if ((actor.actor.roles ?? []).some((role) => role === 'owner' || role === 'admin')) return true
      void reply.code(403).send({ error: { code: 'OWNER_REQUIRED' } })
      return false
    },
  })
  const routeGraph = { stages: [{
    id: 'discovery', provider: 'openai', model: 'profile-test-model', role: 'executor', userVisible: true,
  }] }
  try {
    const createdResponse = await app.inject({ method: 'POST', url: '/api/v1/inference/routing-profiles', payload: {
      label: 'Quick discovery', enabled: true, mode: 'single', routeGraph,
      guidance: 'Prefer bounded evidence searches. Escalate uncertainty.', intendedUses: 'Documentation discovery',
      limitations: 'No image generation',
      latencyExpectation: 'A few seconds', dataHandling: 'Use the configured organization provider.',
    } })
    assert.equal(createdResponse.statusCode, 201, createdResponse.body)
    const created = InferenceRoutingProfileRecordSchema.parse(createdResponse.json().data)
    // Creating is publishing: an owner or admin wrote it, so nobody else approves it.
    assert.equal(created.lifecycleStatus, 'approved')
    assert(created.currentRevisionId)
    assert.equal('estimatedUnitCost' in createdResponse.json().data, false)
    const privateWrite = await app.inject({ method: 'PATCH',
      url: `/api/v1/inference/routing-profiles/${created.id}`,
      payload: { estimatedUnitCost: 0.25, costUnit: 'million input tokens' } })
    assert.equal(privateWrite.statusCode, 400)
    await prisma.inferenceRoutingProfile.update({ where: { id: created.id }, data: {
      costSource: 'historical private estimate', costUnit: 'million input tokens',
      estimatedUnitCost: 0.25, pricingCurrency: 'USD',
    } })
    const storedProjection = await app.inject({ method: 'GET',
      url: `/api/v1/inference/routing-profiles/${created.id}` })
    assert.equal(storedProjection.statusCode, 200)
    for (const field of ['costSource', 'costUnit', 'estimatedUnitCost', 'pricingCurrency']) {
      assert.equal(field in storedProjection.json().data, false, field)
    }
    const url = `/api/v1/inference/routing-profiles/${created.id}`
    // The estimate written beside the row is part of the snapshot, so the next
    // save publishes it as a revision of its own; saves after that change
    // nothing and must reuse it, however many arrive at once.
    const estimated = await app.inject({ method: 'PATCH', url, payload: { routeGraph } })
    assert.equal(estimated.statusCode, 200, estimated.body)
    const approved = InferenceRoutingProfileRecordSchema.parse(estimated.json().data)
    assert(approved.currentRevisionId)
    assert.notEqual(approved.currentRevisionId, created.currentRevisionId)
    const originalRevision = await prisma.inferenceRoutingProfileRevision.findUniqueOrThrow({
      where: { id: approved.currentRevisionId },
    })
    const resaves = await Promise.all([
      app.inject({ method: 'PATCH', url, payload: { routeGraph } }),
      app.inject({ method: 'PATCH', url, payload: { routeGraph } }),
    ])
    for (const resave of resaves) {
      assert.equal(resave.statusCode, 200, resave.body)
      assert.equal(InferenceRoutingProfileRecordSchema.parse(resave.json().data).currentRevisionId,
        approved.currentRevisionId)
    }
    assert.equal(await prisma.inferenceRoutingProfileRevision.count({ where: { profileId: created.id } }), 2,
      'resaving an unchanged profile must not publish duplicate revisions')
    const originalSnapshot = originalRevision.snapshot

    // The editor resends the same graph while changing guidance; the new
    // guidance publishes a revision of its own for future work.
    const editedResponse = await app.inject({ method: 'PATCH', url, payload: {
      routeGraph, guidance: 'Search in the source language and cite the evidence.',
    } })
    assert.equal(editedResponse.statusCode, 200, editedResponse.body)
    const edited = InferenceRoutingProfileRecordSchema.parse(editedResponse.json().data)
    assert.equal(edited.lifecycleStatus, 'approved')
    assert.notEqual(edited.currentRevisionId, approved.currentRevisionId)
    assert.deepEqual((await prisma.inferenceRoutingProfileRevision.findUniqueOrThrow({
      where: { id: approved.currentRevisionId },
    })).snapshot, originalSnapshot, 'published revisions used by running jobs must stay unchanged')

    const changedRoute = await app.inject({ method: 'PATCH', url, payload: {
      routeGraph: { stages: [{ ...routeGraph.stages[0], model: 'revised-profile-model' }] },
    } })
    assert.equal(changedRoute.statusCode, 200, changedRoute.body)
    const published = InferenceRoutingProfileRecordSchema.parse(changedRoute.json().data)
    assert.equal(published.lifecycleStatus, 'approved', 'a route change publishes without a second approval')
    assert.notEqual(published.currentRevisionId, edited.currentRevisionId)
    assert.equal(await prisma.inferenceRoutingProfileRevision.count({ where: { profileId: created.id } }), 4)

    // A profile saved as a draft before approval was retired publishes on its next save.
    await prisma.inferenceRoutingProfile.update({ where: { id: created.id }, data: { lifecycleStatus: 'draft' } })
    const legacy = await app.inject({ method: 'PATCH', url, payload: { label: 'Quick discovery' } })
    assert.equal(InferenceRoutingProfileRecordSchema.parse(legacy.json().data).lifecycleStatus, 'approved')

    // Every member reads what the pickers offer; nothing hidden or retired is in it.
    context = { ...context, actor: { ...context.actor, roles: ['member'] } }
    const offered = await app.inject({ method: 'GET', url: '/api/v1/inference/routing-profiles/offered' })
    assert.equal(offered.statusCode, 200, offered.body)
    assert.deepEqual(offered.json().data, [{
      id: created.id, label: 'Quick discovery', guidance: 'Search in the source language and cite the evidence.',
      provider: 'openai', model: 'revised-profile-model',
    }])
    context = { ...context, actor: { ...context.actor, roles: ['owner'] } }

    const clearedResponse = await app.inject({ method: 'PATCH', url, payload: { enabled: false } })
    assert.equal(clearedResponse.statusCode, 200, clearedResponse.body)
    const cleared = InferenceRoutingProfileRecordSchema.parse(clearedResponse.json().data)
    assert.equal(cleared.enabled, false)
    assert.equal('estimatedUnitCost' in clearedResponse.json().data, false)
    const hidden = await app.inject({ method: 'GET', url: '/api/v1/inference/routing-profiles/offered' })
    assert.deepEqual(hidden.json().data, [], 'a profile that is not offered is not in any picker')

    context = { ...context, tenant: { organizationId: foreign.id as typeof context.tenant.organizationId } }
    assert.equal((await app.inject({ method: 'GET', url })).statusCode, 404)
    assert.equal((await app.inject({ method: 'PATCH', url, payload: { guidance: 'Not authorized.' } })).statusCode, 404)
    assert.deepEqual((await app.inject({ method: 'GET', url: '/api/v1/inference/routing-profiles/offered' })).json().data, [])
    context = { ...context, actor: { ...context.actor, roles: ['member'] } }
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/inference/routing-profiles' })).statusCode, 403)
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/inference/routing-profiles', payload: {
      label: 'Member profile', mode: 'single', routeGraph,
    } })).statusCode, 403)
  } finally {
    await app.close()
    await prisma.organization.deleteMany({ where: { id: { in: [organization.id, foreign.id] } } })
    await prisma.$disconnect()
  }
})
