import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { registerBoardSourceAdapter, clearBoardSourceAdapters, type BoardSourceAdapter,
  type NormalisedItem } from '@nessie/board-sources'
import { seedLocalBoardSourceAuthority } from '../../packages/team-admin/test/board-source-local-authority-fixture.js'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import { managedFixture } from '../../packages/team-admin/test/linear-route-lifecycle-fixture.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { getTask } from '../src/services/tasks.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('paired MCP managed edits/moves forward canonical identity, keep real audit actor and refuse missing scope/team', async t => {
  const s = await managedFixture()
  t.after(s.cleanup)
  const keyRing = { activeVersion: 'test', keys: { test: 'mcp-managed-synthetic-secret' } }
  const { humanAuthority } = await seedLocalBoardSourceAuthority(s.prisma, {
    connectionId: s.connection.id, projectId: s.project.id, userId: s.user.id, encryption: keyRing,
  })
  const link = await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })
  let fresh: NormalisedItem = { externalId: link.externalId, externalKey: link.externalKey, url: link.externalUrl,
    title: s.task.title, description: null, stateId: 'todo', stateName: 'Todo', priority: null, dueDate: null,
    assignee: null, labels: [], fields: {}, archived: false, providerArchived: false, externalProjectId: null,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
  let effects = 0
  registerBoardSourceAdapter('linear', () => ({ provider: 'linear',
    allowedHosts: ['api.linear.app'], auth: { apiKey: {
      form: { createUrl: 'https://linear.app/settings/api', createLabel: 'Create key', fields: [] },
      verify: async () => { throw new Error('No authentication effect in this synthetic fixture') },
    } },
    describeContainer: async () => ({ fields: [], members: [], states: [
      { id: 'todo', name: 'Todo', suggestedCategory: 'todo' },
      { id: 'canceled', name: 'Canceled', suggestedCategory: 'archived' }] }),
    fetchItems: async () => [fresh], applyChange: async (_ctx, _container, _issue, change, options) => {
      await options?.beforeEffect?.()
      effects += 1
      fresh = { ...fresh, ...(change.title !== undefined ? { title: change.title } : {}),
        ...(change.stateId ? { stateId: change.stateId, stateName: 'Canceled', archived: true } : {}) }
      return fresh
    },
  }) as BoardSourceAdapter)
  t.after(clearBoardSourceAdapters)
  const actorContext = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: s.user.id },
    tenant: { organizationId: s.org.id, teamId: s.team.id }, actionContext: { requestId: 'mcp-managed' } })
  const context: McpToolContext = { actorContext, encryptionKeyRing: keyRing, prisma: s.prisma,
    humanAuthority,
    scopes: ['boards_write'], taskEventOrigin: { kind: 'token', keyId: 'paired-agent-access' },
    checkPolicy: async () => ({ allowed: true, reasonCode: 'ALLOWED' }),
    getTask: taskId => getTask(s.prisma, taskId, s.org.id, { accessibleProjectIds: [s.project.id],
      actorUserId: s.user.id, teamId: context.actorContext.tenant.teamId! }, s.user.id, undefined,
    createLivePersonDisplayResolver()),
    isProjectAccessibleToActor: async () => true, knowledge: null, spreadsheet: null }
  const server = buildNessieMcpServer({ contextIn: async () => ({ context }), teams: [] })
  const client = new Client({ name: 'managed-paired-agent', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  t.after(async () => { await client.close(); await server.close() })
  await server.connect(service)
  await client.connect(caller)
  const edited = await client.callTool({ name: 'nessie_task_update', arguments: {
    taskId: s.task.id, title: 'Updated through paired MCP' } })
  assert.equal(edited.isError, false, JSON.stringify(edited.content))
  assert.equal((await s.prisma.task.findUniqueOrThrow({ where: { id: s.task.id } })).title, fresh.title)
  const canceled = await s.prisma.boardColumn.findFirstOrThrow({ where: { boardId: s.board.id,
    stateBindings: { array_contains: [{ sourceId: s.source.id, externalStateId: 'canceled' }] } } })
  const moved = await client.callTool({ name: 'nessie_task_move', arguments: {
    taskId: s.task.id, columnId: canceled.id } })
  assert.equal(moved.isError, false, JSON.stringify(moved.content))
  const task = await s.prisma.task.findUniqueOrThrow({ where: { id: s.task.id } })
  assert.equal(task.status, 'cancelled')
  assert.equal(task.projectId, s.project.id)
  assert.equal(task.boardId, s.board.id)
  const event = await s.prisma.taskEvent.findFirstOrThrow({ where: { taskId: s.task.id,
    eventType: 'status_changed' }, orderBy: { createdAt: 'desc' } })
  assert.equal((event.payload as { by: string }).by, s.user.id)
  assert.deepEqual((event.payload as { origin: unknown }).origin, context.taskEventOrigin)
  assert.equal(effects, 2)
  context.scopes = ['boards_read']
  assert.equal((await client.callTool({ name: 'nessie_task_update', arguments: {
    taskId: s.task.id, title: 'Refused scope' } })).isError, true)
  context.scopes = ['boards_write']
  context.actorContext = { ...actorContext, tenant: { ...actorContext.tenant, teamId: randomUUID() } }
  assert.equal((await client.callTool({ name: 'nessie_task_update', arguments: {
    taskId: s.task.id, title: 'Refused team' } })).isError, true)
  assert.equal(effects, 2)
  assert.equal((await s.prisma.task.findUniqueOrThrow({ where: { id: s.task.id } })).title,
    'Updated through paired MCP')
})
