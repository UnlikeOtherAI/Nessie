import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, OutcomeJobRecordSchema } from '@nessie/schemas'
import { createAgentRecord, createOutcomeJob } from '@nessie/team-admin'
import { registerOutcomeJobRoutes } from '../src/sections/agents/routes/outcome-jobs.js'

const databaseTest = process.env['DATABASE_URL'] ? test : test.skip

databaseTest('outcome job HTTP reads and lifecycle actions retain the originating requester boundary', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `outcome-route-${randomUUID()}` } })
  const owner = await prisma.user.create({ data: {
    email: `outcome-owner-${randomUUID()}@example.test`, displayName: 'Outcome requester',
  } })
  const otherOwner = await prisma.user.create({ data: {
    email: `outcome-other-${randomUUID()}@example.test`, displayName: 'Another owner',
  } })
  await prisma.organizationMember.createMany({ data: [owner, otherOwner].map((user) => ({
    userId: user.id, organizationId: organization.id, role: 'owner' as const,
  })) })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Outcome home' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Outcome team' } })
  let context = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: owner.id, roles: ['owner'] },
    tenant: { organizationId: organization.id }, actionContext: { requestId: randomUUID() },
  })
  const app = Fastify()
  await app.register(async (scoped) => {
    registerOutcomeJobRoutes(scoped, {
      prisma,
      requireActorContext: () => context,
      requireUserActor: (actor, reply) => {
        if (actor.actor.actorType === 'user') return true
        void reply.code(403).send({ error: { code: 'USER_REQUIRED' } })
        return false
      },
    })
  }, { prefix: '/api/v1/agents' })
  try {
    const lead = await createAgentRecord(prisma, {
      organizationId: organization.id, ownerUserId: owner.id,
      teamId: team.id,
      name: 'Outcome lead', role: 'assistant', visibility: 'private',
    })
    assert(lead.homeChannelId)
    const thread = await prisma.thread.create({ data: { channelId: lead.homeChannelId } })
    const job = await createOutcomeJob(prisma, context, {
      originThreadId: thread.id, leadAgentId: lead.id, title: 'A short answer', outcome: 'Answer in this chat.',
    })
    const url = `/api/v1/agents/outcome-jobs/${job.id}`
    const response = await app.inject({ method: 'GET', url })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(OutcomeJobRecordSchema.parse(response.json().data).originThreadId, thread.id)
    const list = await app.inject({ method: 'GET', url: `/api/v1/agents/outcome-jobs?originThreadId=${thread.id}` })
    assert.equal(list.statusCode, 200, list.body)
    assert.deepEqual(OutcomeJobRecordSchema.array().parse(list.json().data).map((row) => row.id), [job.id])

    context = { ...context, actor: { ...context.actor, actorId: otherOwner.id } }
    for (const suffix of ['', '/graph']) {
      assert.equal((await app.inject({ method: 'GET', url: `${url}${suffix}` })).statusCode, 404)
    }
    for (const suffix of ['finish', 'stop', 'save-team']) {
      assert.equal((await app.inject({ method: 'POST', url: `${url}/${suffix}` })).statusCode, 404)
    }
    const hiddenList = await app.inject({ method: 'GET', url: `/api/v1/agents/outcome-jobs?originThreadId=${thread.id}` })
    assert.deepEqual(hiddenList.json().data, [], 'an organization owner must not see another person’s private job')

    context = { ...context, actor: { ...context.actor, actorId: owner.id } }
    const forged = await app.inject({ method: 'POST', url: `${url}/finish`, payload: { approved: true } })
    assert.equal(forged.statusCode, 400, 'lifecycle endpoints accept no caller-supplied authority flags')
    const finished = await app.inject({ method: 'POST', url: `${url}/finish` })
    assert.equal(finished.statusCode, 200, finished.body)
    const delivered = OutcomeJobRecordSchema.parse(finished.json().data)
    assert.equal(delivered.status, 'completed', 'a simple chat answer needs neither team setup nor a file artifact')
    assert.equal(delivered.canStop, false)
    assert.equal((await app.inject({ method: 'POST', url: `${url}/finish` })).statusCode, 200)
    assert.equal((await app.inject({ method: 'POST', url: `${url}/stop` })).statusCode, 409)
  } finally {
    await app.close()
    await prisma.outcomeJob.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, otherOwner.id] } } })
    await prisma.$disconnect()
  }
})
