import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { CommsMessageListResponseSchema, type AuthorizedActionContext } from '@nessie/schemas'

import { registerCustomerCommsMessageRoutes } from '../src/sections/comms/routes/customer-comms-messages.js'
import type { RouteDeps } from '../src/routes/types.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('Comms timeline pages every message with tied times and rechecks access', async (t) => {
  const prisma = new PrismaClient()
  const app = Fastify()
  const suffix = randomUUID()
  const user = await prisma.user.create({ data: {
    displayName: 'Comms history author', email: `comms-history-${suffix}@example.test`,
  } })
  const org = await prisma.organization.create({ data: { name: `Comms history ${suffix}` } })
  t.after(async () => {
    await app.close()
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'member' } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'History' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'History' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const endpoint = await prisma.commsEndpoint.create({ data: {
    organizationId: org.id, teamId: team.id, provider: 'email', externalAccountId: suffix,
    label: 'History inbox', address: 'history@example.test',
  } })
  const stream = await prisma.commsStream.create({ data: {
    endpointId: endpoint.id, externalStreamId: suffix, customerAddress: 'customer@example.test',
  } })
  const conversation = await prisma.commsConversation.create({ data: {
    organizationId: org.id, topic: 'Long conversation', streams: { create: { streamId: stream.id } },
  } })
  const occurredAt = new Date('2026-09-01T12:00:00.000Z')
  const ids = Array.from({ length: 415 }, () => randomUUID()).sort()
  await prisma.commsMessage.createMany({ data: ids.map((id) => ({
    id, conversationId: conversation.id, streamId: stream.id, occurredAt,
    kind: 'note', authorUserId: user.id, body: `History ${id}`,
  })) })
  const actor: AuthorizedActionContext = {
    actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
    tenant: { organizationId: org.id }, actionContext: { requestId: suffix },
  }
  await app.register(async (scoped) => {
    registerCustomerCommsMessageRoutes(scoped, {
      prisma, requireActorContext: () => actor, requireUserActor: () => true,
    } as unknown as RouteDeps)
  }, { prefix: '/api/v1/comms' })
  const url = `/api/v1/comms/conversations/${conversation.id}/messages`
  const read = async (before?: string) => {
    const response = await app.inject({ method: 'GET', url: before ? `${url}?before=${before}` : url })
    assert.equal(response.statusCode, 200, response.body)
    return CommsMessageListResponseSchema.parse(response.json().data)
  }
  const first = await read()
  assert.equal(first.messages.length, 200)
  assert.deepEqual(first.messages.map((message) => message.id), ids.slice(215))
  assert.equal(first.messages[0]?.authorLabel, user.displayName)
  assert.ok(first.nextCursor)
  const second = await read(first.nextCursor)
  assert.equal(second.messages.length, 200)
  assert.ok(second.nextCursor)
  const third = await read(second.nextCursor)
  assert.equal(third.messages.length, 15)
  assert.equal(third.nextCursor, undefined)
  assert.deepEqual([...third.messages, ...second.messages, ...first.messages].map((message) => message.id), ids)

  const invalid = await app.inject({ method: 'GET', url: `${url}?before=bad-cursor` })
  assert.equal(invalid.statusCode, 400)
  const foreignCursor = Buffer.from(JSON.stringify({
    conversationId: randomUUID(), at: occurredAt.toISOString(), id: ids[0],
  })).toString('base64url')
  assert.equal((await app.inject({ method: 'GET', url: `${url}?before=${foreignCursor}` })).statusCode, 400)

  await prisma.teamMember.delete({ where: { teamId_userId: { teamId: team.id, userId: user.id } } })
  const revoked = await app.inject({ method: 'GET', url: `${url}?before=${first.nextCursor}` })
  assert.equal(revoked.statusCode, 404)
  assert.equal(revoked.body.includes('History '), false, 'continuations never retain revoked access')
})
