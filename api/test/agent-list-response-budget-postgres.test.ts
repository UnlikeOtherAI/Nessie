import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AgentCatalogueRecordSchema, AuthorizedActionContextSchema } from '@nessie/schemas'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import { registerAgentIndexRoutes } from '../src/routes/agent-index.js'
import type { RouteDeps } from '../src/routes/types.js'
import { projectAgentLocalInferenceAvailability } from '../src/services/local-inference-availability.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('the complete row response includes owner sources and page availability within six queries', async t => {
  const previous = { domain: process.env.UOA_DOMAIN, config: process.env.UOA_CONFIG_URL }
  delete process.env.UOA_DOMAIN; delete process.env.UOA_CONFIG_URL
  t.after(() => {
    if (previous.domain !== undefined) process.env.UOA_DOMAIN = previous.domain
    if (previous.config !== undefined) process.env.UOA_CONFIG_URL = previous.config
  })
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  let queries = 0
  let drain: (() => void) | undefined
  prisma.$on('query', event => {
    if (event.query.includes('list_response_marker')) drain?.()
    else queries++
  })
  const flush = async () => {
    const seen = new Promise<void>(resolve => { drain = resolve })
    await prisma.$queryRaw`SELECT 1 AS list_response_marker`
    await seen
  }
  const org = await prisma.organization.create({ data: { name: `response-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Owner' } })
  const app = Fastify()
  try {
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Selected' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Selected' } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'owner' } })
    await prisma.agent.createMany({ data: Array.from({ length: 100 }, (_, index) => ({
      name: `Agent ${String(index).padStart(3, '0')}`, organizationId: org.id, teamId: team.id, ownerUserId: user.id,
    })) })
    await prisma.agent.create({ data: { organizationId: org.id, name: 'AAA Personal', systemManaged: true,
      agentKind: 'personal_assistant', systemSlug: 'personal-assistant',
      surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user' } })
    const actor = AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
      tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: 'response-budget' } })
    registerAgentIndexRoutes(app, { prisma, personDisplays: createLivePersonDisplayResolver(),
      requireActorContext: () => actor } as unknown as RouteDeps)
    const overBudget: string[] = []
    const measure = async (mode: 'ordinary' | 'mixed' | 'configured', limit: number) => {
      await flush(); queries = 0
      const response = await app.inject({ method: 'GET',
        url: `/api/agents?scope=all&listTab=all&projection=list-row&limit=${limit}${mode !== 'mixed' ? '&q=Agent' : ''}` })
      await flush()
      assert.equal(response.statusCode, 200, response.body)
      const rows = response.json().data as Array<Record<string, unknown>>
      assert.equal(rows.length, limit)
      assert.ok(rows.every(row => !('createdAt' in row) && !('systemPrompt' in row)), 'only list fields')
      if (mode === 'ordinary') {
        assert.ok(rows.every(row => (row.owner as { avatarSource: string }).avatarSource === 'none'))
      } else if (mode === 'mixed') {
        assert.ok(rows[0]?.availability, 'a built-in availability arrives with its row')
      } else {
        assert.ok(rows.every(row => (row.availability as { availability: string }).availability === 'online'),
          'every configured local row has its current availability')
      }
      console.log(`agents endpoint: ${mode}, ${limit} rows, ${queries} database queries, 0 UOA calls (local mode)`)
      if (queries > 6) overBudget.push(`${mode}: ${limit} rows, ${queries} queries`)
    }
    for (const mode of ['ordinary', 'mixed'] as const) for (const limit of [1, 25, 100]) await measure(mode, limit)
    const agents = await prisma.agent.findMany({ where: { organizationId: org.id, systemManaged: false },
      orderBy: { name: 'asc' }, select: { id: true, updatedAt: true } })
    const computers = agents.map(() => ({ id: randomUUID(), organizationId: org.id, scopeKind: 'private' as const,
      pairingOwnerUserId: user.id, pairingTeamId: team.id, label: 'Minis fixture', status: 'online' as const }))
    await prisma.executor.createMany({ data: computers })
    const manifestDigest = 'c'.repeat(64)
    const hostIds = agents.map(() => randomUUID())
    const bindingIds = agents.map(() => randomUUID())
    await prisma.localInferenceHost.createMany({ data: hostIds.map((id, index) => ({ id, organizationId: org.id,
      custodianUserId: user.id, displayLabel: `Host ${id}`, transport: 'executor' as const, executorId: computers[index]!.id,
      lastSeenAt: new Date(), inventoryObservedAt: new Date(), inventory: [{ capabilities: ['text'], manifestDigest,
        name: 'strata', numCtxCap: 8192, remoteHost: null, remoteModel: null,
        reportedAt: new Date().toISOString(), sizeBytes: 100 }],
    })) })
    await prisma.agentLocalInferenceBinding.createMany({ data: agents.map((agent, index) => ({
      id: bindingIds[index]!, organizationId: org.id, agentId: agent.id, hostId: hostIds[index]!,
      modelName: 'strata', manifestDigest, numCtx: 8192, policyVersion: 0, capabilitySnapshot: {},
      agentEditRevision: agent.updatedAt, status: 'active' as const, preparedEditorUserId: user.id,
      preparedEditorTokenVersion: user.tokenVersion,
    })) })
    for (const [index, agent] of agents.entries()) await prisma.agent.update({ where: { id: agent.id },
      data: { provider: 'local/ollama', model: 'strata', localInferenceBindingId: bindingIds[index]! } })
    await prisma.scopedSetting.create({ data: { organizationId: org.id, scope: 'organization',
      key: 'inference.localAgents.enabled', value: true, updatedByUserId: user.id } })
    for (const limit of [1, 25, 100]) await measure('configured', limit)
    // The batched page must keep the single-record projection's ready/refusal meanings.
    for (const paused of [true, false]) {
      await prisma.localInferenceHost.update({ where: { id: hostIds[0]! },
        data: { pausedAt: paused ? new Date() : null } })
      const single = await projectAgentLocalInferenceAvailability(prisma, { agentId: agents[0]!.id,
        organizationId: org.id, callerUserId: user.id, selectedTeamId: team.id })
      const response = await app.inject({ method: 'GET',
        url: '/api/agents?listTab=all&projection=list-row&limit=1&q=Agent' })
      assert.equal(response.statusCode, 200, response.body)
      const batch = response.json().data[0].availability
      assert.deepEqual([batch.availability, batch.reason, batch.revision, batch.inference],
        [single.availability, single.reason, single.revision, single.inference])
    }
    const legacy = await app.inject({ method: 'GET', url: '/api/agents?scope=all&listTab=all&limit=1&q=Agent' })
    assert.equal(legacy.statusCode, 200, legacy.body)
    AgentCatalogueRecordSchema.array().parse(legacy.json().data)
    assert.deepEqual(overBudget, [], 'the complete list response must use six database queries or fewer')
  } finally {
    await app.close()
    await prisma.agent.updateMany({ where: { organizationId: org.id }, data: { localInferenceBindingId: null } })
    await prisma.agentLocalInferenceBinding.deleteMany({ where: { organizationId: org.id } })
    await prisma.localInferenceHost.deleteMany({ where: { organizationId: org.id } })
    await prisma.executor.deleteMany({ where: { organizationId: org.id } })
    await prisma.scopedSetting.deleteMany({ where: { organizationId: org.id } })
    await prisma.agent.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
