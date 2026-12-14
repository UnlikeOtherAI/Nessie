import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { DevWorkDetailSchema, DevWorkListSchema } from '@nessie/schemas'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { registerDevMachineRoutes } from '../src/routes/dev-machines.js'
import { registerDevPlacementRoutes } from '../src/routes/dev-placement.js'
import { registerDevWorkRoutes } from '../src/routes/dev-work.js'
import { createLocalHumanAuthorityFixture } from './fixtures/local-human-authority.js'

describe('Dev work HTTP reads', { skip: !process.env.DATABASE_URL }, () => {
  const prisma = new PrismaClient()
  const app = Fastify()
  const organizationId = randomUUID(), userId = randomUUID(), projectId = randomUUID(), teamId = randomUUID()
  const taskId = randomUUID(), sessionId = randomUUID()
  let origin: string
  let accessibleProjectIds: string[] = [projectId]
  before(async () => {
    await prisma.user.create({ data: { id: userId, email: userId + '@example.test', displayName: 'Dev reader' } })
    await prisma.organization.create({ data: { id: organizationId, name: 'Dev work fixture' } })
    await prisma.organizationMember.create({ data: { organizationId, userId, role: 'member' } })
    await prisma.project.create({ data: { id: projectId, organizationId, name: 'Library' } })
    await prisma.team.create({ data: { id: teamId, projectId, name: 'Development' } })
    await prisma.teamMember.create({ data: { teamId, userId } })
    await prisma.projectMember.create({ data: { projectId, userId } })
    await prisma.task.create({ data: { id: taskId, projectId, organizationId, title: 'Index the books' } })
    const env = await prisma.devEnvironment.create({ data: { organizationId, teamId } })
    await prisma.devThreadLink.create({ data: { id: sessionId, organizationId, teamId, environmentId: env.id,
      taskId, projectId, remoteProjectId: 'library', threadId: 'thread', role: 'implementer',
      requestKey: randomUUID(), requestDigest: 'fixture', credentialDigest: 'fixture', title: 'Index',
      state: 'working', agentId: randomUUID(), runId: randomUUID() } })
    const authority = createLocalHumanAuthorityFixture(prisma)
    const getActor = authority.install(app, () => ({
      actor: { actorType: 'user', actorId: userId, roles: ['member'] }, actionContext: { requestId: randomUUID() },
      tenant: { organizationId, teamId },
    } as never))
    const deps = { prisma, encryptionKeyRing: 'test', requireActorContext: getActor, requireUserActor: () => true,
      personDisplays: authority.personDisplays, taskVisibilityFor: async () => ({
        teamId, actorUserId: userId, accessibleProjectIds,
      }) } as never
    registerDevWorkRoutes(app, deps)
    registerDevMachineRoutes(app, deps)
    registerDevPlacementRoutes(app, deps)
    origin = await app.listen({ host: '127.0.0.1', port: 0 })
  })
  after(async () => {
    await app.close()
    try {
      await prisma.organization.deleteMany({ where: { id: organizationId } })
      await prisma.user.deleteMany({ where: { id: userId } })
    } finally { await prisma.$disconnect() }
  })
  it('shows the persisted ticket, detail and timeline after disconnect', async () => {
    const list = await app.inject({ method: 'GET', url: '/api/v1/executors/dev/work?limit=1' })
    assert.equal(list.statusCode, 200, list.body)
    const [item] = DevWorkListSchema.parse(list.json().data).items
    assert.equal(item?.taskId, taskId)
    assert.equal(item.sessions[0]?.id, sessionId)
    const detail = await app.inject({ method: 'GET', url: '/api/v1/executors/dev/work/' + taskId })
    assert.equal(detail.statusCode, 200, detail.body)
    const read = DevWorkDetailSchema.parse(detail.json().data)
    assert.equal(read.stage, 'working')
    assert.equal(read.events[0]?.sessionId, sessionId)
    const log = await app.inject({ method: 'GET', url: '/api/v1/executors/dev/sessions/' + sessionId + '/log' })
    assert.equal(log.statusCode, 410, log.body)
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/executors/dev/work?cursor=invalid' })).statusCode, 400)
  })
  it('opens a ticket for placement before development starts and keeps it off both work lists', async () => {
    const agent = await prisma.agent.create({ data: { organizationId, teamId,
      name: 'Indexer', systemPrompt: 'Index the catalogue.' }, select: { id: true, name: true } })
    const board = await prisma.board.create({ data: { organizationId, projectId, name: 'Catalogue', position: 1,
      columns: { create: { organizationId, name: 'In review', category: 'review', position: 0 } } },
      select: { id: true, name: true } })
    const task = await prisma.task.create({ data: { organizationId, projectId, boardId: board.id, status: 'review',
      title: 'Index the maps', assigneeAgentId: agent.id,
      events: { create: { eventType: 'created', payload: {} } } } })
    const response = await fetch(origin + '/api/v1/executors/dev/work/' + task.id)
    assert.equal(response.status, 200)
    const detail = DevWorkDetailSchema.parse((await response.json()).data)
    assert.deepEqual(detail, { taskId: task.id, key: task.id, title: task.title, project: { id: projectId, name: 'Library' },
      board, column: 'In review', ticketPath: `/projects/${projectId}/board?task=${task.id}`, agent,
      stage: 'waiting', stageReason: null, sessions: [], events: [], pullRequest: null, threadPath: null,
      startedAt: null, updatedAt: task.updatedAt.toISOString() })
    for (const view of ['open', 'done']) {
      const list = await fetch(origin + '/api/v1/executors/dev/work?view=' + view)
      assert.equal(list.status, 200)
      assert.ok(!DevWorkListSchema.parse((await list.json()).data).items.some(item => item.taskId === task.id))
    }
    await prisma.task.update({ where: { id: task.id }, data: { assigneeAgentId: null } })
    const unassigned = await fetch(origin + '/api/v1/executors/dev/work/' + task.id)
    assert.equal(unassigned.status, 200)
    assert.equal(DevWorkDetailSchema.parse((await unassigned.json()).data).agent, null)
  })
  it('opens a projectless task and saves its platform before work starts', async () => {
    const assignee = await prisma.agent.create({ data: { organizationId, teamId, name: 'Map editor' },
      select: { id: true, name: true } })
    const task = await prisma.task.create({ data: { organizationId, teamId, title: 'Catalogue the maps',
      assigneeAgentId: assignee.id, events: { create: { eventType: 'created', payload: {} } } } })
    const dev = origin + '/api/v1/executors/dev'
    const response = await fetch(dev + '/work/' + task.id)
    assert.equal(response.status, 200)
    assert.deepEqual(DevWorkDetailSchema.parse((await response.json()).data), {
      taskId: task.id, key: task.id, title: task.title, project: null, board: null, column: null,
      ticketPath: `/dev/work/${task.id}?ticket=open`, agent: assignee, stage: 'waiting', stageReason: null,
      sessions: [], events: [], pullRequest: null, threadPath: null, startedAt: null, updatedAt: task.updatedAt.toISOString(),
    })
    const placementUrl = dev + '/placement/' + task.id
    const preference = { platform: 'windows', pinnedMachineId: null }
    const save = () => fetch(placementUrl, { method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(preference) })
    assert.equal((await save()).status, 200)
    const read = await fetch(placementUrl)
    assert.equal(read.status, 200)
    assert.deepEqual((await read.json()).data.placement, preference)
    for (const view of ['open', 'done']) {
      const list = await fetch(dev + '/work?view=' + view)
      assert.equal(list.status, 200)
      assert.ok(!DevWorkListSchema.parse((await list.json()).data).items.some(item => item.taskId === task.id))
    }
    await prisma.task.update({ where: { id: task.id }, data: { archivedAt: new Date() } })
    assert.equal((await save()).status, 403)
  })
  it('gives the same 404 for absent, cross-team and unreadable tickets before development starts', async () => {
    const otherProject = await prisma.project.create({ data: { organizationId, name: 'Another team' } })
    const otherTeam = await prisma.team.create({ data: { projectId: otherProject.id, name: 'Maps' } })
    const protectedProject = await prisma.project.create({ data: { organizationId, teamId, name: 'Private catalogue',
      visibility: 'protected' } })
    const crossTeam = await prisma.task.create({ data: { organizationId, projectId: otherProject.id,
      ownerUserId: userId, title: 'Owned in another team' } })
    const unreadable = await prisma.task.create({ data: { organizationId, projectId: protectedProject.id,
      title: 'No project entitlement' } })
    const projectless = await prisma.task.create({ data: { organizationId, teamId: otherTeam.id,
      ownerUserId: userId, title: 'Owned in another team without a project' } })
    for (const id of [randomUUID(), crossTeam.id, unreadable.id, projectless.id]) {
      const response = await fetch(origin + '/api/v1/executors/dev/work/' + id)
      assert.equal(response.status, 404)
      assert.deepEqual(await response.json(), { error: { code: 'NOT_FOUND', message: 'Ticket work not found.' } })
    }
  })
  it('uses the run team only for an unstamped projectless task and checks the run disclosure', async () => {
    const base = { organizationId, projectId, teamId, type: 'standard' as const }
    const room = await prisma.channel.create({ data: { ...base, slug: randomUUID(), label: 'Maps', visibility: 'public' } })
    const thread = await prisma.thread.create({ data: { channelId: room.id } })
    const agent = await prisma.agent.create({ data: { organizationId, projectId, teamId, name: 'Cartographer' } })
    const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'completed' } })
    const task = await prisma.task.create({ data: { organizationId, runId: run.id, agentId: agent.id, title: 'Map' } })
    const url = origin + '/api/v1/executors/dev/work/' + task.id
    assert.equal((await fetch(url)).status, 200)
    const project = await prisma.project.create({ data: { organizationId, name: 'Other library' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Other team' } })
    await prisma.task.update({ where: { id: task.id }, data: { teamId: team.id } })
    const elsewhere = await fetch(url)
    assert.equal(elsewhere.status, 404)
    await prisma.task.update({ where: { id: task.id }, data: { teamId } })
    const hidden = await prisma.channel.create({ data: { ...base, slug: randomUUID(), label: 'Private', visibility: 'private' } })
    await prisma.runBasisScope.create({ data: { organizationId, runId: run.id, scopeType: 'channel', scopeId: hidden.id } })
    const unreadable = await fetch(url)
    assert.equal(unreadable.status, 404)
    assert.deepEqual(await unreadable.json(), await elsewhere.json())
  })
  it('serves a machine pause and the subsequent admission refusal through the ticket HTTP endpoint', async () => {
    const machine = await prisma.executor.create({ data: { organizationId, pairingTeamId: teamId, pairingOwnerUserId: userId,
      label: 'Test host', scopeKind: 'private', devPausedAt: new Date(), status: 'online' } })
    const link = await prisma.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })
    const catalog = await prisma.mcpCatalogEntry.create({ data: { name: randomUUID(), label: 'T3 fixture', description: '',
      protocol: 'http', authMethod: 'oauth2', createdBy: userId, defaultTransportConfig: {} } })
    try {
      const instance = await prisma.mcpServerInstance.create({ data: { organizationId, catalogEntryId: catalog.id,
        scopeType: 'user', scopeId: userId, installedBy: userId } })
      await prisma.devEnvironment.update({ where: { id: link.environmentId }, data: { instanceId: instance.id,
        machineId: machine.id } })
      const read = async () => {
        const response = await fetch(origin + '/api/v1/executors/dev/work/' + taskId)
        assert.equal(response.status, 200)
        return DevWorkDetailSchema.parse((await response.json()).data)
      }
      const inventory = await fetch(origin + '/api/v1/executors/dev/machines')
      assert.equal(inventory.status, 200)
      const [host] = (await inventory.json()).data.machines
      assert.equal(host.sessions.running, 1)
      assert.equal(host.work[0].source, 't3')
      assert.equal(host.work[0].ticket.taskId, taskId)
      const paused = await read()
      assert.equal(paused.stage, 'paused')
      assert.equal(paused.stageReason, 'work_paused')
      await prisma.devThreadLink.update({ where: { id: sessionId }, data: { state: 'closed' } })
      await prisma.taskEvent.create({ data: { taskId, eventType: 'dev_start_refused', payload: { reason: 'pinned_elsewhere' } } })
      const waiting = await read()
      assert.equal(waiting.stage, 'waiting')
      assert.equal(waiting.stageReason, 'pinned_elsewhere')
    } finally {
      await prisma.mcpServerInstance.deleteMany({ where: { catalogEntryId: catalog.id } })
      await prisma.mcpCatalogEntry.delete({ where: { id: catalog.id } })
      await prisma.executor.delete({ where: { id: machine.id } })
    }
  })
  it('hides all three reads when the reader loses the project', async () => {
    accessibleProjectIds = []
    try {
      const list = await app.inject({ method: 'GET', url: '/api/v1/executors/dev/work' })
      assert.deepEqual(DevWorkListSchema.parse(list.json().data).items, [])
      for (const url of ['/api/v1/executors/dev/work/' + taskId, '/api/v1/executors/dev/sessions/' + sessionId + '/log']) {
        assert.equal((await app.inject({ method: 'GET', url })).statusCode, 404)
      }
    } finally { accessibleProjectIds = [projectId] }
  })
})
