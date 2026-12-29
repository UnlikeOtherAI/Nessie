import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { after, before, describe, it } from 'node:test'
import { DEV_T3_CATALOG_ID, DevWorkDetailSchema, DevWorkListSchema, TICKET_USAGE_DETAIL_HEADER,
  TicketActivityPageSchema } from '@nessie/schemas'
import {
  DEV_T3_GRANT, devThreadGrantees, projectMcpToolDescriptors, setAgentToolPolicyForRegistryEntry,
} from '@nessie/mcp-manage'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { registerDevEnvironmentRoutes } from '../src/routes/dev-environments.js'
import { registerDevMachineRoutes } from '../src/routes/dev-machines.js'
import { registerTriggerReadRoutes } from '../src/routes/trigger-reads.js'
import { registerTicketHistoryRoutes } from '../src/routes/ticket-history.js'
import { registerDevWorkRoutes } from '../src/routes/dev-work.js'
import { createLocalHumanAuthorityFixture } from './fixtures/local-human-authority.js'

describe('Dev work HTTP reads', { skip: !process.env.DATABASE_URL }, () => {
  const prisma = new PrismaClient()
  const app = Fastify()
  const organizationId = randomUUID(), userId = randomUUID(), projectId = randomUUID(), teamId = randomUUID()
  const taskId = randomUUID(), sessionId = randomUUID()
  let origin: string
  const client = new Client({ name: 'dev-work', version: '1' })
  let server: ReturnType<typeof buildNessieMcpServer>
  const paired = async (name: string, input: Record<string, unknown>, effect = 'read') => {
    const reply = await client.callTool({ name: 'nessie_tool_run_' + effect, arguments: { name, arguments: input } })
    return JSON.parse((reply.content as { text: string }[])[0]!.text)
  }
  let selectedTeamId = teamId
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
    await prisma.$executeRaw`INSERT INTO dev_ticket_writers
      (id, task_id, work_id, agent_id, project_id, team_id, organization_id, assignment_revision, generation,
        source, request_key, session_id, intent, branch, configured, observed, worktree)
      VALUES (${sessionId}::uuid, ${taskId}::uuid, ${randomUUID()}::uuid, ${randomUUID()}::uuid,
        ${projectId}::uuid, ${teamId}::uuid, ${organizationId}::uuid, 1, 3, 't3', ${randomUUID()}::uuid, 'thread',
        '{"repository":{"repository":"demo/app","base":"main"},"effort":"high","provider":"private-instance"}',
        'nessie/lib', '{"model":"selected"}', '{"executedModel":"actual"}', '/private/local-directory')`
    const authority = createLocalHumanAuthorityFixture(prisma)
    const getActor = authority.install(app, () => ({
      actor: { actorType: 'user', actorId: userId, roles: ['member'] }, actionContext: { requestId: randomUUID() },
      tenant: { organizationId, teamId: selectedTeamId },
    } as never))
    const deps = { prisma, encryptionKeyRing: 'test', requireActorContext: getActor, requireUserActor: () => true,
      personDisplays: authority.personDisplays, taskVisibilityFor: async () => ({
        teamId, actorUserId: userId, accessibleProjectIds,
      }) } as never
    const scopes: McpToolContext['scopes'] = ['coding_sessions_read', 'coding_sessions_execute']
    server = buildNessieMcpServer({ teams: [], scopes, contextIn: async () => ({
      context: { prisma, encryptionKeyRing: 'test', scopes, ...authority,
        actorContext: { actor: { actorType: 'user', actorId: userId, roles: ['member'] },
          actionContext: { requestId: randomUUID() }, tenant: { organizationId, teamId: selectedTeamId } },
        getTask: async (id: string) => id === taskId && selectedTeamId === teamId ? { id } : null,
        taskVisibilityFor: async () => ({ teamId: selectedTeamId, actorUserId: userId, accessibleProjectIds }),
      } as unknown as McpToolContext,
    }) })
    const [local, remote] = InMemoryTransport.createLinkedPair()
    await server.connect(remote)
    await client.connect(local)
    registerDevWorkRoutes(app, deps)
    registerTriggerReadRoutes(app, deps)
    registerTicketHistoryRoutes(app, deps)
    registerDevMachineRoutes(app, deps)
    registerDevEnvironmentRoutes(app, deps)
    origin = await app.listen({ host: '127.0.0.1', port: 0 })
  })
  after(async () => {
    await client.close()
    await server?.close()
    await app.close()
    try {
      await prisma.organization.deleteMany({ where: { id: organizationId } })
      await prisma.user.deleteMany({ where: { id: userId } })
    } finally { await prisma.$disconnect() }
  })
  it('rechecks the selected team Dev section before listing registrations', async () => {
    const url = '/api/v1/executors/dev/environments'
    const scope = { teamId, subject: userId, section: 'dev' }
    assert.equal((await app.inject({ method: 'GET', url })).statusCode, 200)
    await prisma.teamSectionRule.create({ data: { ...scope, allowed: false } })
    try {
      const response = await app.inject({ method: 'GET', url })
      assert.equal(response.statusCode, 403)
      assert.match(response.body, /Ask a team administrator for access to Dev/)
    } finally {
      await prisma.teamSectionRule.delete({ where: { teamId_subject_section: scope } })
    }
    const member = { teamId, userId }
    await prisma.teamMember.delete({ where: { teamId_userId: member } })
    try {
      const response = await app.inject({ method: 'GET', url })
      assert.equal(response.statusCode, 403)
      assert.match(response.body, /Membership in the selected team is required/)
    } finally {
      await prisma.teamMember.create({ data: member })
    }
  })
  it('registers the same owned connection in two teams and verifies the Computer before binding', async () => {
    const url = '/api/v1/executors/dev/environments'
    const other = await prisma.team.create({ data: { projectId, name: 'Second team' } })
    await prisma.teamMember.create({ data: { teamId: other.id, userId } })
    const catalog = await prisma.mcpCatalogEntry.createMany({ skipDuplicates: true, data: { id: DEV_T3_CATALOG_ID,
      name: 'nessie-t3-code', label: 'T3 Code', description: 'Fixture', protocol: 'http', authMethod: 'oauth2',
      createdBy: userId, defaultTransportConfig: {} } })
    const now = new Date()
    const host = 'fixture-t3.example.test'
    const settings = { organizationId, pairingOwnerUserId: userId, pairingTeamId: teamId, scopeKind: 'private' as const,
      status: 'online' as const, lastSeenAt: now, t3ConnectObservedAt: now, label: 'Fixture',
      privateAssignments: { create: { principalKind: 'user' as const, userId, role: 'admin' as const } } }
    const matching = await prisma.executor.create({ data: { ...settings, t3ConnectHost: host } })
    const wrong = await prisma.executor.create({ data: { ...settings, t3ConnectHost: 'wrong-t3.example.test' } })
    const instance = await prisma.mcpServerInstance.create({ data: { organizationId, catalogEntryId: DEV_T3_CATALOG_ID,
      scopeType: 'user', scopeId: userId, installedBy: userId, accountLabel: randomUUID(),
      transportConfig: { transport: 'http', url: 'https://' + host + '/mcp' }, lifecycleState: 'active' } })
    const register = (machineId: string | null) => app.inject({ method: 'POST', url, payload: { instanceId: instance.id, machineId } })
    try {
      assert.equal((await register(wrong.id)).json().error.code, 'HOST_NOT_VERIFIED')
      const rename = () => paired('nessie_computer_update',
        { executorId: matching.id, action: 'rename', label: 'Library desk' }, 'write')
      assert.deepEqual(await rename(), { label: 'Library desk' })
      const directory = await paired('nessie_computers_list', { page: true, ownership: 'mine' })
      assert.ok(directory.data.some((row: { id: string }) => row.id === matching.id))
      assert.equal((await paired('nessie_computer_get', { executorId: matching.id })).label, 'Library desk')
      const toggle = (enabled: boolean) => paired('nessie_computer_update',
        { executorId: matching.id, action: 't3_sessions_toggle', enabled }, enabled ? 'write' : 'delete')
      assert.deepEqual(await toggle(true), { updated: true })
      assert.deepEqual(await toggle(false), { updated: true })
      const first = await register(matching.id)
      assert.equal(first.statusCode, 200, first.body)
      assert.equal(first.json().data.machineId, matching.id)
      const firstId = first.json().data.id
      const patch = () => app.inject({ method: 'PATCH', url: url + '/' + firstId, payload: { machineId: wrong.id } })
      assert.equal((await patch()).json().error.code, 'HOST_NOT_VERIFIED')
      await prisma.executor.update({ where: { id: matching.id },
        data: { t3ConnectObservedAt: new Date(+now - 600_000) } })
      assert.equal((await app.inject({ method: 'GET', url })).json().data.environments[0].machineId, null)
      selectedTeamId = other.id
      assert.ok((await rename()).error, 'a different selected team cannot manage this computer')
      const listing = (await app.inject({ method: 'GET', url })).json().data
      assert.deepEqual(await paired('nessie_dev_environments_list', {}), listing)
      assert.deepEqual(listing.environments, [])
      assert.deepEqual(listing.unregistered.map((row: { instanceId: string }) => row.instanceId), [instance.id])
      const second = await register(null)
      assert.equal(second.statusCode, 200, second.body)
      assert.notEqual(second.json().data.id, firstId)
      assert.equal((await patch()).statusCode, 404)
      assert.equal((await register(null)).statusCode, 409)
      const tool = 'nessie_dev_environment_write'
      const environmentId = second.json().data.id
      assert.deepEqual(await paired(tool, { action: 'delete', environmentId }, 'delete'), { deleted: true })
      const restored = await paired(tool, { action: 'create', instanceId: instance.id, machineId: null }, 'write')
      assert.ok(restored.id)
      assert.equal(restored.viewerOwns, true)
      assert.equal((await paired(tool,
        { action: 'update', environmentId: restored.id, machineId: null }, 'write')).id, restored.id)
    } finally {
      selectedTeamId = teamId
      await prisma.devEnvironment.deleteMany({ where: { instanceId: instance.id } })
      await prisma.mcpServerInstance.delete({ where: { id: instance.id } })
      await prisma.executor.deleteMany({ where: { id: { in: [matching.id, wrong.id] } } })
      if (catalog.count) await prisma.mcpCatalogEntry.delete({ where: { id: DEV_T3_CATALOG_ID } })
      await prisma.team.delete({ where: { id: other.id } })
    }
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
    assert.deepEqual(detail.json().data.usage, { rows: [], missingRuns: 0 }, 'legacy client omits new keys')
    assert.deepEqual(read.usage, { rows: [], agentRows: [], missingRuns: 0 }, 'a T3 session nobody has counted yet')
    const { environmentId } = await prisma.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })
    const thread = await prisma.devUsageThread.create({ data: { organizationId, teamId, projectId, taskId,
      environmentId, threadId: 'thread', role: 'implementer' } })
    await prisma.devRunUsage.create({ data: { taskId, runId: 'private-run', usageThreadId: thread.id, ordinal: 1,
      status: 'completed', attempts: 1, provider: 'codex', models: ['actual'], effort: 'high', coverage: 'complete',
      inputTokens: 5_000_000_000n, cacheReadTokens: 4_000_000_000n, outputTokens: 12n, observedAt: new Date() } })
    const counted = await app.inject({
      method: 'GET', url: '/api/v1/executors/dev/work/' + taskId,
      headers: { [TICKET_USAGE_DETAIL_HEADER]: '1' },
    })
    const [row] = DevWorkDetailSchema.parse(counted.json().data).usage!.rows
    assert.equal(row?.provider, 'codex')
    const legacyCounted = await app.inject({ method: 'GET', url: '/api/v1/executors/dev/work/' + taskId })
    assert.equal('agentRows' in legacyCounted.json().data.usage, false)
    assert.equal('provider' in legacyCounted.json().data.usage.rows[0], false)
    const work = await paired('nessie_dev_work_list', { limit: 1 })
    assert.equal(work.items[0].taskId, taskId)
    const detailViaMcp = await paired('nessie_dev_work_get', { taskId, includeBuilds: false })
    assert.equal(detailViaMcp.stage, read.stage)
    assert.deepEqual(detailViaMcp.placement, { pinnedMachineId: null, platform: null })
    assert.deepEqual(detailViaMcp.usage, counted.json().data.usage)
    assert.equal(row?.inputTokens, 5_000_000_000)
    assert.equal(row?.cacheWriteTokens, null)
    assert.doesNotMatch(counted.body, /private-run/)
    const lineage = read.sessions[0]?.lineage
    assert.ok(lineage)
    assert.equal(lineage.branch, 'nessie/lib')
    assert.equal(lineage.generation, 3)
    assert.equal(lineage.configuredModel, 'selected')
    assert.equal(lineage.configuredEffort, 'high')
    assert.equal(lineage.observedModel, 'actual')
    assert.equal(lineage.observedEffort, null)
    assert.deepEqual(item.sessions[0]?.lineage, lineage)
    assert.doesNotMatch(detail.body, /private-instance|local-directory/)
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
  it('gives the same 404 for absent, cross-team and unreadable tickets before development starts', async () => {
    const otherProject = await prisma.project.create({ data: { organizationId, name: 'Another team' } })
    await prisma.team.create({ data: { projectId: otherProject.id, name: 'Maps' } })
    const protectedProject = await prisma.project.create({ data: { organizationId, teamId, name: 'Private catalogue',
      visibility: 'protected' } })
    const crossTeam = await prisma.task.create({ data: { organizationId, projectId: otherProject.id,
      ownerUserId: userId, title: 'Owned in another team' } })
    const unreadable = await prisma.task.create({ data: { organizationId, projectId: protectedProject.id,
      title: 'No project entitlement' } })
    for (const id of [randomUUID(), crossTeam.id, unreadable.id]) {
      const response = await fetch(origin + '/api/v1/executors/dev/work/' + id)
      assert.equal(response.status, 404)
      assert.deepEqual(await response.json(), { error: { code: 'NOT_FOUND', message: 'Ticket work not found.' } })
    }
  })
  it('serves a machine pause and the subsequent admission refusal through the ticket HTTP endpoint', async () => {
    const now = new Date()
    const t3ConnectHost = 'ticket-computer.example.test'
    const machine = await prisma.executor.create({ data: { organizationId, pairingTeamId: teamId,
      pairingOwnerUserId: userId, lastSeenAt: now, t3ConnectHost, t3ConnectObservedAt: now,
      label: 'Test host', scopeKind: 'private', devPausedAt: now, status: 'online' } })
    const link = await prisma.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })
    const catalog = await prisma.mcpCatalogEntry.create({ data: { name: randomUUID(), label: 'T3 fixture', description: '',
      protocol: 'http', authMethod: 'oauth2', createdBy: userId, defaultTransportConfig: {} } })
    try {
      const instance = await prisma.mcpServerInstance.create({ data: { organizationId, catalogEntryId: catalog.id,
        scopeType: 'user', scopeId: userId, installedBy: userId, lifecycleState: 'active',
        transportConfig: { transport: 'http', url: `https://${t3ConnectHost}/mcp` } } })
      await prisma.devEnvironment.update({ where: { id: link.environmentId }, data: { instanceId: instance.id,
        machineId: machine.id } })
      const read = async () => {
        const response = await fetch(origin + '/api/v1/executors/dev/work/' + taskId)
        assert.equal(response.status, 200)
        return DevWorkDetailSchema.parse((await response.json()).data)
      }
      const inventory = await fetch(origin + '/api/v1/executors/dev/machines')
      assert.equal(inventory.status, 200)
      const host = (await inventory.json()).data.machines.find((item: { id: string }) => item.id === machine.id)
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
  it('keeps repository activity in its original project and admits members to read-only history', async () => {
    const triggerId = randomUUID(), generation = randomUUID()
    const agent = await prisma.agent.create({ data: { organizationId, teamId, name: 'Repository reader' } })
    const channel = await prisma.channel.create({ data: { slug: 'repository-' + generation, label: 'Repository',
      organization: { connect: { id: organizationId } }, project: { connect: { id: projectId } },
      team: { connect: { id: teamId } } } })
    const trigger = await prisma.agentTrigger.create({ data: { id: triggerId, agentId: agent.id,
      type: 'webhook', enabled: true, status: 'active', scopeProjectId: projectId, targetChannelId: channel.id,
      signingSecret: 'fixture-key', managedSourceKey: 'repository:' + generation, config: { repositorySource: {
        provider: 'github', host: 'github.com', repository: 'private/fixture', repositoryId: '12', base: 'main',
        projectId, teamId, generation, actor: 'publisher', pr: 12, ticketId: taskId, head: 'a'.repeat(40),
        subscribed: ['comments'], observed: ['comments'], readable: ['comments'], testing: false,
      }, unrelatedDefinition: 'restricted metadata' } } })
    const payload = { kind: 'repositoryFeedback', status: 'partial', number: 12 }
    await prisma.taskEvent.create({ data: { taskId, eventType: 'repository_feedback',
      payload: { ...payload, triggerId, projectId, teamId } } })
    await prisma.agentTriggerDelivery.createMany({ data: [
      { triggerId, launchRevision: trigger.launchRevision, status: 'delivered', source: 'repository-feedback', payload },
      { triggerId, launchRevision: trigger.launchRevision, status: 'skipped', source: 'github:issue_comment',
        dedupeKey: 'repository:orphan', payload: { feedbackStatus: 'unmatched', untrusted: 'ignored' } },
      { triggerId, launchRevision: trigger.launchRevision, status: 'delivered', source: 'manual-other',
        payload: { secret: 'unrelated delivery' }, createdAt: new Date(Date.now() + 60_000) },
    ] })
    const read = (url: string) => app.inject({ method: 'GET', url })
    const dev = '/api/v1/executors/dev/work/' + taskId
    const activity = '/api/v1/tasks/' + taskId + '/activity'
    const directory = '/api/v1/workflows/triggers/' + triggerId
    const first = await read(directory)
    assert.equal(first.statusCode, 200, first.body)
    assert.equal(first.json().data.repositoryFeedbackOnly, true)
    assert.deepEqual(first.json().data.config, {})
    const page = await read(directory + '/history?limit=1')
    assert.equal(page.statusCode, 200, page.body)
    assert.equal(page.json().meta.total, 2)
    assert.equal(page.json().data.length, 1)
    const next = await read(directory + '/history?limit=1&cursor=' + encodeURIComponent(page.json().meta.nextCursor))
    assert.equal(next.statusCode, 200, next.body)
    assert.equal(next.json().data.length, 1)
    assert.deepEqual([page.json().data[0].payload.status, next.json().data[0].payload.status].sort(),
      ['partial', 'unmatched'])
    assert.doesNotMatch(page.body + next.body, /unrelated|untrusted/)
    const original = DevWorkDetailSchema.parse((await read(dev)).json().data)
    assert.equal(original.events.find(event => event.kind === 'repository_feedback')?.repositoryTriggerId, triggerId)
    assert.equal(original.events.find(event => event.kind === 'repository_feedback')?.repositoryFeedbackStatus, 'partial')
    assert.equal(original.events.find(event => event.kind === 'repository_feedback')?.detail, '#12')
    assert.ok(TicketActivityPageSchema.parse((await read(activity)).json().data).entries
      .some(event => event.kind === 'repository_feedback_partial'))
    await prisma.agentTrigger.update({ where: { id: triggerId }, data: { managedSourceKey: null } })
    const unlinked = DevWorkDetailSchema.parse((await read(dev)).json().data)
      .events.find(event => event.kind === 'repository_feedback')
    assert.equal(unlinked?.repositoryFeedbackStatus, 'partial')
    assert.equal(unlinked?.repositoryTriggerId, undefined)
    await prisma.agentTrigger.update({ where: { id: triggerId }, data: { managedSourceKey: 'repository:' + generation } })

    const destination = await prisma.project.create({ data: { organizationId, teamId, name: 'Destination' } })
    await prisma.projectMember.create({ data: { projectId: destination.id, userId } })
    await prisma.projectMember.delete({ where: { projectId_userId: { projectId, userId } } })
    accessibleProjectIds = [destination.id]
    try {
      await prisma.task.update({ where: { id: taskId }, data: { projectId: destination.id } })
      await prisma.taskEvent.create({ data: { taskId, eventType: 'dev_start_refused',
        payload: { reason: 'pinned_elsewhere' } } })
      const moved = await read(dev)
      assert.equal(moved.statusCode, 200, moved.body)
      assert.doesNotMatch(moved.body, new RegExp(triggerId + '|repository_feedback'))
      const journal = await read(activity)
      assert.equal(journal.statusCode, 200, journal.body)
      assert.ok(!TicketActivityPageSchema.parse(journal.json().data).entries.some(event => event.kind === 'repository_feedback_partial'))
      assert.equal((await read(directory)).statusCode, 404)
      assert.equal((await read(directory + '/history')).statusCode, 404)
    } finally {
      accessibleProjectIds = [projectId]
      await prisma.task.update({ where: { id: taskId }, data: { projectId } })
      await prisma.projectMember.create({ data: { projectId, userId } })
    }
  })
  it('pre-approves reachable team CTO / project-operator agents when registering T3 Code for Dev', async () => {
    const url = '/api/v1/executors/dev/environments'
    const other = await prisma.team.create({ data: { projectId, name: 'Other team ' + randomUUID().slice(0, 6) } })
    await prisma.teamMember.create({ data: { teamId: other.id, userId } })
    const catalog = await prisma.mcpCatalogEntry.createMany({ skipDuplicates: true, data: { id: DEV_T3_CATALOG_ID,
      name: 'nessie-t3-code', label: 'T3 Code', description: 'Fixture', protocol: 'http', authMethod: 'oauth2',
      createdBy: userId, defaultTransportConfig: {} } })
    const instance = await prisma.mcpServerInstance.create({ data: {
      organizationId, catalogEntryId: DEV_T3_CATALOG_ID, scopeType: 'user', scopeId: userId, installedBy: userId,
      accountLabel: 'Preapproval ' + randomUUID(),
      transportConfig: { transport: 'http', url: 'https://preapprove.example.test/mcp' }, lifecycleState: 'active',
    } })
    await prisma.$transaction(tx => projectMcpToolDescriptors(tx, {
      organizationId, instance, descriptors: [DEV_T3_GRANT],
      classify: () => ({ requiresExplicitGrant: true, metadata: { devThreadGrant: true } }),
    }))
    const entry = await prisma.toolRegistryEntry.findFirstOrThrow({ where: { mcpInstanceId: instance.id } })
    const mk = (name: string, extra: Record<string, unknown>) => prisma.agent.create({ data: {
      organizationId, teamId, projectId, ownerUserId: userId, name: name + ' ' + randomUUID().slice(0, 6),
      agentKind: 'shared', visibility: 'team', ...extra,
    } })
    const cto = await mk('CTO', { toolPolicy: { project_operator: true } })
    const banned = await mk('Banned CTO', { toolPolicy: { project_operator: true, dev_thread_start: false } })
    const privateCto = await mk('Private CTO', { visibility: 'private', toolPolicy: { project_operator: true } })
    const ordinary = await mk('Ordinary', { toolPolicy: {} })
    const otherTeamCto = await mk('Other Team CTO', { teamId: other.id, toolPolicy: { project_operator: true } })
    try {
      const created = await app.inject({ method: 'POST', url, payload: { instanceId: instance.id, machineId: null } })
      assert.equal(created.statusCode, 200, created.body)
      assert.deepEqual(created.json().data.agents, [{ id: cto.id, name: cto.name }])
      assert.deepEqual(await devThreadGrantees(prisma, instance.id, organizationId), [cto.id])
      await setAgentToolPolicyForRegistryEntry(prisma, { organizationId, agentId: cto.id,
        actorUserId: userId, actorTeamId: teamId, toolRegistryEntryId: entry.id, enabled: false })
      const afterRevoke = await app.inject({ method: 'GET', url })
      assert.equal(afterRevoke.statusCode, 200, afterRevoke.body)
      const createdId = created.json().data.id
      const env = afterRevoke.json().data.environments.find((item: { id: string }) => item.id === createdId)
      assert.deepEqual(env?.agents, [])
    } finally {
      await prisma.devEnvironment.deleteMany({ where: { instanceId: instance.id } })
      await prisma.mcpServerInstance.delete({ where: { id: instance.id } })
      const createdAgentIds = [cto.id, banned.id, privateCto.id, ordinary.id, otherTeamCto.id]
      await prisma.agent.deleteMany({ where: { id: { in: createdAgentIds } } })
      if (catalog.count) await prisma.mcpCatalogEntry.delete({ where: { id: DEV_T3_CATALOG_ID } })
      await prisma.team.delete({ where: { id: other.id } })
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
