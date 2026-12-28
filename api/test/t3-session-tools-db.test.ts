import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { DevT3Client, DEV_T3_CATALOG_ID } from '@nessie/mcp-manage'
import type { T3LocalBridgeRequest } from '@nessie/schemas'
import type { AgentAccessScope } from '@prisma/client'
import { leaseTestPrisma, seedLeaseWorld } from '../../packages/executor-manage/test/lease-fixture.js'
import type { McpConnection } from '../src/mcp/connection-teams.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import type { AgentConnectionTeam } from '../src/services/mcp-agent/agent-teams.js'
import type { T3SessionDeps } from '../src/services/dev-t3-local-session.js'
import { listT3Computers, startT3Session } from '../src/services/dev-t3-session-start.js'
import { t3BridgeComputer } from './t3-bridge-computer.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const RING = 't3-session-tools-fixture'

/** A connected app over the general endpoint: discovery, then the runners, as ChatGPT uses it. */
async function setup(options: { t3ConnectHost?: string } = {}) {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { scope: 'private' })
  const teamId = world.adminContext.tenant.teamId!
  await prisma.teamMember.create({ data: { teamId, userId: world.adminId, role: 'owner' } })
  const deps = {
    prisma, encryptionKeyRing: RING,
    taskVisibilityFor: () => ({ accessibleProjectIds: [], actorUserId: world.adminId, includePublicProjects: true, teamId }),
    personDisplays: { resolve: async () => [] },
  } as unknown as T3SessionDeps
  let scopes: AgentAccessScope[] = ['coding_sessions_read', 'coding_sessions_execute']
  let actorContext = world.adminContext
  const context = () => ({ ...deps, actorContext, scopes,
    teamUrl: async (path: string) => 'https://team.example.test' + path }) as unknown as McpToolContext
  const team = { teamId, name: 'Fixture' } as AgentConnectionTeam
  const connection: McpConnection = { teams: [team], scopes, contextIn: async () => ({ context: context() }) }
  const server = buildNessieMcpServer(connection)
  const client = new Client({ name: 't3-session-tools', version: '1' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  const run = async (effect: 'read' | 'write', name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name: `nessie_tool_run_${effect}`, arguments: { name, arguments: args } })
    return JSON.parse((result.content as Array<{ text: string }>)[0]!.text)
  }
  return {
    client, deps, prisma, run, teamId, world,
    computer: await t3BridgeComputer(prisma, world, RING, options),
    hold: (next: AgentAccessScope[]) => { scopes = next },
    as: (next: typeof actorContext) => { actorContext = next },
    close: async () => {
      await client.close()
      await server.close()
      await world.cleanup()
      await prisma.$disconnect()
    },
  }
}

const nothing = () => { throw new Error('The computer was asked for something the call does not need.') }

dbTest('a connected app lists every session without an id, then reads, steers, answers and stops one', async t => {
  const f = await setup()
  const { computer, world, run } = f
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 28, 9, minute)).toISOString()
  computer.rows.push(
    { id: 'thread-run', title: 'Opravit přihlášení', projectTitle: 'Nessie', running: true, status: 'working',
      provider: 'codex', model: 'gpt-6.3-astra', branch: 'fix/login', updatedAt: at(30) },
    { id: 'thread-ask', title: 'Release notes', projectTitle: 'Website', running: false, status: 'input',
      updatedAt: at(20) },
    { id: 'thread-idle', title: 'Old idea', projectTitle: 'Nessie', running: false, status: 'done', updatedAt: at(10) },
    { id: 'thread-settled', title: 'Finished work', projectTitle: 'Nessie', running: false, section: 'settled',
      updatedAt: at(5) },
  )
  try {
    // Nobody looks at the Dev page, so the computer has sent no list yet: the call itself asks for it.
    const first = await computer.answering(run('read', 'nessie_t3_session_list'), nothing)
    assert.deepEqual(first.sessions.map((row: { threadId: string }) => row.threadId),
      ['thread-run', 'thread-ask', 'thread-idle'], JSON.stringify(first))
    assert.deepEqual(first.sessions[0], { source: 't3', executorId: world.executorId, computer: 'Minis',
      environmentId: computer.environmentId, threadId: 'thread-run', title: 'Opravit přihlášení', project: 'Nessie',
      provider: 'codex', model: 'gpt-6.3-astra', state: 'working', status: 'working', lastActivityAt: at(30),
      branch: 'fix/login', ticket: null,
      url: `https://team.example.test/dev/t3/${world.executorId}/thread-run` })
    assert.deepEqual(first.computers, [{ executorId: world.executorId, name: 'Minis',
      environmentId: computer.environmentId, answered: true,
      sessions: { working: 1, needs_you: 1, idle: 1, settled: 1 } }])

    const ids = (value: { sessions: Array<{ threadId: string }> }) => value.sessions.map(row => row.threadId)
    const list = (args: Record<string, unknown>) =>
      computer.answering(run('read', 'nessie_t3_session_list', args), nothing)
    assert.deepEqual(ids(await list({ state: 'needs_you' })), ['thread-ask'])
    assert.deepEqual(ids(await list({ state: 'all', project: 'nessie', computer: 'minis' })),
      ['thread-run', 'thread-idle', 'thread-settled'])
    assert.deepEqual(ids(await list({ query: 'přihlášení login' })), ['thread-run'])
    const page = await list({ limit: 2 })
    assert.equal(page.matching, 3)
    assert.deepEqual(ids(await list({ limit: 2, cursor: page.nextCursor })), ['thread-idle'])
    assert.equal((await list({ computer: 'Liberator' })).code, 'COMPUTER_NOT_FOUND')
    assert.equal((await list({ cursor: 'nonsense' })).code, 'CURSOR_INVALID')

    // The row's two ids open the session.
    const ask = { executorId: world.executorId, threadId: 'thread-ask' }
    const snapshot = (request: T3LocalBridgeRequest) => {
      assert.equal(request.operation.kind, 'bounded_snapshot')
      return { environmentId: computer.environmentId, providers: [], snapshot: { snapshotSequence: 7,
        historyCursor: 'older-1', hasMoreHistory: true, projection: {
          thread: { id: 'thread-ask', title: 'Release notes', modelSelection: { instanceId: 'claude', model: 'opus' } },
          runs: [{ id: 'run-9', status: 'waiting', ordinal: 1 }],
          runtimeRequests: [{ id: 'req-q', kind: 'user_input', status: 'pending' },
            { id: 'req-a', kind: 'command', status: 'pending' }],
          visibleTurnItems: [
            { item: { id: 'm1', type: 'user_message', text: 'Write them', updatedAt: at(19) } },
            { item: { id: 'm2', type: 'assistant_message', text: 'x'.repeat(9_000), updatedAt: at(20) } },
            { item: { id: 'i1', type: 'user_input_request', requestId: 'req-q', questions: [{ id: 'tone',
              question: 'Which tone?', options: [{ label: 'Plain' }] }] } },
            { item: { id: 'i2', type: 'approval_request', requestId: 'req-a', prompt: 'git push' } },
          ] } } }
    }
    const read = await computer.answering(run('read', 'nessie_t3_session_get', ask), snapshot)
    assert.equal(read.title, 'Release notes', JSON.stringify(read))
    assert.equal(read.canSend, true)
    assert.equal(read.provider, 'claude')
    assert.equal(read.olderCursor, 'older-1')
    assert.deepEqual(read.waitingFor.map((request: { requestId: string; kind: string }) => [request.requestId, request.kind]),
      [['req-q', 'question'], ['req-a', 'approval']])
    assert.deepEqual(read.messages.map((message: { messageId: string; cutFrom?: number }) =>
      [message.messageId, message.cutFrom ?? null]), [['m1', null], ['m2', 9_000]])
    const whole = await computer.answering(run('read', 'nessie_t3_session_get', { ...ask, messageId: 'm2' }), request => {
      assert.deepEqual(request.operation, { kind: 'turn_item', threadId: 'thread-ask', itemId: 'm2' })
      return { item: { id: 'm2', type: 'assistant_message', text: 'x'.repeat(9_000) } }
    })
    assert.equal(whole.text.length, 9_000)
    assert.equal(whole.cutFrom, undefined)
    const older = await computer.answering(run('read', 'nessie_t3_session_get', { ...ask, cursor: 'older-1' }), request => {
      assert.equal(request.operation.kind, 'history_page')
      assert.ok(request.expiresAt - Date.now() <= 25_000)
      return { items: [{ item: { id: 'm0', type: 'user_message', text: 'Earlier' } }], nextCursor: null, hasMoreHistory: false }
    })
    assert.deepEqual(older, { threadId: 'thread-ask',
      messages: [{ messageId: 'm0', from: 'user', at: null, text: 'Earlier' }], olderCursor: null })
    const missing = await computer.answering(run('read', 'nessie_t3_session_get', { ...ask, threadId: 'gone' }), nothing)
    assert.equal(missing.code, 'SESSION_NOT_FOUND')

    // A message, an answer and a stop. Each change reaches the computer as the person's own.
    const commands: Array<Record<string, unknown>> = []
    const acting = (request: T3LocalBridgeRequest) => {
      if (request.operation.kind === 'dispatch') { commands.push(request.operation.command); return { sequence: 8 } }
      return snapshot(request)
    }
    const sent = await computer.answering(run('write', 'nessie_t3_session_send',
      { ...ask, message: 'Keep it short', requestId: 'one' }), acting)
    assert.equal(sent.delivered, true, JSON.stringify(sent))
    assert.equal(commands.at(-1)!.type, 'message.dispatch')
    assert.equal(commands.at(-1)!.text, 'Keep it short')
    for (const message of ['Keep it short', 'And in Czech']) {
      await computer.answering(run('write', 'nessie_t3_session_send', { ...ask, message, requestId: 'one' }), acting)
    }
    const [once, again, other] = commands.map(command => command.commandId)
    assert.equal(once, again, 'the same request is not delivered twice')
    assert.notEqual(once, other, 'a reused id does not swallow another message')
    const answer = (args: Record<string, unknown>) =>
      computer.answering(run('write', 'nessie_t3_session_answer', { ...ask, ...args }), acting)
    assert.equal((await answer({ requestId: 'req-q', action: 'answer', answers: { tone: 'Plain' } })).answered, true)
    assert.deepEqual(commands.at(-1)!.answers, { tone: 'Plain' })
    const before = commands.length
    const approve = await answer({ requestId: 'req-a', action: 'answer', answers: { ok: 'yes' } })
    assert.equal(approve.code, 'PERSON_REQUIRED', 'approving a command stays with the person')
    assert.match(approve.url, /thread-ask$/)
    assert.equal((await answer({ requestId: 'req-x', action: 'dismiss' })).code, 'REQUEST_NOT_PENDING')
    assert.equal(commands.length, before)
    assert.equal((await answer({ requestId: 'req-a', action: 'decline', feedback: 'Open a PR' })).answered, true)
    assert.equal(commands.at(-1)!.decision, 'decline')
    assert.equal((await computer.answering(run('write', 'nessie_t3_session_stop', ask), acting)).stopped, true)
    assert.equal(commands.at(-1)!.type, 'run.interrupt')
    assert.equal(commands.at(-1)!.runId, 'run-9')

    // Reading and changing are separate permissions, and another person's list is their own.
    f.hold(['coding_sessions_read'])
    assert.equal((await run('write', 'nessie_t3_session_send', { ...ask, message: 'x' })).scope, 'coding_sessions_execute')
    f.hold(['coding_sessions_execute'])
    assert.equal((await run('read', 'nessie_t3_session_list')).scope, 'coding_sessions_read')
    f.hold(['coding_sessions_read', 'coding_sessions_execute'])
    await f.prisma.teamMember.create({ data: { teamId: f.teamId, userId: world.holderId, role: 'owner' } })
    f.as(world.holderContext)
    assert.deepEqual((await run('read', 'nessie_t3_session_list')).sessions, [])
    assert.equal((await run('read', 'nessie_t3_session_get', ask)).code, 'COMPUTER_NOT_FOUND')

    f.as(world.adminContext)
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
    try {
      const delayed = await computer.answering(run('read', 'nessie_t3_session_get', ask), request => {
        // Simulate delivery plus a slow read, past both former API deadlines.
        assert.ok(request.expiresAt - Date.now() >= 45_000)
        t.mock.timers.tick(34_000)
        return snapshot(request)
      })
      assert.equal(delayed.title, 'Release notes', JSON.stringify(delayed))
    } finally {
      t.mock.timers.reset()
    }
  } finally { await f.close() }
})

dbTest('a silent computer is named with a reason instead of an empty list', async () => {
  const f = await setup()
  try {
    await f.prisma.executor.update({ where: { id: f.world.executorId }, data: { lastSeenAt: new Date(0) } })
    const answer = await f.run('read', 'nessie_t3_session_list')
    assert.deepEqual(answer.sessions, [])
    assert.equal(answer.computers.length, 1)
    assert.equal(answer.computers[0].answered, false)
    assert.match(answer.computers[0].reason, /offline/)
  } finally { await f.close() }
})

dbTest('a session starts on the person’s own computer through their T3 Code connection', async () => {
  const host = `t3-${randomUUID()}.example.test`
  const f = await setup({ t3ConnectHost: host })
  const { computer, deps, prisma, world } = f
  const actor = world.adminContext
  const catalog = await prisma.mcpCatalogEntry.createMany({ skipDuplicates: true, data: { id: DEV_T3_CATALOG_ID,
    name: 'nessie-t3-code', label: 'T3 Code', description: 'Fixture', protocol: 'http', authMethod: 'oauth2',
    createdBy: world.adminId, defaultTransportConfig: {} } })
  const calls: Array<{ name: string; args: Record<string, unknown> }> = []
  let launch: 'ok' | 'lost' | 'refused' = 'ok'
  const structured = (value: unknown) => ({ content: [], structuredContent: value }) as never
  const t3 = new DevT3Client(async (name, args) => {
    calls.push({ name, args })
    if (name === 't3_project_list') {
      return structured({ projects: [{ id: 'p1', title: 'Nessie' }, { id: 'p2', title: 'Web' }], nextCursor: null })
    }
    if (name === 't3_project_read') return structured({ id: args.projectId, defaultModelSelection: { instanceId: 'claude', model: 'opus' } })
    if (name === 'orchestrator_capabilities') {
      return structured({ providers: [{ providerInstanceId: 'claude', driverKind: 'claude', canRunChildTask: true,
        constraints: [], models: [{ id: 'opus' }, { id: 'sonnet', favorite: true }] },
      { providerInstanceId: 'codex', driverKind: 'codex', canRunChildTask: true, constraints: [], models: [{ id: 'gpt' }] }] })
    }
    if (launch === 'lost') throw new Error('socket closed')
    if (launch === 'refused') {
      return { isError: true, content: [], structuredContent: { error: { code: 'capability_denied', message: 'no' } } } as never
    }
    return structured({ threadId: 'thread-new', projectId: args.projectId, runId: 'run-1', status: 'starting',
      modelSelection: args.modelSelection })
  }, async () => undefined)
  const connect = async () => t3
  const start = (input: Partial<Parameters<typeof startT3Session>[2]>) => startT3Session(deps, actor,
    { computer: 'Minis', project: 'nessie', message: 'Fix the login\nIt fails on Safari.', ...input }, connect)
  const launches = () => calls.filter(call => call.name === 't3_thread_launch').map(call => call.args)
  try {
    // Before T3 Code is connected the computer says what is missing.
    await computer.heartbeat()
    const blocked = await start({})
    assert.ok(!blocked.ok && blocked.code === 'START_UNAVAILABLE' && /Connect T3 Code/.test(blocked.error))
    const instance = await prisma.mcpServerInstance.create({ data: { organizationId: world.organizationId,
      catalogEntryId: DEV_T3_CATALOG_ID, scopeType: 'user', scopeId: world.adminId, installedBy: world.adminId,
      accountLabel: randomUUID(), transportConfig: { transport: 'http', url: `https://${host}/mcp` },
      lifecycleState: 'active' } })
    try {
      const listed = await computer.answering(listT3Computers(deps, actor, 'minis', connect), nothing)
      assert.ok(listed.ok)
      assert.equal(listed.data.computers[0]!.canStart, true, JSON.stringify(listed.data.computers[0]))
      assert.equal(listed.data.computers[0]!.environmentId, computer.environmentId)
      assert.ok('projects' in listed.data)
      assert.deepEqual(listed.data.projects, [{ projectId: 'p1', name: 'Nessie' }, { projectId: 'p2', name: 'Web' }])
      assert.deepEqual(listed.data.providers![0], { provider: 'claude', kind: 'claude', models: ['sonnet', 'opus'] })

      const started = await start({ requestId: 'r1' })
      assert.deepEqual(started, { ok: true, data: { executorId: world.executorId, computer: 'Minis',
        threadId: 'thread-new', project: 'Nessie', title: 'Fix the login', provider: 'claude', model: 'opus',
        status: 'starting', requestId: 'r1' } })
      await start({ requestId: 'r1', baseBranch: 'main', model: 'gpt', title: 'Login' })
      const [first, second] = launches()
      assert.equal(first!.clientRequestId, second!.clientRequestId, 'a repeated id cannot start a second session')
      assert.equal(first!.workspaceStrategy, undefined)
      assert.deepEqual(second!.workspaceStrategy, { type: 'worktree', startFromOrigin: true, baseRef: 'origin/main' })
      assert.deepEqual(second!.modelSelection, { instanceId: 'codex', model: 'gpt' })
      await start({ requestId: 'r2' })
      await start({ requestId: 'r1', message: 'Another task' })
      assert.equal(new Set(launches().map(launch => launch.clientRequestId)).size, 3)

      const count = launches().length
      const unknown = await start({ project: 'Finance' })
      assert.ok(!unknown.ok && unknown.code === 'PROJECT_NOT_FOUND' && /Nessie, Web/.test(unknown.error))
      const model = await start({ model: 'gemini' })
      assert.ok(!model.ok && model.code === 'MODEL_UNAVAILABLE')
      assert.equal(launches().length, count)
      launch = 'lost'
      const lost = await start({ requestId: 'r3' })
      assert.ok(!lost.ok && lost.code === 'START_UNCONFIRMED' && lost.error.includes('r3'))
      launch = 'refused'
      const refused = await start({})
      assert.ok(!refused.ok && refused.code === 'T3_REFUSED' && !refused.error.includes('capability_denied'))

      // The owner's pause stops a start here as it does everywhere else.
      await prisma.executor.update({ where: { id: world.executorId }, data: { devPausedAt: new Date() } })
      const paused = await start({})
      assert.ok(!paused.ok && paused.code === 'START_UNAVAILABLE' && /paused/.test(paused.error))
    } finally { await prisma.mcpServerInstance.delete({ where: { id: instance.id } }) }
  } finally {
    if (catalog.count) await prisma.mcpCatalogEntry.deleteMany({ where: { id: DEV_T3_CATALOG_ID } })
    await f.close()
  }
})
