import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { isAdminActor } from '@nessie/schemas'
import { createLivePersonDisplayResolver, isProjectAccessibleToUser, seedBoardTaskTypes } from '@nessie/team-admin'
import { seedTicketPublication } from '../../packages/team-admin/test/ticket-publication-db-fixture.js'
import { McpScopeError } from '../src/mcp/scopes.js'
import { buildNessieMcpServer, nessieMcpTools } from '../src/mcp/server.js'
import { teamUrlFor } from '../src/mcp/team-url.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { PROJECT_NOT_REACHABLE } from '../src/mcp/tools/boards.js'
import {
  mintAgentAccessCredential, revokeAgentAccessCredential, verifyAgentAccessCredential,
} from '../src/services/mcp-agent/agent-credential.js'
import { admitAgentTeam, agentConnectionTeams } from '../src/services/mcp-agent/agent-teams.js'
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
  boardUrl?: string
  archived?: true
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
  const fresh = () => ({ ...input, idempotencyKey: randomUUID() })
  t.after(s.cleanup)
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
    actorContext: verified.actorContext, prisma, personDisplays, scopes: verified.scopes, cursorSecret: randomUUID(),
    encryptionKeyRing: { activeVersion: 'test', keys: { test: 'test-board-create' } },
    knowledge: null, spreadsheet: null, taskEventOrigin: { kind: 'token', keyId: 'test-board-create' },
    checkPolicy: async () => ({ allowed: true, reasonCode: 'ALLOWED' }),
    isProjectAccessibleToActor: (actor, id) => isProjectAccessibleToUser(prisma, {
      organizationId: org.id, userId: actor.actor.actorId, teamId: actor.tenant.teamId!,
      isOrganizationAdmin: isAdminActor(actor),
    }, id),
    getTask: id => getTask(prisma, id, org.id, { accessibleProjectIds: [project.id], actorUserId: user.id,
      teamId: team.id }, user.id, undefined, personDisplays),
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
  const receipts = () => prisma.boardCreationReceipt.findMany({ where: { organizationId: org.id } })
  const audits = () => prisma.auditLog.findMany({ where: { organizationId: org.id, action: 'board.created' } })
  return { ...s, input, fresh, call, run, context, published, count, receipts, audits, credential,
    revoke: () => revokeAgentAccessCredential(prisma, { credentialId: credential.id, organizationId: org.id }) }
}

dbTest('direct calls and the write runner reject unknown fields, invalid ids, names and missing scope', async t => {
  const f = await fixture(t)
  for (const invalid of [{ style: 'kanban' }, { iconEmoji: '🚀' }, { emoji: '🚀' }, { unknown: true },
    { name: '' }, { name: 'x'.repeat(121) }, { projectId: 'bad' }, { idempotencyKey: 'bad' },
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
  assert.deepEqual(await f.receipts(), [])
  assert.deepEqual(await f.audits(), [])
})

dbTest('a paired client creates a board, epic, child, checklist and Eval and reads them back', async t => {
  const { run, input, prisma, user, board: original } = await fixture(t)
  const created = await run<Created>(write, name, input)
  const { board, types } = created
  assert.equal(board.name, input.name)
  assert.ok(!('boardUrl' in created))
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
  assert.deepEqual(await run(write, name, input), created)
  const directory = await run<{ boards: { id: string }[] }>(read, 'nessie_board_list', { projectId: input.projectId })
  assert.deepEqual(directory.boards.map(b => b.id).sort(), [original.id, board.id].sort())
  const tickets = await run<{ tasks: { id: string }[]; hasMore: boolean }>(read, 'nessie_task_search', target)
  assert.equal(tickets.hasMore, false)
  assert.deepEqual(tickets.tasks.map(task => task.id).sort(), [epic.task.id, taskId].sort())
  const opened = await run<{ epics: { id: string }[] }>(read, 'nessie_board_get', target)
  assert.deepEqual(opened.epics.map(e => e.id), [epic.task.id])
  assert.equal((await run<Ticket>(read, 'nessie_task_get', { taskId })).task.parentTaskId, epic.task.id)
  const list = await run<{ checklist: { steps: { title: string }[] } }>(read, 'nessie_task_checklist_read', { taskId })
  assert.deepEqual(list.checklist.steps.map(step => step.title), ['Install'])
  const result = await run<{ evals: { evals: { title: string }[] } }>(read, 'nessie_task_evals_read', { taskId })
  assert.deepEqual(result.evals.evals.map(item => item.title), ['Opens offline'])
})

dbTest('copy retries ignore UUID case, preserve source bindings and leave existing boards and mirrors alone', async t => {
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
  const a = await f.run<Created>(write, name, args)
  assert.deepEqual(await f.run(write, name, {
    ...args, copyFromBoardId: board.id.toUpperCase(), idempotencyKey: args.idempotencyKey.toUpperCase(),
  }), a)
  assert.equal(await f.count(), 2)
  assert.equal(f.published.length, 2)
  assert.equal(a.types.find(type => type.role === 'epic')?.name, 'Milestone')
  assert.equal(a.board.columns[0].name, 'Inbox')
  const stored = await prisma.board.findUniqueOrThrow({ where: { id: a.board.id }, include: { columns: true } })
  assert.equal(stored.position, board.position + 1)
  assert.deepEqual(stored.columns[0].stateBindings, stateBindings)
  assert.deepEqual(await snapshot(), before)
})

dbTest('a spent key binds the request and cannot bypass revocation or reserve a key for another person', async t => {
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
  const separate = await tool.run(otherPerson, input) as Created
  assert.notEqual(separate.board.id, created.board.id)
  const anotherTeam = { ...context, actorContext: { ...actor, tenant: { ...actor.tenant, teamId: randomUUID() } } }
  assert.deepEqual(await tool.run(anotherTeam, input), { error: PROJECT_NOT_REACHABLE })
  assert.ok(!JSON.stringify(conflict).includes(created.board.id))
  await prisma.projectMember.deleteMany({ where: { userId: f.user.id, projectId: project.id } })
  assert.deepEqual(await tool.run(context, input), { error: PROJECT_NOT_REACHABLE })
  assert.equal(await f.count(), 3)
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

dbTest('a missing credential, a channel root even for an admin, and an archived source write nothing', async t => {
  const f = await fixture(t)
  const { prisma, org, team, context, input, board } = f
  const base = context.actorContext
  const unpaired = { ...base, actionContext: { ...base.actionContext, agentCredentialId: undefined } }
  const refused = { error: PROJECT_NOT_REACHABLE }
  assert.deepEqual(await tool.run({ ...context, actorContext: unpaired }, input), refused)
  const root = await prisma.project.create({ data: {
    organizationId: org.id, teamId: team.id, name: 'Channels', channelRoot: true,
  } })
  const admin = { ...base, actor: { ...base.actor, roles: ['admin'] } }
  assert.ok(await context.isProjectAccessibleToActor(admin, root.id))
  assert.deepEqual(await tool.run({ ...context, actorContext: admin }, { ...input, projectId: root.id }), refused)
  await prisma.board.update({ where: { id: board.id }, data: { archivedAt: new Date() } })
  assert.deepEqual(await tool.run(context, { ...input, copyFromBoardId: board.id }), {
    error: 'Board not found, or not one this account can reach in this project.',
  })
  assert.equal(await f.count(), 1)
  assert.deepEqual(await f.receipts(), [])
  assert.deepEqual(await f.audits(), [])
  assert.deepEqual(f.published, [])
})

dbTest('an archived replay has no live link and deletion keeps the key spent', async t => {
  const f = await fixture(t)
  const { context, input, prisma } = f
  context.teamUrl = async path => 'https://acme.nessie.works/product' + path
  const { board, types, boardUrl } = await f.run<Created>(write, name, input)
  assert.ok(boardUrl)
  await prisma.board.update({ where: { id: board.id }, data: { archivedAt: new Date() } })
  assert.deepEqual(await f.run(write, name, input), { board, types, archived: true })
  await prisma.board.delete({ where: { id: board.id } })
  assert.deepEqual(await tool.run(context, input), {
    error: 'The board created with this key was deleted. Use a new UUID to create another board.',
  })
  assert.match(JSON.stringify(await tool.run(context, { ...input, name: 'Replacement' })), /already in use/)
  assert.deepEqual((await f.receipts()).map(row => row.boardId), [board.id])
  assert.equal((await f.audits()).length, 1)
  assert.equal(await f.count(), 1)
  assert.equal(f.published.length, 2)
})

dbTest('a second write-only credential starts fresh even with identical inputs', async t => {
  const f = await fixture(t)
  const { prisma, org, team, user, context, input } = f
  const { board } = await f.run<Created>(write, name, input)
  await prisma.board.update({ where: { id: board.id }, data: { name: 'Private rename' } })
  const second = await mintAgentAccessCredential(prisma, {
    organizationId: org.id, projectId: team.projectId, teamId: team.id, userId: user.id,
    label: 'Independent connection', scopes: ['boards_write'],
  })
  const verified = await verifyAgentAccessCredential(prisma, second.token)
  assert.ok(verified.ok)
  const independent = { ...context, actorContext: verified.actorContext, scopes: verified.scopes }
  const fresh = await tool.run(independent, input) as Created
  assert.notEqual(fresh.board.id, board.id)
  assert.equal(fresh.board.name, input.name)
  assert.deepEqual(await tool.run(independent, input), fresh)
  const ids = (await f.receipts()).map(row => row.credentialId).sort()
  assert.deepEqual(ids, [f.credential.id, second.credential.id].sort())
})

dbTest('the same paired connection can use its key independently in another admitted team', async t => {
  const f = await fixture(t)
  const { prisma, org, user, context, input, credential } = f
  const { board } = await f.run<Created>(write, name, input)
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Second' } })
  const team = await prisma.team.create({ data: { name: 'Second team', projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'member' } })
  await prisma.agentAccessCredentialTeam.create({ data: {
    credentialId: credential.id, teamId: team.id, projectId: project.id,
  } })
  const selected = (await agentConnectionTeams(prisma, credential)).find(entry => entry.teamId === team.id)!
  const admitted = await admitAgentTeam(prisma, { base: context.actorContext, team: selected })
  assert.ok(admitted.ok)
  const remote = { ...context, actorContext: admitted.actorContext }
  const args = { ...input, projectId: project.id }
  assert.deepEqual(await tool.run(context, args), { error: PROJECT_NOT_REACHABLE })
  const created = await tool.run(remote, args) as Created
  assert.notEqual(created.board.id, board.id)
  assert.deepEqual(await tool.run(remote, args), created)
  assert.deepEqual((await f.receipts()).map(row => row.teamId).sort(), [team.id, f.team.id].sort())
})

// Hold both target rows until PostgreSQL shows the two connections contending
// on one advisory lock. A project lock alone cannot meet this barrier.
const race = async (t: TestContext, f: Awaited<ReturnType<typeof fixture>>, secondProject: string) => {
  const url = new URL(process.env.DATABASE_URL!)
  url.searchParams.set('connection_limit', '1')
  const clients = [0, 1].map(() => new PrismaClient({ datasourceUrl: url.href }))
  t.after(async () => { await Promise.all(clients.map(client => client.$disconnect())) })
  const [a, b] = await Promise.all(clients.map(async client =>
    (await client.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`)[0].pid))
  assert.notEqual(a, b)
  const projects = [f.project.id, secondProject]
  const { pending, overlapped } = await f.prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM projects WHERE id IN (${projects[0]}::uuid, ${projects[1]}::uuid) FOR UPDATE`
    const pending = Promise.allSettled(clients.map((prisma, i) => tool.run(
      { ...f.context, prisma }, { ...f.input, projectId: projects[i] },
    )))
    const deadline = Date.now() + 2000
    while (Date.now() < deadline) {
      const locks = await tx.$queryRaw<{ waiting: number }[]>`
        SELECT 1 AS waiting FROM pg_locks WHERE locktype = 'advisory' AND pid IN (${a}, ${b})
        GROUP BY classid, objid HAVING count(DISTINCT pid) = 2 AND bool_or(NOT granted)`
      if (locks.length) return { pending, overlapped: true }
      await delay(10)
    }
    return { pending, overlapped: false }
  })
  const results = (await pending).map(result => {
    if (result.status === 'rejected') throw result.reason
    return result.value as Created | { error: string }
  })
  assert.ok(overlapped, 'the second transaction must wait on the scoped advisory lock')
  assert.equal(await f.count(), 2)
  const receipts = await f.receipts()
  assert.equal(receipts.length, 1)
  const audits = await f.audits()
  assert.equal(audits.length, 1)
  const [audit] = audits
  assert.equal(audit.resourceId, receipts[0].boardId)
  assert.equal(audit.actorId, f.user.id)
  assert.equal(audit.teamId, f.team.id)
  assert.deepEqual(audit.metadata, { agentCredentialId: f.credential.id, via: 'mcp_agent_credential' })
  const winner = results.findIndex(result => 'board' in result && result.board.id === audit.resourceId)
  assert.ok(winner >= 0)
  assert.equal(audit.projectId, projects[winner])
  return results
}

dbTest('identical overlapping calls commit one board, receipt and audit, and both repaint', async t => {
  const f = await fixture(t)
  const [a, b] = await race(t, f, f.project.id)
  assert.deepEqual(a, b)
  assert.equal(f.published.length, 2)
})

dbTest('overlapping calls for two writable projects return one board and one key conflict', async t => {
  const f = await fixture(t)
  const results = await race(t, f, f.team.projectId)
  assert.deepEqual(results.filter(result => 'error' in result), [
    { error: 'This idempotency key is already in use. Choose a new UUID for a new board.' },
  ])
  assert.equal(f.published.length, 1)
})

dbTest('teamUrlFor omits an unavailable address and resolves a scoped link on retry', async t => {
  await import('./support/tenant-host-live-fixture.js')
  const f = await fixture(t)
  const { context, input, prisma } = f
  const calls: string[] = []
  let available = false
  const fetchImpl = async (url: URL) => {
    calls.push(url.pathname)
    if (!available) return new Response('{}', { status: 503 })
    return new Response(JSON.stringify({ ok: true, team_slug: 'design', org_slug: 'acme' }))
  }
  const uoaIdentity = { subject: 'person', organizationId: 'org-acme', teamId: 'team-design', tokenVersion: 1 }
  context.teamUrl = teamUrlFor({
    prisma, teamHostBaseDomain: 'nessie.test', rosterDeps: { fetchImpl, resolveHost: async () => ['93.184.216.34'] },
  } as unknown as Parameters<typeof teamUrlFor>[0], {
    ...context.actorContext, actionContext: { ...context.actorContext.actionContext, uoaIdentity },
  })
  const created = await f.run<Created>(write, name, input)
  assert.ok(!('boardUrl' in created))
  // The roster client may retry a transient GET within the first tool call.
  const attempts = calls.length
  assert.ok(attempts > 0)
  available = true
  const replay = await tool.run(context, { ...input, copyFromBoardId: undefined }) as Created
  assert.equal(replay.board.id, created.board.id)
  assert.equal(replay.boardUrl, `https://acme.nessie.test/design/projects/${input.projectId}/board?board=${created.board.id}`)
  assert.equal(calls.length, attempts + 1)
  assert.ok(calls.every(path => path === '/domain/teams/team-design/address'))
})
