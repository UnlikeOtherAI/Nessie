import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { InferenceRoutingProfileRecordSchema } from '../src/contracts/inference-control-plane.js'
import { registerInferenceControlPlaneRoutes } from '../src/routes/inference-control-plane.js'

const databaseTest = process.env['DATABASE_URL'] ? test : test.skip

databaseTest('curated profiles publish immutable revisions through the existing owner API', async () => {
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
    const createdResponse = await app.inject({ method: 'POST', url: '/api/inference/routing-profiles', payload: {
      label: 'Quick discovery', enabled: true, mode: 'single', routeGraph,
      guidance: 'Prefer bounded evidence searches. Escalate uncertainty.', intendedUses: 'Documentation discovery',
      limitations: 'No image generation',
      latencyExpectation: 'A few seconds', dataHandling: 'Use the configured organization provider.',
    } })
    assert.equal(createdResponse.statusCode, 201, createdResponse.body)
    const created = InferenceRoutingProfileRecordSchema.parse(createdResponse.json().data)
    assert.equal(created.lifecycleStatus, 'draft')
    assert.equal(created.currentRevisionId, undefined)
    assert.equal('estimatedUnitCost' in createdResponse.json().data, false)
    const privateWrite = await app.inject({ method: 'PATCH',
      url: `/api/inference/routing-profiles/${created.id}`,
      payload: { estimatedUnitCost: 0.25, costUnit: 'million input tokens' } })
    assert.equal(privateWrite.statusCode, 400)
    await prisma.inferenceRoutingProfile.update({ where: { id: created.id }, data: {
      costSource: 'historical private estimate', costUnit: 'million input tokens',
      estimatedUnitCost: 0.25, pricingCurrency: 'USD',
    } })
    const storedProjection = await app.inject({ method: 'GET',
      url: `/api/inference/routing-profiles/${created.id}` })
    assert.equal(storedProjection.statusCode, 200)
    for (const field of ['costSource', 'costUnit', 'estimatedUnitCost', 'pricingCurrency']) {
      assert.equal(field in storedProjection.json().data, false, field)
    }
    const url = `/api/inference/routing-profiles/${created.id}`
    const approvals = await Promise.all([
      app.inject({ method: 'POST', url: `${url}/approve` }),
      app.inject({ method: 'POST', url: `${url}/approve` }),
    ])
    for (const approval of approvals) assert.equal(approval.statusCode, 200, approval.body)
    const approved = InferenceRoutingProfileRecordSchema.parse(approvals[0]!.json().data)
    assert(approved.currentRevisionId)
    const originalRevision = await prisma.inferenceRoutingProfileRevision.findUniqueOrThrow({
      where: { id: approved.currentRevisionId },
    })
    assert.equal(await prisma.inferenceRoutingProfileRevision.count({ where: { profileId: created.id } }), 1,
      'retrying approval must not publish duplicate revisions')
    const originalSnapshot = originalRevision.snapshot

    // The editor resends the same graph while changing guidance. JSONB key
    // order must not turn this into a material route change or revoke approval.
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
    const draft = InferenceRoutingProfileRecordSchema.parse(changedRoute.json().data)
    assert.equal(draft.lifecycleStatus, 'draft')
    assert.equal(draft.currentRevisionId, edited.currentRevisionId,
      'unapproved route edits must not replace a published pin')
    const publishedResponse = await app.inject({ method: 'POST', url: `${url}/approve` })
    assert.equal(publishedResponse.statusCode, 200, publishedResponse.body)
    const published = InferenceRoutingProfileRecordSchema.parse(publishedResponse.json().data)
    assert.notEqual(published.currentRevisionId, edited.currentRevisionId)
    assert.equal(await prisma.inferenceRoutingProfileRevision.count({ where: { profileId: created.id } }), 3)

    const clearedResponse = await app.inject({ method: 'PATCH', url, payload: { enabled: false } })
    assert.equal(clearedResponse.statusCode, 200, clearedResponse.body)
    const cleared = InferenceRoutingProfileRecordSchema.parse(clearedResponse.json().data)
    assert.equal(cleared.enabled, false)
    assert.equal('estimatedUnitCost' in clearedResponse.json().data, false)

    context = { ...context, tenant: { organizationId: foreign.id as typeof context.tenant.organizationId } }
    assert.equal((await app.inject({ method: 'GET', url })).statusCode, 404)
    assert.equal((await app.inject({ method: 'PATCH', url, payload: { guidance: 'Not authorized.' } })).statusCode, 404)
    assert.equal((await app.inject({ method: 'POST', url: `${url}/approve` })).statusCode, 404)
    context = { ...context, actor: { ...context.actor, roles: ['member'] } }
    assert.equal((await app.inject({ method: 'GET', url: '/api/inference/routing-profiles' })).statusCode, 403)
    assert.equal((await app.inject({ method: 'POST', url: `${url}/approve` })).statusCode, 403)
  } finally {
    await app.close()
    await prisma.organization.deleteMany({ where: { id: { in: [organization.id, foreign.id] } } })
    await prisma.$disconnect()
  }
})
