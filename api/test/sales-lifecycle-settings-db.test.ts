import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { DEFAULT_SALES_STAGES } from '@nessie/schemas'
import { registerSalesLifecycleRoutes } from '../src/routes/comms/sales-lifecycle.js'
import type { RouteDeps } from '../src/routes/types.js'
import { ORIGIN, actorFor, seedContacts } from './comms-contacts-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('sales stages keep team settings, contact authority and relationship generations independent', async t => {
  const prisma = new PrismaClient()
  const seed = await seedContacts(prisma)
  const app = Fastify()
  t.after(async () => { await app.close(); await seed.cleanup(); await prisma.$disconnect() })
  let actor = actorFor(seed.organizationId, seed.manager.id)
  registerSalesLifecycleRoutes(app, {
    prisma, requireActorContext: () => actor, requireUserActor: () => true,
    parseHeaderValue: (value: string) => value, isJsonContentType: () => true,
    allowedCorsOrigins: new Set([ORIGIN]), config: { mode: 'local' },
  } as unknown as RouteDeps)
  const patch = (url: string, payload: object) => app.inject({ method: 'PATCH', url, payload, headers: { origin: ORIGIN } })
  const rules = '/api/v1/comms/outbox/lifecycle'
  const stages = [...DEFAULT_SALES_STAGES]
  assert.deepEqual((await app.inject(rules)).json().data, { stages, version: 0, retired: {}, canManage: false })
  assert.equal((await patch(rules, { version: 0, stages })).statusCode, 403)

  const heard = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'customer@example.test' })
  const stream = await prisma.commsStream.findFirstOrThrow({ where: { identityId: heard.id },
    include: { salesRelationship: true } })
  const url = `/api/v1/comms/conversations/${heard.conversationId}/lifecycle`
  const correction = { streamId: stream.id, expectedGeneration: stream.salesRelationship!.generation, stage: 'prospect' }
  const readAssignment = () => app.inject(url + '?streamId=' + stream.id)
  assert.equal((await readAssignment()).json().data?.generation, correction.expectedGeneration)
  assert.equal((await patch(url, { ...correction, streamId: randomUUID() })).statusCode, 404)
  assert.equal((await patch(url, correction)).statusCode, 200)
  assert.equal((await patch(url, correction)).statusCode, 409)
  const other = await seed.hear(seed.endpoints.chat, { provider: 'whatsapp', waId: '447123456789' })
  await prisma.commsContactIdentity.update({ where: { id: other.id }, data: { contactId: heard.contactId } })
  await prisma.commsEndpointGrant.deleteMany({ where: { endpointId: seed.endpoints.chat.id, userId: seed.manager.id } })
  assert.equal((await patch(url, correction)).statusCode, 403, 'changing a contact needs all its channels')
  assert.equal((await readAssignment()).json().data, null, 'an inaccessible relationship has no correction control')
  await prisma.commsStream.updateMany({ where: { identityId: other.id }, data: {
    identityId: null, salesRelationshipId: stream.salesRelationshipId,
  } })
  assert.equal((await patch(url, correction)).statusCode, 403, 'a shared relationship also requires its provisional channel')
  actor = actorFor(seed.organizationId, seed.responder.id)
  assert.equal((await patch(url, correction)).statusCode, 403)
  actor = actorFor(seed.organizationId, seed.outsider.id)
  assert.equal((await patch(url, correction)).statusCode, 404)

  actor = actorFor(seed.organizationId, seed.manager.id)
  await prisma.teamMember.updateMany({ where: { teamId: seed.teamA, userId: seed.manager.id }, data: { role: 'admin' } })
  const stable = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'buyer@example.test' })
  const stableStream = await prisma.commsStream.findFirstOrThrow({ where: { identityId: stable.id },
    include: { salesRelationship: true } })
  assert.equal((await patch(`/api/v1/comms/conversations/${stable.conversationId}/lifecycle`, {
    streamId: stableStream.id, expectedGeneration: stableStream.salesRelationship!.generation, stage: 'prospect',
  })).statusCode, 200)
  const remaining = stages.filter(stage => stage.key !== 'prospect')
  assert.equal((await patch(rules, { version: 0, stages: stages.filter(s => s.key !== 'cold') })).statusCode, 400)
  assert.equal((await patch(rules, { version: 0, stages: stages.map(s => ({ ...s, instruction: '界'.repeat(790) })) })).statusCode, 400)
  assert.equal((await patch(rules, { version: 0, stages: remaining, replacements: { prospect: 'nonexistent' } })).statusCode, 409)
  const missing = await patch(rules, { version: 0, stages: remaining })
  assert.equal(missing.statusCode, 409)
  assert.deepEqual(missing.json().error.details.stages, ['prospect'])
  const payload = { version: 0, stages: remaining, replacements: { prospect: 'client' } }
  const saves = await Promise.all([patch(rules, payload), patch(rules, payload)])
  assert.deepEqual(saves.map(response => response.statusCode).sort(), [200, 409])
  const next = (await app.inject(rules)).json().data
  assert.equal(next.version, 1)
  assert.deepEqual(next.retired, { prospect: 'client' })
  assert.equal((await patch(rules, { version: 1, stages })).statusCode, 409)
  const row = await prisma.salesRelationship.findUniqueOrThrow({ where: { id: stableStream.salesRelationshipId! } })
  assert.equal(row.stage, 'client')
  assert.equal(row.evaluatedGeneration, row.generation)
  assert.equal(row.evaluateAfter, null)
  const renamed = remaining.map(stage => stage.key === 'cold' ? { ...stage, label: 'Reached', mark: 'other' } : stage)
  const archiveClient = await patch(rules, { version: 1, stages: renamed.filter(s => s.key !== 'client'),
    replacements: { client: 'cold' } })
  assert.equal(archiveClient.statusCode, 200, archiveClient.body)
  assert.deepEqual(archiveClient.json().data.retired, { prospect: 'cold', client: 'cold' })
  assert.equal((await patch(url, { ...correction, expectedGeneration: row.generation })).statusCode, 403)
})
