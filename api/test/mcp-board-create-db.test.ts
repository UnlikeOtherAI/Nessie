import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createLivePersonDisplayResolver, isProjectAccessibleToUser, seedBoardTaskTypes } from '@nessie/team-admin'
import { seedTicketPublication } from '../../packages/team-admin/test/ticket-publication-db-fixture.js'
import { McpScopeError } from '../src/mcp/scopes.js'
import { buildNessieMcpServer, nessieMcpTools } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { PROJECT_NOT_REACHABLE } from '../src/mcp/tools/boards.js'
import {
  mintAgentAccessCredential, revokeAgentAccessCredential, verifyAgentAccessCredential,
} from '../src/services/mcp-agent/agent-credential.js'
import { admitAgentTeam } from '../src/services/mcp-agent/agent-teams.js'
import { getTask } from '../src/services/tasks.js'
import { connectFullRegistry } from './mcp-full-registry-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const name = 'nessie_board_create'
const tool = nessieMcpTools().find(t => t.name === name)!
const write = 'nessie_tool_run_write'
const read = 'nessie_tool_run_read'
type Args = Record<string, unknown>
type Created = {
  board: { id: string; name: string; columns: { id: string; name: string; category: string }[] }
  types: { id: string; name: string; role: string }[]
  boardUrl: string
}

test('Projects lists board creation once and serves its strict schema by name', async t => {
  const mcp = await connectFullRegistry({ scopes: ['boards_write'] })
  t.after(mcp.close)
  const section = await mcp.call('nessie_tool_section_get', { section: 'projects' })
  assert.deepEqual((section.payload.tools as Args[]).filter(tool => tool.name === name),
    [{ name, effect: 'write', title: tool.title }])
  assert.match(String(section.payload.skill), /nessie_board_create/)
  assert.ok(!(await mcp.client.listTools()).tools.some(tool => tool.name === name))
  const described = await mcp.call('nessie_tool_section_get', { tools: [name] })
  const [{ inputSchema }] = described.payload.tools as { inputSchema: {
    properties: Args; required: string[]; additionalProperties: boolean
  } }[]
  assert.equal(inputSchema.additionalProperties, false)
  assert.deepEqual(inputSchema.required.sort(), ['idempotencyKey', 'name', 'projectId'])
  assert.deepEqual(Object.keys(inputSchema.properties).sort(), ['copyFromBoardId', 'idempotencyKey', 'name', 'projectId', 'teamId'])
})

const fixture = async (t: TestContext) => {
  const s = await seedTicketPublication()
  const { prisma, org, project, user, team } = s
  const input = { name: 'Release', projectId: project.id, idempotencyKey: randomUUID() }
  const keys = [input.idempotencyKey]
  const fresh = () => {
    const idempotencyKey = randomUUID()
    keys.push(idempotencyKey)
    return { ...input, idempotencyKey }
  }
  t.after(async () => {
    await prisma.boardCreationReceipt.deleteMany({ where: { key: { in: keys } } })
    await s.cleanup()
  })
  await prisma.projectMember.create({ data: { projectId: team.projectId, userId: user.id, role: 'member' } })
  const { token, credential } = await mintAgentAccessCredential(prisma, {
    organizationId: org.id, projectId: team.projectId, teamId: team.id, userId: user.id,
    label: 'Board creation test', scopes: ['boards_read', 'boards_write'],
  })
  const verified = await verifyAgentAccessCredential(prisma, token)
  assert.ok(verified.ok)
  const personDisplays = createLivePersonDisplayResolver()
  const published: unknown[] = []
  const context: McpToolContext = {
    actorContext: verified.actorContext, prisma, personDisplays, scopes: verified.scopes,
    encryptionKeyRing: { activeVersion: 'test', keys: { test: 'test-board-create' } },
    knowledge: null, spreadsheet: null, taskEventOrigin: { kind: 'token', keyId: 'test-board-create' },
    checkPolicy: async () => ({ allowed: true, reasonCode: 'ALLOWED' }),
    isProjectAccessibleToActor: (actor, id) => isProjectAccessibleToUser(prisma, {
      organizationId: org.id, userId: actor.actor.actorId, teamId: actor.tenant.teamId!, isOrganizationAdmin: false,
    }, id),
    getTask: id => getTask(prisma, id, org.id, { accessibleProjectIds: [project.id], actorUserId: user.id,
      teamId: team.id }, user.id, undefined, personDisplays),
    teamUrl: async path => 'https://acme.nessie.works/product' + path,
    realtime: { publishWs: async (_scope, event) => { published.push(event); return {} as never } },
  }
  const home = { teamId: team.id, projectId: team.projectId, name: team.name, home: true }
  const server = buildNessieMcpServer({ teams: [home], scopes: context.scopes, contextIn: async () => {
    const current = await verifyAgentAccessCredential(prisma, token)
    if (!current.ok) return { code: current.code, error: current.message }
    const admitted = await admitAgentTeam(prisma, { base: current.actorContext, team: home })
    if (!admitted.ok) return { code: admitted.code, error: admitted.message }
    return { context: { ...context, actorContext: admitted.actorContext } }
  } })
  const client = new Client({ name: 'board-create', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  t.after(async () => { await client.close(); await server.close() })
  await server.connect(service)
  await client.connect(caller)
  const call = (name: string, args: Args) => client.callTool({ name, arguments: args })
  const run = async <T>(runner: string, name: string, args: Args): Promise<T> => {
    const response = await call(runner, { name, arguments: args })
    assert.equal(response.isError, false, JSON.stringify(response))
    return JSON.parse((response.content as { text: string }[])[0].text) as T
  }
  const count = () => prisma.board.count({ where: { organizationId: org.id } })
  return { ...s, input, fresh, call, run, context, published, count,
    revoke: () => revokeAgentAccessCredential(prisma, { credentialId: credential.id, organizationId: org.id }) }
}

dbTest('direct calls and the write runner reject unknown fields, invalid ids, names and missing scope', async t => {
  const f = await fixture(t)
  for (const invalid of [{ style: 'kanban' }, { iconEmoji: '🚀' }, { emoji: '🚀' }, { unknown: true },
    { name: ' ' }, { name: 'x'.repeat(121) }, { projectId: 'bad' }, { idempotencyKey: 'bad' },
    { idempotencyKey: undefined }, { copyFromBoardId: 'bad' }]) {
    const args = { ...f.input, ...invalid }
    assert.match(JSON.stringify(await tool.run(f.context, args)), /MCP_TOOL_INPUT_INVALID/)
    assert.equal((await f.call(name, args)).isError, true)
    assert.match(JSON.stringify(await f.call(write, { name, arguments: args })), /MCP_TOOL_INPUT_INVALID/)
  }
  f.context.scopes = ['boards_read']
  await assert.rejects(tool.run(f.context, f.input), McpScopeError)
  assert.equal((await f.call(write, { name, arguments: f.input })).isError, true)
  assert.equal(await f.count(), 1)
})

dbTest('the selected team, active project, membership and same-project source gate every write', async t => {
  const f = await fixture(t)
  const { prisma, project, org, team, user, input, context } = f
  const other = await prisma.project.create({ data: { name: 'Other', organizationId: org.id, teamId: team.id } })
  const remote = await prisma.project.create({ data: { name: 'Remote', organizationId: org.id } })
  await prisma.team.create({ data: { name: 'Other team', projectId: remote.id } })
  const refused = { error: PROJECT_NOT_REACHABLE }
  for (const projectId of [randomUUID(), other.id, remote.id]) {
    assert.deepEqual(await tool.run(context, { ...input, projectId }), refused)
  }
  const before = await f.count()
  for (const source of [other, remote]) {
    const board = await prisma.board.create({ data: { name: 'Hidden', projectId: source.id, organizationId: org.id, position: 0 } })
    const result = await tool.run(context, { ...input, copyFromBoardId: board.id })
    assert.deepEqual(result, await tool.run(context, { ...input, copyFromBoardId: randomUUID() }))
    assert.match(JSON.stringify(result), /Board not found/)
  }
  await prisma.project.update({ where: { id: project.id }, data: { visibility: 'public' } })
  await prisma.projectMember.deleteMany({ where: { userId: user.id, projectId: project.id } })
  assert.deepEqual(await tool.run(context, input), refused)
  // Even a wider read predicate cannot grant project modification rights.
  assert.deepEqual(await tool.run({ ...context, isProjectAccessibleToActor: async () => true }, input), refused)
  assert.equal(await f.count(), before + 2)
  assert.equal(await prisma.boardCreationReceipt.findUnique({ where: { key: input.idempotencyKey } }), null)
})

dbTest('a paired client creates a board, epic, child, checklist and Eval and reads them back', async t => {
  const { run, input, prisma, user } = await fixture(t)
  const { board, types, boardUrl } = await run<Created>(write, name, input)
  assert.equal(board.name, input.name)
  assert.equal(boardUrl, `https://acme.nessie.works/product/projects/${input.projectId}/board?board=${board.id}`)
  assert.equal((await prisma.board.findUniqueOrThrow({ where: { id: board.id } })).createdByUserId, user.id)
  assert.deepEqual(board.columns.map(c => c.category), ['todo', 'in_progress', 'review', 'done'])
  assert.ok(board.columns.every(c => c.id && c.name))
  const type = types.find(type => type.role === 'epic')!
  assert.equal(type.name, 'Epic')
  const target = { projectId: input.projectId, boardId: board.id }
  type Ticket = { task: { id: string; title: string; parentTaskId: string | null } }
  const epic = await run<Ticket>(write, 'nessie_task_create', { ...target, title: 'Launch', typeId: type.id })
  const child = await run<Ticket>(write, 'nessie_task_create', { ...target, title: 'Package', parentTaskId: epic.task.id })
  const taskId = child.task.id
  await run(write, 'nessie_task_checklist_write', { taskId, change: {
    action: 'create', title: 'Checks', steps: [{ title: 'Install' }],
  } })
  await run(write, 'nessie_task_evals_write', { taskId, change: { action: 'add', title: 'Opens offline' } })
  const opened = await run<{ epics: { id: string }[] }>(read, 'nessie_board_get', target)
  assert.deepEqual(opened.epics.map(e => e.id), [epic.task.id])
  assert.equal((await run<Ticket>(read, 'nessie_task_get', { taskId })).task.parentTaskId, epic.task.id)
  const list = await run<{ checklist: { steps: { title: string }[] } }>(read, 'nessie_task_checklist_read', { taskId })
  assert.equal(list.checklist.steps[0].title, 'Install')
  const result = await run<{ evals: { evals: { title: string }[] } }>(read, 'nessie_task_evals_read', { taskId })
  assert.equal(result.evals.evals[0].title, 'Opens offline')
})

dbTest('concurrent retries commit once, preserve source bindings and leave existing boards and mirrors alone', async t => {
  const f = await fixture(t)
  const { prisma, project, board, source } = f
  const stateBindings = [{ sourceId: source.id, externalStateId: 'incoming' }]
  await prisma.boardColumn.create({ data: { name: 'Inbox', category: 'todo', position: 0, stateBindings,
    boardId: board.id, organizationId: f.org.id } })
  await prisma.$transaction(tx => seedBoardTaskTypes(tx, board))
  await prisma.taskType.updateMany({ where: { boardId: board.id, role: 'epic' }, data: { name: 'Milestone' } })
  const snapshot = async () => ({
    board: await prisma.board.findUnique({ where: { id: board.id }, include: { columns: true, taskTypes: true } }),
    sources: await prisma.boardSource.findMany({ where: { projectId: project.id } }),
    links: await prisma.taskExternalLink.findMany({ where: { organizationId: f.org.id } }),
  })
  const before = await snapshot()
  const args = { ...f.input, copyFromBoardId: board.id }
  const [a, b] = await Promise.all([f.run<Created>(write, name, args), f.run<Created>(write, name, args)])
  assert.deepEqual(a, b)
  assert.deepEqual(await tool.run(f.context, args), a)
  assert.equal(await f.count(), 2)
  assert.equal(f.published.length, 1)
  assert.equal(a.types.find(type => type.role === 'epic')?.name, 'Milestone')
  assert.equal(a.board.columns[0].name, 'Inbox')
  const stored = await prisma.board.findUniqueOrThrow({ where: { id: a.board.id }, include: { columns: true } })
  assert.equal(stored.position, board.position + 1)
  assert.deepEqual(stored.columns[0].stateBindings, stateBindings)
  assert.deepEqual(await snapshot(), before)
})

dbTest('a spent key cannot change inputs, disclose a board across people or teams, or bypass revocation', async t => {
  const f = await fixture(t)
  const { context, input, prisma, project, org } = f
  const created = await f.run<Created>(write, name, input)
  const other = await prisma.project.create({ data: { name: 'Accessible', organizationId: org.id, teamId: f.team.id } })
  await prisma.projectMember.create({ data: { userId: f.user.id, projectId: other.id, role: 'member' } })
  const second = await prisma.user.create({ data: { email: `${randomUUID()}@example.test` } })
  t.after(async () => { await prisma.user.delete({ where: { id: second.id } }); await prisma.$disconnect() })
  await prisma.projectMember.create({ data: { userId: second.id, projectId: project.id, role: 'member' } })
  const actor = context.actorContext
  const otherPerson = { ...context, actorContext: { ...actor, actor: { ...actor.actor, actorId: second.id } } }
  const conflict = await tool.run(context, { ...input, name: 'Another' })
  assert.match(JSON.stringify(conflict), /already in use/)
  assert.deepEqual(await tool.run(context, { ...input, projectId: other.id }), conflict)
  assert.deepEqual(await tool.run(context, { ...input, copyFromBoardId: f.board.id }), conflict)
  assert.deepEqual(await tool.run(otherPerson, input), conflict)
  const anotherTeam = { ...context, actorContext: { ...actor, tenant: { ...actor.tenant, teamId: randomUUID() } } }
  assert.deepEqual(await tool.run(anotherTeam, input), { error: PROJECT_NOT_REACHABLE })
  assert.ok(!JSON.stringify(conflict).includes(created.board.id))
  await prisma.projectMember.deleteMany({ where: { userId: f.user.id, projectId: project.id } })
  assert.deepEqual(await tool.run(context, input), { error: PROJECT_NOT_REACHABLE })
  assert.equal(await f.count(), 2)
})

dbTest('team departure and credential revocation block new writes and replays before dispatch', async t => {
  const f = await fixture(t)
  await f.run<Created>(write, name, f.input)
  await f.prisma.teamMember.deleteMany({ where: { teamId: f.team.id, userId: f.user.id } })
  for (const args of [f.input, f.fresh()]) {
    assert.match(JSON.stringify(await f.call(write, { name, arguments: args })), /AGENT_TEAM_REVOKED/)
  }
  await f.prisma.teamMember.create({ data: { teamId: f.team.id, userId: f.user.id } })
  assert.ok(await f.revoke())
  for (const args of [f.input, f.fresh()]) {
    assert.match(JSON.stringify(await f.call(write, { name, arguments: args })), /AGENT_CREDENTIAL_REVOKED/)
  }
  assert.equal(await f.count(), 2)
})
