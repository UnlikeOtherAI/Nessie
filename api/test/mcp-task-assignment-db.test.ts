import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import { seedTicketPublication } from '../../packages/team-admin/test/ticket-publication-db-fixture.js'
import { buildNessieMcpServer, nessieMcpTools } from '../src/mcp/server.js'
import { readMcpTaskAssignees } from '../src/mcp/task-assignees.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { McpScopeError } from '../src/mcp/scopes.js'
import { createUoaIdentityDirectory } from '../src/services/uoa-identity-directory.js'
import { getTask } from '../src/services/tasks.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

test('assignment tools check their scope before reading any ticket or directory', async () => {
  for (const name of ['nessie_task_assign', 'nessie_task_assignee_list']) {
    const tool = nessieMcpTools().find(tool => tool.name === name)!
    assert.ok(tool)
    await assert.rejects(() => tool.run({ scopes: [] } as never, { taskId: randomUUID() }), McpScopeError)
  }
})

dbTest('paired MCP discovers selected-team assignees and assigns/unassigns through the real ticket service', async t => {
  const s = await seedTicketPublication()
  const task = await s.prisma.task.create({ data: { organizationId: s.org.id, projectId: s.project.id,
    boardId: s.board.id, title: 'MCP assignment' } })
  const other = await s.prisma.user.create({ data: { email: `${randomUUID()}@example.test` } })
  t.after(async () => {
    await s.prisma.agent.deleteMany({ where: { ownerUserId: other.id } })
    await s.prisma.organizationMember.deleteMany({ where: { userId: other.id } })
    await s.prisma.user.delete({ where: { id: other.id } })
    await s.cleanup()
  })
  await s.prisma.organizationMember.create({ data: { organizationId: s.org.id, userId: other.id } })
  const privateAgent = await s.prisma.agent.create({ data: { name: 'Another owner private agent',
    visibility: 'private', organizationId: s.org.id, teamId: s.team.id, ownerUserId: other.id } })
  const directory = createUoaIdentityDirectory({ loadPage: async () => { throw new Error('No UOA for local fixture') } })
  const actorContext = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: s.user.id },
    tenant: { organizationId: s.org.id, teamId: s.team.id }, actionContext: { requestId: 'mcp-assignment' } })
  const personDisplays = createLivePersonDisplayResolver()
  const published: unknown[] = []
  let reachable = true
  const context: McpToolContext = { actorContext, prisma: s.prisma, personDisplays,
    encryptionKeyRing: { activeVersion: 'test', keys: { test: 'synthetic-assignment-key' } },
    scopes: ['boards_read', 'boards_write'], taskEventOrigin: { kind: 'token', keyId: 'paired-assignment' },
    taskAssignees: () => readMcpTaskAssignees(s.prisma, context.actorContext, directory),
    getTask: id => reachable ? getTask(s.prisma, id, s.org.id, { accessibleProjectIds: [s.project.id],
      actorUserId: s.user.id, teamId: s.team.id }, s.user.id, undefined, personDisplays) : Promise.resolve(null),
    checkPolicy: async () => ({ allowed: true, reasonCode: 'ALLOWED' }),
    isProjectAccessibleToActor: async () => true, knowledge: null, spreadsheet: null,
    realtime: { publishWs: async (_scope, event) => { published.push(event); return {} as never } } }
  const server = buildNessieMcpServer({ contextIn: async () => ({ context }), teams: [] })
  const client = new Client({ name: 'assignment-client', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  t.after(async () => { await client.close(); await server.close() })
  await server.connect(service)
  await client.connect(caller)
  const advertised = nessieMcpTools().map(tool => tool.name)
  assert.ok(advertised.includes('nessie_task_assignee_list') && advertised.includes('nessie_task_assign'))
  const call = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args })
  const listing = await call('nessie_task_assignee_list', { taskId: task.id })
  assert.equal(listing.isError, false, JSON.stringify(listing))
  const choices = await context.taskAssignees!()
  assert.ok(choices.people.some(person => person.id === s.user.id))
  assert.equal(choices.people.some(person => person.id === other.id), false, 'Other-team people are excluded')
  assert.ok(choices.agents.some(agent => agent.id === s.agent.id))
  assert.equal(choices.agents.some(agent => agent.id === privateAgent.id), false)
  for (const assignee of [{ kind: 'user', id: s.user.id }, { kind: 'agent', id: s.agent.id }, null]) {
    const result = await call('nessie_task_assign', { taskId: task.id, assignee })
    assert.equal(result.isError, false, JSON.stringify(result))
    const updated = await s.prisma.task.findUniqueOrThrow({ where: { id: task.id } })
    assert.equal(updated.assigneeUserId, assignee?.kind === 'user' ? s.user.id : null)
    assert.equal(updated.assigneeAgentId, assignee?.kind === 'agent' ? s.agent.id : null)
  }
  assert.equal(published.length, 3)
  const events = await s.prisma.taskEvent.findMany({ where: { taskId: task.id } })
  assert.ok(events.some(event => (event.payload as { origin?: { keyId?: string } }).origin?.keyId === 'paired-assignment'))
  for (const assignee of [{ kind: 'user', id: other.id }, { kind: 'agent', id: privateAgent.id }]) {
    const refused = await call('nessie_task_assign', { taskId: task.id, assignee })
    assert.match(JSON.stringify(refused), /Choose a current ticket assignee/)
  }
  reachable = false
  assert.match(JSON.stringify(await call('nessie_task_assign', { taskId: task.id, assignee: null })), /not found|can reach/)
  reachable = true
  context.actorContext = { ...actorContext, tenant: { ...actorContext.tenant, teamId: randomUUID() } }
  assert.equal((await call('nessie_task_assign', { taskId: task.id, assignee: null })).isError, true)
  context.actorContext = actorContext
  const load = context.taskAssignees
  context.taskAssignees = async () => { throw new Error('Canonical directory unavailable') }
  assert.equal((await call('nessie_task_assign', { taskId: task.id,
    assignee: { kind: 'user', id: s.user.id } })).isError, true)
  context.taskAssignees = load
  assert.equal(published.length, 3)
  await s.prisma.boardSource.update({ where: { id: s.source.id }, data: { writeMode: 'read_only' } })
  const refused = await call('nessie_task_assign', { taskId: s.task.id, assignee: null })
  assert.match(JSON.stringify(refused), /read.only/i)
  assert.equal((await s.prisma.task.findUniqueOrThrow({ where: { id: s.task.id } })).assigneeAgentId, s.agent.id)
  await s.prisma.boardSource.update({ where: { id: s.source.id }, data: { writeMode: 'read_write' } })
  const unlinked = await call('nessie_task_assign', { taskId: s.task.id, assignee: { kind: 'user', id: s.user.id } })
  assert.match(JSON.stringify(unlinked), /ASSIGNEE_NOT_LINKED/)
  assert.equal((await s.prisma.task.findUniqueOrThrow({ where: { id: s.task.id } })).assigneeAgentId, s.agent.id)
  const remove = (taskId: string) => call('nessie_tool_run_delete', { name: 'nessie_task_delete', arguments: { taskId } })
  assert.match(JSON.stringify(await remove(s.task.id)), /EXTERNAL_TICKET/)
  reachable = false
  assert.match(JSON.stringify(await remove(task.id)), /not found|can reach/)
  reachable = true
  assert.ok(await s.prisma.task.findUnique({ where: { id: task.id } }))
  context.actorContext = { ...actorContext, tenant: { ...actorContext.tenant, teamId: randomUUID() } }
  assert.match(JSON.stringify(await remove(task.id)), /not found|can reach/)
  context.actorContext = actorContext
  const removed = await remove(task.id)
  assert.match(JSON.stringify(removed), /deleted/, JSON.stringify(removed))
  assert.equal(await s.prisma.task.findUnique({ where: { id: task.id } }), null)
  assert.equal(await s.prisma.auditLog.count({ where: { action: 'task.delete', resourceId: task.id } }), 1)
  assert.match(JSON.stringify(await remove(task.id)), /not found|can reach/)

})
