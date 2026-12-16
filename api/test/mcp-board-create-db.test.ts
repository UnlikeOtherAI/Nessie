import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { parseAgentId } from '@nessie/schemas'
import { createBoard, removeBoard, seedBoardTaskTypes } from '@nessie/team-admin'
import { McpScopeError } from '../src/mcp/scopes.js'
import { nessieMcpTools } from '../src/mcp/server.js'
import { teamUrlFor } from '../src/mcp/team-url.js'
import { PROJECT_NOT_REACHABLE } from '../src/mcp/tools/boards.js'
import {
  mintAgentAccessCredential, verifyAgentAccessCredential,
} from '../src/services/mcp-agent/agent-credential.js'
import { admitAgentTeam, agentConnectionTeams } from '../src/services/mcp-agent/agent-teams.js'
import { boardCreationFixture as fixture, contendForProjects } from './mcp-board-create-fixture.js'
import { withTeamInterfaces } from './support/team-interface-fakes.js'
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
  assert.deepEqual(await tool.run(otherPerson, input), { error: PROJECT_NOT_REACHABLE })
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

dbTest('a missing credential, a channel root even for an admin, and an archived source write nothing', async t => {
  const f = await fixture(t)
  const { prisma, org, team, context, input } = f
  const base = context.actorContext
  const unpaired = { ...base, actionContext: { ...base.actionContext, agentCredentialId: undefined } }
  const refused = { error: PROJECT_NOT_REACHABLE }
  assert.deepEqual(await tool.run({ ...context, actorContext: unpaired }, input), refused)
  for (const marker of [{ agentId: parseAgentId(f.agent.id) }, { machinePurpose: 'agent.reminder' as const }]) {
    const actorContext = { ...base, actionContext: { ...base.actionContext, ...marker } }
    assert.deepEqual(await tool.run({ ...context, actorContext }, input), refused)
  }
  const root = await prisma.project.create({ data: {
    organizationId: org.id, teamId: team.id, name: 'Channels', channelRoot: true,
  } })
  const admin = { ...base, actor: { ...base.actor, roles: ['admin'] } }
  assert.ok(await context.isProjectAccessibleToActor(admin, root.id))
  assert.deepEqual(await tool.run({ ...context, actorContext: admin }, { ...input, projectId: root.id }), refused)
  const source = await createBoard(prisma, f.project, { name: 'Old' })
  assert.ok('id' in source)
  assert.deepEqual(await removeBoard(prisma, input.projectId, source.id, { action: 'archive' }, f.user.id), { ok: true })
  try {
    assert.deepEqual(await tool.run(context, { ...input, copyFromBoardId: source.id }), {
      error: 'Board not found, or not one this account can reach in this project.',
    })
    assert.equal(await f.count(), 2)
  } finally {
    assert.deepEqual(await removeBoard(prisma, input.projectId, source.id, {
      action: 'delete', confirmed: true,
    }, f.user.id), { ok: true })
  }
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
  assert.deepEqual(await removeBoard(prisma, input.projectId, board.id, { action: 'archive' }, f.user.id), { ok: true })
  assert.deepEqual(await f.run(write, name, input), { board, types, archived: true })
  assert.deepEqual(await removeBoard(prisma, input.projectId, board.id, { action: 'delete', confirmed: true }, f.user.id), { ok: true })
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
  const projects = [f.project.id, secondProject]
  const results = await contendForProjects(t, f, projects, (prisma, i) => tool.run(
    { ...f.context, prisma }, { ...f.input, projectId: projects[i] },
  ), 'key') as (Created | { error: string })[]
  assert.equal(await f.count(), 2)
  const receipts = await f.receipts()
  assert.equal(receipts.length, 1)
  const audits = await f.audits()
  assert.equal(audits.length, 1)
  const [audit] = audits
  assert.equal(audit.resourceId, receipts[0].boardId)
  assert.equal(audit.actorId, f.user.id)
  assert.equal(audit.teamId, f.team.id)
  assert.equal(audit.ipAddress, f.context.auditRequest?.ipAddress)
  assert.equal(audit.userAgent, f.context.auditRequest?.userAgent)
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

dbTest('ineligible targets are refused before opening a transaction even with broad read access', async t => {
  const f = await fixture(t)
  const prisma = new Proxy(f.prisma, {
    get(target, prop) {
      if (prop === '$transaction') assert.fail('refused projects must never contend for the key')
      return Reflect.get(target, prop)
    },
  })
  const context = { ...f.context, prisma, isProjectAccessibleToActor: async () => true }
  for (const data of [{ channelRoot: true }, { archivedAt: new Date() }, { deletedAt: new Date() }, {}]) {
    const project = await f.prisma.project.create({
      data: { organizationId: f.org.id, teamId: f.team.id, name: 'Unavailable', ...data },
    })
    try {
      if (Object.keys(data).length) {
        await f.prisma.projectMember.create({ data: { projectId: project.id, userId: f.user.id, role: 'member' } })
      }
      assert.deepEqual(await tool.run(context, { ...f.input, projectId: project.id }), { error: PROJECT_NOT_REACHABLE })
    } finally {
      if (project.archivedAt) {
        await f.prisma.project.update({ where: { id: project.id }, data: { archivedAt: null } })
      }
    }
  }
})

dbTest('REST and MCP creates wait on the same project and append distinct positions', async t => {
  const f = await fixture(t)
  const { project, context, input } = f
  const [rest, mcp] = await contendForProjects(t, f, [project.id, project.id], (prisma, i) => i
    ? tool.run({ ...context, prisma }, input)
    : createBoard(prisma, project, { name: 'From REST', createdByUserId: f.user.id }), 'project')
  assert.ok(rest && typeof rest === 'object' && 'id' in rest)
  assert.ok(mcp && typeof mcp === 'object' && 'board' in mcp)
  const rows = await f.prisma.board.findMany({ where: { projectId: project.id }, orderBy: { position: 'asc' } })
  assert.deepEqual(rows.map(row => row.position), [0, 1, 2])
  assert.equal((await f.receipts()).length, 1)
})

dbTest('revoking the credential while a write waits for the project prevents creation', async t => {
  const f = await fixture(t)
  const [response] = await contendForProjects(t, f, [f.project.id], prisma => {
    f.context.prisma = prisma
    return f.call(write, { name, arguments: f.input })
  }, 'project', async () => { assert.ok(await f.revoke()) })
  assert.match(JSON.stringify(response), /Project not found/)
  assert.equal(await f.count(), 1)
  assert.deepEqual(await f.receipts(), [])
  assert.deepEqual(await f.audits(), [])
  assert.deepEqual(f.published, [])
})

dbTest('expired grants or access tokens cannot replay an earlier success', async t => {
  const f = await fixture(t)
  await f.run(write, name, f.input)
  for (const data of [{ accessExpiresAt: new Date(0) }, { accessExpiresAt: null, expiresAt: new Date(0) }]) {
    await f.prisma.agentAccessCredential.update({ where: { id: f.credential.id }, data })
    for (const args of [f.input, f.fresh()]) {
      assert.deepEqual(await tool.run(f.context, args), { error: PROJECT_NOT_REACHABLE })
    }
  }
  assert.equal(await f.count(), 2)
  assert.equal(f.published.length, 1)
})

dbTest('an audit writer failure rolls back both board and receipt', async t => {
  const f = await fixture(t)
  const prisma = f.prisma.$extends({
    query: { auditLog: { async create() { throw new Error('Audit unavailable') } } },
  }) as unknown as typeof f.prisma
  await assert.rejects(tool.run({ ...f.context, prisma }, f.input), /Audit unavailable/)
  assert.equal(await f.count(), 1)
  assert.deepEqual(await f.receipts(), [])
  assert.deepEqual(await f.audits(), [])
  assert.deepEqual(f.published, [])
})

dbTest('a failed repaint after commit can be retried through the write runner', async t => {
  const f = await fixture(t)
  const realtime = f.context.realtime!
  f.context.realtime = { publishWs: async () => { throw new Error('Repaint unavailable') } }
  const failed = await f.call(write, { name, arguments: f.input })
  assert.equal(failed.isError, true)
  const [receipt] = await f.receipts()
  assert.ok(receipt)
  assert.deepEqual(f.published, [])
  f.context.realtime = realtime
  const replay = await f.run<Created>(write, name, f.input)
  assert.equal(replay.board.id, receipt.boardId)
  assert.equal(await f.count(), 2)
  assert.deepEqual(await f.receipts(), [receipt])
  assert.deepEqual((await f.audits()).map(row => row.resourceId), [receipt.boardId])
  assert.deepEqual(f.published, [{ event: 'board.updated', data: { projectId: f.project.id } }])
})

dbTest('family links open the exact home list with or without tenant hosts, and omit other projects', async t => {
  const f = await fixture(t)
  const { context, input } = f
  for (const key of ['NESSIE_FAMILY_ORIGIN', 'NESSIE_ADMIN_PUBLIC_URL']) {
    const previous = process.env[key]
    t.after(() => {
      if (previous === undefined) delete process.env[key]
      else process.env[key] = previous
    })
  }
  process.env.NESSIE_FAMILY_ORIGIN = 'https://family.nessie.test'
  process.env.NESSIE_ADMIN_PUBLIC_URL = 'https://admin.nessie.test'
  const uoaIdentity = { subject: 'person', organizationId: 'org', teamId: 'team', tokenVersion: 1 }
  const actor = { ...context.actorContext, actionContext: { ...context.actorContext.actionContext, uoaIdentity } }
  const urls = (family: boolean, teamHostBaseDomain?: string) => teamUrlFor({
    config: { mode: 'local' }, teamHostBaseDomain,
    prisma: withTeamInterfaces({}, { externalTeamIds: family ? ['team'] : [] }),
  } as unknown as Parameters<typeof teamUrlFor>[0], actor)
  const home = { ...f.fresh(), projectId: f.team.projectId }
  for (const host of [undefined, 'nessie.test']) {
    context.teamUrl = urls(true, host)
    const created = await f.run<Created>(write, name, home)
    assert.equal(created.boardUrl, `https://family.nessie.test/app/family/lists/${created.board.id}`)
    assert.ok(!('boardUrl' in await f.run<Created>(write, name, input)))
    assert.equal(await context.teamUrl('/mail?thread=1'), 'https://family.nessie.test/app/mail?thread=1')
  }
  delete process.env.NESSIE_FAMILY_ORIGIN
  context.teamUrl = urls(true)
  assert.ok(!('boardUrl' in await f.run<Created>(write, name, home)))
  context.teamUrl = urls(false)
  const work = await f.run<Created>(write, name, input)
  assert.equal(work.boardUrl, `https://admin.nessie.test/projects/${input.projectId}/board?board=${work.board.id}`)
  assert.equal(await context.teamUrl('/mail?thread=1'), 'https://admin.nessie.test/mail?thread=1')
})
