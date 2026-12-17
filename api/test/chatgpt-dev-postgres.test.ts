import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { projectTaskVisibilityFor } from '@nessie/team-admin'
import { z } from 'zod'
import { chatgptDevTools } from '../src/mcp/chatgpt-dev.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import { McpScopeError } from '../src/mcp/scopes.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { createLocalHumanAuthorityFixture } from './fixtures/local-human-authority.js'

describe('ChatGPT Dev reads in the selected team', { skip: !process.env.DATABASE_URL }, () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID(), userId = randomUUID(), catalogId = randomUUID()
  const fixture = createLocalHumanAuthorityFixture(prisma)
  const tools = new Map(chatgptDevTools.map(tool => [tool.definition.name, tool.definition]))
  const list = tools.get('nessie_dev_work_list')!, machines = tools.get('nessie_dev_machine_work_list')!
  const status = tools.get('nessie_dev_session_get')!
  let ctx: McpToolContext
  let alpha: Awaited<ReturnType<typeof createTeam>>, beta: typeof alpha
  let first: Awaited<ReturnType<typeof createWork>>, second: typeof first, third: typeof first
  let unplaced: typeof first, concealed: typeof first, foreign: typeof first
  let workerId: string, backupId: string
  const createTeam = async (name: string) => {
    const project = await prisma.project.create({ data: { organizationId, name,
      members: { create: { userId } } } })
    return prisma.team.create({ data: { projectId: project.id, name, members: { create: { userId } } } })
  }
  const createMachine = async (label: string, teamId: string, lastSeenAt: Date) =>
    prisma.executor.create({ data: { organizationId, pairingOwnerUserId: userId, pairingTeamId: teamId, label,
      scopeKind: 'private', devKind: 'personal', status: 'online', lastSeenAt } })
  const environment = async (teamId: string, machineId: string | null) => {
    const host = machineId ? `t3-${machineId}.example.test` : null
    if (machineId && host) {
      await prisma.executor.update({ where: { id: machineId }, data: {
        t3ConnectHost: host, t3ConnectObservedAt: new Date(),
      } })
    }
    const instance = await prisma.mcpServerInstance.create({ data: { organizationId, catalogEntryId: catalogId,
      scopeType: 'user', scopeId: userId, installedBy: userId, lifecycleState: 'active',
      ...(host ? { transportConfig: { transport: 'http', url: `https://${host}/mcp` } } : {}),
    } })
    return prisma.devEnvironment.create({ data: { organizationId, teamId, machineId, instanceId: instance.id } })
  }
  const createWork = async (title: string, teamId: string, projectId: string, environmentId: string, state = 'working') => {
    const task = await prisma.task.create({ data: { title, projectId, organizationId } })
    const session = await prisma.devThreadLink.create({ data: { organizationId, teamId, environmentId, projectId,
      taskId: task.id, state, role: 'implementer', title: 'private session content', credentialDigest: 'private digest',
      requestKey: randomUUID(), requestDigest: 'private launch', runId: randomUUID(), agentId: randomUUID(),
      remoteProjectId: 'private remote locator', threadId: randomUUID(), openUrl: 'https://example.test/private' } })
    return { task, session, title }
  }
  const context = async (teamId: string) => ({
    prisma, scopes: ['coding_sessions_read'], encryptionKeyRing: 'fixture',
    actorContext: await fixture.prepare(AuthorizedActionContextSchema.parse({
      actor: { actorId: userId, actorType: 'user', roles: ['member'] }, tenant: { organizationId, teamId },
      actionContext: { requestId: randomUUID() },
    })),
    taskVisibilityFor: async (actor: AuthorizedActionContext) => ({
      ...await projectTaskVisibilityFor(prisma, { organizationId, userId: actor.actor.actorId,
        teamId: actor.tenant.teamId!, isOrganizationAdmin: false }), sourceActor: actor,
    }),
  }) as unknown as McpToolContext
  const get = (record: typeof first, context = ctx) => status.run(context, {
    taskId: record.task.id, sessionId: record.session.id, source: 't3',
  })
  before(async () => {
    await prisma.organization.create({ data: { id: organizationId, name: 'Dev reports' } })
    await prisma.user.create({ data: { id: userId, organizationMembers: { create: { organizationId, role: 'member' } } } })
    await prisma.mcpCatalogEntry.create({ data: { id: catalogId, name: catalogId, label: 'Fixture', protocol: 'http',
      authMethod: 'oauth2', description: '', createdBy: userId, defaultTransportConfig: {} } })
    alpha = await createTeam('Library')
    beta = await createTeam('Garden')
    const worker = await createMachine('Atlas', alpha.id, new Date())
    workerId = worker.id
    const backup = await createMachine('Borealis', alpha.id, new Date(0))
    backupId = backup.id
    const remote = await createMachine('Other team computer', beta.id, new Date())
    const env = await environment(alpha.id, worker.id)
    const spare = await environment(alpha.id, backup.id)
    first = await createWork('Index books', alpha.id, alpha.projectId, env.id)
    second = await createWork('Review chapters', alpha.id, alpha.projectId, env.id, 'waiting')
    third = await createWork('Bind pages', alpha.id, alpha.projectId, spare.id)
    unplaced = await createWork('Choose a cover', alpha.id, alpha.projectId, (await environment(alpha.id, null)).id)
    const protectedProject = await prisma.project.create({ data: { organizationId, teamId: alpha.id,
      visibility: 'protected', name: 'Unlisted' } })
    concealed = await createWork('Hidden work', alpha.id, protectedProject.id, env.id)
    foreign = await createWork('Other team work', beta.id, beta.projectId, (await environment(beta.id, remote.id)).id)
    ctx = await context(alpha.id)
  })
  after(async () => {
    try {
      await prisma.mcpServerInstance.deleteMany({ where: { catalogEntryId: catalogId } })
      await prisma.mcpCatalogEntry.deleteMany({ where: { id: catalogId } })
      await prisma.organization.deleteMany({ where: { id: organizationId } })
      await prisma.user.deleteMany({ where: { id: userId } })
    } finally { await prisma.$disconnect() }
  })
  it('returns machine activity as a named MCP operation and checks Dev admission on the next call', async t => {
    let canReadDev = true
    const server = buildNessieMcpServer({ teams: [], contextIn: async (_team, section) => {
      assert.equal(section, 'dev')
      return canReadDev ? { context: ctx } : { code: 'TEAM_SECTION_DENIED', error: 'Dev access denied.' }
    } }, undefined, undefined, 'chatgpt')
    const client = new Client({ name: 'reviewer', version: '1' })
    const [caller, service] = InMemoryTransport.createLinkedPair()
    t.after(async () => { await client.close(); await server.close() })
    await server.connect(service)
    await client.connect(caller)
    const call = () => client.callTool({ name: 'nessie_dev_machine_work_list', arguments: { machineName: 'Atlas' } })
    const response = CallToolResultSchema.parse(await call())
    assert.equal(response.isError, false, JSON.stringify(response.content))
    const report = z.object({ machines: z.array(z.object({
      name: z.string(), work: z.array(z.object({ ticket: z.object({ title: z.string() }) })),
    })) }).parse(response.structuredContent)
    assert.deepEqual(report.machines.map(row => row.name), ['Atlas'])
    assert.deepEqual(report.machines[0]!.work.map(row => row.ticket.title).sort(), ['Index books', 'Review chapters'])
    canReadDev = false
    const refused = await call()
    assert.equal(refused.isError, true)
    assert.match(JSON.stringify(refused.content), /TEAM_SECTION_DENIED/)
  })
  it('reports simultaneous visible ticket work per computer, stale heartbeats and empty visible work', async () => {
    const report = await machines.run(ctx, {})
    assert.deepEqual(z.object(machines.outputSchema!).parse(report), report)
    const { machines: rows } = report as { machines: { name: string; status: string; lastSeenAt: string;
      work: { ticket: { title: string; project: { name: string } }; session: { state: string } }[] }[] }
    assert.deepEqual(rows.map(m => m.name), ['Atlas', 'Borealis'])
    assert.deepEqual(rows[0]!.work.map(w => [w.ticket.title, w.ticket.project.name, w.session.state]).sort(), [
      ['Index books', 'Library', 'working'], ['Review chapters', 'Library', 'waiting'],
    ])
    assert.equal(rows[1]!.status, 'stale')
    assert.equal(rows[1]!.lastSeenAt, new Date(0).toISOString())
    assert.deepEqual(rows[1]!.work, [])
    const serialized = JSON.stringify(report)
    for (const secret of ['private', workerId, foreign.title, concealed.title, 'sessions.running']) {
      assert.ok(!serialized.includes(secret), secret)
    }
    const paged = await machines.run(ctx, { limit: 1 }) as { nextOffset: number }
    assert.deepEqual(await machines.run(ctx, { offset: paged.nextOffset }), { machines: [rows[1]], nextOffset: null })
    await prisma.executor.update({ where: { id: backupId }, data: { lastSeenAt: new Date() } })
    try {
      const active = await machines.run(ctx, { machineName: 'Borealis' }) as { machines: typeof rows }
      assert.equal(active.machines[0]?.work[0]?.ticket.title, 'Bind pages')
      await prisma.devThreadLink.update({ where: { id: third.session.id }, data: { state: 'closed' } })
      assert.deepEqual(await machines.run(ctx, { machineName: 'Borealis' }),
        { machines: [{ ...active.machines[0], work: [] }], nextOffset: null })
    } finally {
      await prisma.devThreadLink.update({ where: { id: third.session.id }, data: { state: 'working' } })
      await prisma.executor.update({ where: { id: backupId }, data: { lastSeenAt: new Date(0) } })
    }
  })
  it('pages work by ticket, retains unknown machines, and looks up a recorded session without refreshing it', async () => {
    const ids: string[] = []
    let cursor: string | null = null
    do {
      const result = await list.run(ctx, { limit: 1, ...(cursor ? { cursor } : {}) })
      assert.deepEqual(z.object(list.outputSchema!).parse(result), result)
      const page = result as { items: { taskId: string }[]; nextCursor: string | null }
      ids.push(...page.items.map(item => item.taskId))
      cursor = page.nextCursor
    } while (cursor)
    assert.deepEqual(ids.sort(), [first, second, third, unplaced].map(x => x.task.id).sort())
    const result = await get(unplaced)
    assert.deepEqual(z.object(status.outputSchema!).parse(result), result)
    assert.deepEqual((result as { session: unknown }).session, {
      id: unplaced.session.id, source: 't3', role: 'implementer', state: 'working', machineName: null,
      startedAt: unplaced.session.startedAt.toISOString(), updatedAt: unplaced.session.updatedAt.toISOString(),
    })
    assert.deepEqual(await list.run(ctx, { taskId: first.task.id, view: 'done' }), { items: [], nextCursor: null })
    assert.equal(await prisma.devThreadLink.count({ where: { organizationId, lastCheckedAt: { not: null } } }), 0)
  })
  it('reports a still-working session even after its ticket is marked done', async () => {
    await prisma.task.update({ where: { id: first.task.id }, data: { status: 'done' } })
    try {
      const result = await machines.run(ctx, { machineName: 'Atlas' }) as {
        machines: { work: { ticket: { taskId: string; stage: string }; session: { state: string } }[] }[]
      }
      const entry = result.machines[0]?.work.find(w => w.ticket.taskId === first.task.id)
      assert.equal(entry?.ticket.stage, 'done')
      assert.equal(entry?.session.state, 'working')
      assert.deepEqual(await list.run(ctx, { taskId: first.task.id }), { items: [], nextCursor: null })
    } finally { await prisma.task.update({ where: { id: first.task.id }, data: { status: first.task.status } }) }
  })
  it('reports an unattached native session only while the reader holds the native session grant', async () => {
    const sessionId = randomUUID()
    await prisma.executorHostSession.create({ data: { executorId: workerId, sessionId, ownerKey: 'sha256:' + 'a'.repeat(64),
      title: 'private prompt-derived title', root: 'private', status: 'working', agent: 'codex',
      requestedUntil: new Date(), reportedAt: new Date() } })
    const read = async () => {
      const result = await machines.run(ctx, { machineName: 'Atlas' })
      const text = JSON.stringify(result)
      assert.ok(!text.includes('private'))
      return text.includes(sessionId)
    }
    assert.equal(await read(), false)
    const grant = await prisma.executorPrivateAssignment.create({ data: { executorId: workerId,
      principalKind: 'user', userId, role: 'admin' } })
    try { assert.equal(await read(), true) }
    finally { await prisma.executorPrivateAssignment.delete({ where: { id: grant.id } }) }
    assert.equal(await read(), false)
  })
  it('requires the Dev section and scope and never resolves hidden or other-team work by ID', async () => {
    for (const { definition, annotations, access } of chatgptDevTools) {
      assert.equal(access, 'dev')
      assert.deepEqual(annotations, { readOnlyHint: true, destructiveHint: false, openWorldHint: false })
      await assert.rejects(definition.run({ ...ctx, scopes: [] }, {}), McpScopeError)
    }
    const denied = { code: 'NOT_FOUND', error: 'Ticket session not found.' }
    assert.deepEqual(await get(concealed), denied)
    assert.deepEqual(await get(foreign), denied)
    assert.deepEqual(await get(first, await context(beta.id)), denied)
    assert.deepEqual(await list.run(ctx, { taskId: foreign.task.id }), { items: [], nextCursor: null })
    assert.deepEqual(await machines.run(ctx, { machineName: 'Other team computer' }), { machines: [], nextOffset: null })
  })
})
