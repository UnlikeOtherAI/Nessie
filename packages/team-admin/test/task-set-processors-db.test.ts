import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { listTaskSetProcessors } from '../src/task-set-processors.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('batch job setup reads only the selected processors the person owns and controls in one query', async (t) => {
  for (const key of ['UOA_DOMAIN', 'UOA_CONFIG_URL']) {
    const previous = process.env[key]
    delete process.env[key]
    t.after(() => {
      if (previous === undefined) delete process.env[key]
      else process.env[key] = previous
    })
  }
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }))
  const prisma = new PrismaClient({ log: [{ level: 'query', emit: 'event' }] })
  const queries: string[] = []
  prisma.$on('query', ({ query }) => {
    if (/agent_local_inference_bindings|local_inference_hosts/.test(query)) queries.push(query)
  })
  const organizationId = randomUUID()
  const userId = randomUUID()
  const otherId = randomUUID()
  const people = [userId, otherId]
  t.after(async () => {
    await prisma.agentLocalInferenceBinding.deleteMany({ where: { organizationId } })
    await prisma.localInferenceHost.deleteMany({ where: { organizationId } })
    await prisma.agent.deleteMany({ where: { organizationId } })
    await prisma.organizationMember.deleteMany({ where: { organizationId } })
    await prisma.organization.delete({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: people } } })
    await prisma.$disconnect()
  })
  await prisma.organization.create({ data: { id: organizationId, name: `processor-${organizationId}` } })
  await prisma.user.createMany({ data: people.map(id => ({ id, email: `${id}@test.local` })) })
  await prisma.organizationMember.createMany({ data: people.map(id => ({ organizationId, userId: id, role: 'member' })) })
  const project = await prisma.project.create({ data: { organizationId, name: 'Processors' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Processors' } })
  const now = new Date()
  const cases = ['ready', 'offline', 'paused', 'revoked', 'foreign host', 'foreign agent', 'deleted', 'unselected', 'pending']
  for (const [index, name] of cases.entries()) {
    const agent = await prisma.agent.create({ data: {
      name, organizationId, teamId: team.id, ownerUserId: name === 'foreign agent' ? otherId : userId,
      deletedAt: name === 'deleted' ? now : null,
    } })
    const host = await prisma.localInferenceHost.create({ data: {
      displayLabel: name, organizationId, transport: 'desktop', custodianUserId: name === 'foreign host' ? otherId : userId,
      publicKey: 'test-only-public-key', publicKeyFingerprint: randomUUID(),
      lastSeenAt: name === 'offline' ? new Date(0) : now, revokedAt: name === 'revoked' ? now : null,
      pausedAt: name === 'paused' ? now : null,
    } })
    const binding = await prisma.agentLocalInferenceBinding.create({ data: {
      organizationId, agentId: agent.id, hostId: host.id, modelName: 'test', manifestDigest: 'a'.repeat(64),
      capabilitySnapshot: { capabilities: ['text'] }, numCtx: 4096, agentEditRevision: agent.updatedAt,
      policyVersion: 0, status: name === 'pending' ? 'pending' : 'active', createdAt: new Date(now.getTime() + index),
    } })
    if (name !== 'unselected') await prisma.agent.update({
      where: { id: agent.id }, data: { localInferenceBindingId: binding.id },
    })
  }
  const actor = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: userId, roles: ['member'] },
    tenant: { organizationId, teamId: team.id }, actionContext: { requestId: randomUUID() },
  })
  const deps = { prisma, ledgerIdentity: null, modelConfig: {
    provider: 'openai' as const, modelName: 'test', maxTokens: 2048, temperature: 0.2, backends: [],
  } }
  queries.length = 0
  const options = await listTaskSetProcessors(deps, actor)
  assert.deepEqual(options.filter(row => row.source === 'local').map(row => [
    row.resourceLabel, row.available, row.reason,
  ]), [
    ['ready', true, null],
    ['offline', false, 'Waiting for local processor'],
    ['paused', false, 'Local processor paused'],
  ])
  assert.equal(queries.length, 1)
  assert.doesNotMatch(queries[0]!, /inventory|capability_snapshot|prepared_editor/)

  await prisma.organizationMember.updateMany({ where: { organizationId, userId }, data: { deactivatedAt: now } })
  queries.length = 0
  await assert.rejects(listTaskSetProcessors(deps, actor), { code: 'TASK_SET_AUTHORIZATION' })
  assert.equal(queries.length, 0)
})
