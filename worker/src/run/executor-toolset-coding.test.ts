import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type ExecutorCodingSessionsFacts } from '@nessie/schemas'

import {
  CODING_SESSION_TOOL_NAMES, CODING_SESSION_TOOL_NAME_SET, STRUCTURED_CODING_SESSION_TOOL_NAMES,
} from './coding-session-tools.js'
import { CODING_WAIT_TOOL_TIMEOUT_MS } from './coding-session-wait.js'
import { executorToolTimeoutMs, ExecutorUnknownOutcomeError } from './executor-command-timing.js'
import { buildExecutorToolset } from './executor-toolset.js'
import type { TicketWorkCodingScope } from './ticket-work-coding-sessions.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const agentId = '00000000-0000-4000-8000-000000000002'
const runId = '00000000-0000-4000-8000-000000000003'
const owner = '00000000-0000-4000-8000-000000000004'
const executorId = '00000000-0000-4000-8000-000000000005'
const teamId = '00000000-0000-4000-8000-000000000007'

const facts: ExecutorCodingSessionsFacts = {
  agents: ['claude'], allowedToolCount: 3, configDigest: `sha256:${'c'.repeat(64)}`, environmentNames: [],
  permissionMode: { claude: 'acceptEdits' }, rootNames: ['nessie'], serverName: 'coding-sessions',
}

const policy = { 'executor.mcp.call': true, 'executor.mcp.tools': true }
const withoutAnswer = (names: ReadonlySet<string>) =>
  [...names].filter((name) => name !== CODING_SESSION_TOOL_NAMES.answer)

const toolset = (input: {
  actorUserId?: string
  mcpServers?: string[]
  scopeKind?: 'private' | 'project'
  ticketWork?: TicketWorkCodingScope
  withFacts?: boolean
  existingSessions?: boolean
  ticketQuestions?: true
  agents?: ExecutorCodingSessionsFacts['agents']
  withActor?: boolean
  memberActive?: boolean
  originalOwnerGeneration?: string | null
} = {}) => {
  const actorContext = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: input.actorUserId ?? owner },
    tenant: { organizationId, teamId }, actionContext: { requestId: runId, agentId },
  })
  const descriptor = {
    mcpServers: input.mcpServers ?? ['coding-sessions', 'kelpie'],
    ...(input.withFacts === false ? {} : { codingSessions: {
      ...facts, existingSessions: input.existingSessions === false ? undefined : true,
      ticketQuestions: input.ticketQuestions,
      agents: input.agents ?? facts.agents,
      permissionMode: Object.fromEntries((input.agents ?? facts.agents).map((agent) => [
        agent, agent === 'terminal' ? 'hostUser' : facts.permissionMode[agent] ?? 'default',
      ])),
      ...((input.agents ?? facts.agents).includes('terminal') ? { terminalCommands: 'commandRules' } : {}),
    } }),
  }
  const binding = (id: string, operationKey: string) => ({
    executorId: input.ticketWork?.executorId ?? executorId,
    originalOwnerGeneration: input.originalOwnerGeneration ?? null,
    candidateHandleDigest: 'digest',
    capabilityRevision: { descriptor },
    executor: { pairingOwnerUserId: owner, scopeKind: input.scopeKind ?? 'private' },
    id,
    operationKey,
    session: null,
  })
  const transactions: unknown[] = []
  const prisma = {
    $transaction: async (work: unknown) => {
      transactions.push(work)
      throw new Error('no command was expected')
    },
    executorAvailabilityCandidate: { findUnique: async () => ({ actorUserId: input.actorUserId ?? owner }) },
    executorBinding: { findMany: async () => [binding('b-tools', 'mcp.tools'), binding('b-call', 'mcp.call')] },
    // An explicitly unbound local installation. The real owner-receipt implementation
    // consumes these rows; the fixture never returns a manufactured authority receipt.
    executor: { findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      assert.equal(where.id, executorId)
      assert.equal(where.organizationId, organizationId)
      assert.equal(where.scopeKind, 'private')
      assert.equal(where.removedAt, null)
      assert.deepEqual(where.status, { not: 'revoked' })
      assert.deepEqual(where.AND, [{ OR: [
        { pairingTeamId: { in: [teamId] } },
        { pairingTeamId: null, OR: [
          { teamAccess: { teamId } },
          { teamAccess: null, project: { is: { OR: [
            { teamId }, { teamId: null, teams: { some: { id: teamId } } },
          ] } } },
        ] },
      ] }])
      if (where.pairingOwnerUserId !== owner || input.scopeKind === 'project') return null
      return { id: executorId, organizationId, pairingTeamId: teamId, pairingUoaIdentity: null,
        machinePublicKey: null, activeConnectionEpoch: 1n, authorizationRevision: 1,
        organization: { externalOrgId: null }, privateSessionOwner: null }
    } },
    team: { findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      assert.deepEqual(where, { id: teamId, systemManaged: false, project: { organizationId } })
      return { id: teamId, externalOrgId: null, externalTeamId: null }
    } },
    user: { findUnique: async ({ where }: { where: { id: string } }) => {
      assert.equal(where.id, owner)
      return { uoaSub: null }
    } },
    organizationMember: { findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      assert.deepEqual(where, { organizationId, userId: owner, deactivatedAt: null })
      return input.memberActive === false ? null : { id: owner }
    } },
    toolRegistryEntry: {
      deleteMany: async () => ({ count: 0 }),
      upsert: async ({ where }: { where: { organizationId_scopeKey_toolId: { toolId: string } } }) => ({
        id: where.organizationId_scopeKey_toolId.toolId,
      }),
    },
  } as unknown as PrismaClient
  return {
    built: buildExecutorToolset(prisma, {
      agentId, agentToolPolicy: policy, encryptionSecret: 'test-secret', hostOutput: null, organizationId, runId,
      ...(input.withActor === false ? {} : { actorContext }),
      ...(input.ticketWork ? { ticketWork: [input.ticketWork] } : {}),
    }),
    transactions,
  }
}

const serverEnum = (descriptors: Awaited<ReturnType<typeof buildExecutorToolset>>['descriptors'], name: string) =>
  (descriptors.find((descriptor) => descriptor.toolName === name)?.inputSchema as {
    properties: { server: { enum: string[] } }
  } | undefined)?.properties.server.enum

test('the owner’s run gets managed and existing coding tools, and the generic pair stops naming the bridge', async () => {
  const { built, transactions } = toolset({ ticketQuestions: true })
  const offered = await built
  const names = offered.descriptors.map((descriptor) => descriptor.toolName)
  // The machine lists no interactive terminal, so its tools are absent.
  for (const name of withoutAnswer(STRUCTURED_CODING_SESSION_TOOL_NAMES)) assert.ok(names.includes(name), name)
  assert.ok(!names.includes(CODING_SESSION_TOOL_NAMES.answer))
  assert.ok(!names.some((name) => name.startsWith('terminal_')))
  assert.ok(offered.codingSessions)
  assert.deepEqual(serverEnum(offered.descriptors, 'executor_mcp_call'), ['kelpie'])
  assert.deepEqual(serverEnum(offered.descriptors, 'executor_mcp_tools'), ['kelpie'])
  assert.ok(offered.handledNames.has('coding_session_wait'))

  // Asked for through the generic pair anyway, the bridge is refused before any command exists.
  const viaCall = await offered.dispatch('executor_mcp_call', { server: 'coding-sessions', tool: 'session_list' }, 'p1')
  assert.equal(viaCall.success, false)
  assert.equal(viaCall.correctable, true)
  assert.match(viaCall.output, /through the coding_session_\* tools/)
  const viaCatalog = await offered.mcpCatalog('coding-sessions', 'p2')
  assert.ok('failure' in viaCatalog && viaCatalog.failure.correctable === true)
  assert.equal(transactions.length, 0)

  // A wait has its own ten and a half minutes; every other coding tool is one mcp.call.
  assert.equal(offered.timeoutMsFor('coding_session_wait'), CODING_WAIT_TOOL_TIMEOUT_MS)
  assert.equal(CODING_WAIT_TOOL_TIMEOUT_MS, 630_000)
  assert.equal(offered.timeoutMsFor('coding_session_start'), executorToolTimeoutMs('mcp.call'))
  assert.ok(offered.timeoutErrorFor('coding_session_wait', 'p3') instanceof ExecutorUnknownOutcomeError)
})

test('the start tool names the reviewed folders and agents, and its schema is real', async () => {
  const offered = await toolset().built
  const start = offered.descriptors.find((descriptor) => descriptor.toolName === 'coding_session_start')!
  assert.match(start.description, /^Start a coding agent on this machine with a task in one of these folders: /)
  assert.match(start.description, /folders: nessie\. Agent: Claude Code \("claude"\), the only one offered\. /)
  assert.match(start.description, /you never write code yourself/)
  const schema = start.inputSchema as { properties: Record<string, { enum?: string[] }>; required: string[] }
  assert.deepEqual(schema.required, ['root', 'task'])
  assert.deepEqual(schema.properties.root?.enum, ['nessie'])
  assert.deepEqual(schema.properties.agent?.enum, ['claude'])
})

test('coding tools require the current owner, actor, generation, membership and reviewed private-machine facts', async () => {
  for (const variant of [
    { actorUserId: '00000000-0000-4000-8000-000000000009' }, { scopeKind: 'project' as const }, { withFacts: false },
    { withActor: false }, { memberActive: false }, { originalOwnerGeneration: 'another-generation' },
  ]) {
    const offered = await toolset(variant).built
    assert.equal(offered.codingSessions, null, JSON.stringify(variant))
    assert.ok(![...offered.handledNames].some((name) => CODING_SESSION_TOOL_NAME_SET.has(name)))
    // Nor does the generic pair name the bridge: the API would refuse every call to it.
    assert.deepEqual(serverEnum(offered.descriptors, 'executor_mcp_call'), ['kelpie'])
    assert.deepEqual(serverEnum(offered.descriptors, 'executor_mcp_tools'), ['kelpie'])
  }
  // Asked for anyway, it is refused as correctable before any command exists, and told why.
  const { built, transactions } = toolset({ actorUserId: '00000000-0000-4000-8000-000000000009' })
  const offered = await built
  const viaCall = await offered.dispatch('executor_mcp_call', { server: 'coding-sessions', tool: 'session_list' }, 'p1')
  assert.equal(viaCall.correctable, true)
  assert.match(viaCall.output, /^The coding-sessions bridge is not reachable from this run: coding sessions act as/)
  const viaCatalog = await offered.mcpCatalog('coding-sessions', 'p2')
  assert.ok('failure' in viaCatalog && viaCatalog.failure.correctable === true)
  assert.equal(transactions.length, 0)
})

test('a machine that names only the bridge offers the coding tools and no generic pair', async () => {
  const offered = await toolset({ mcpServers: ['coding-sessions'] }).built
  assert.deepEqual(
    offered.descriptors.map((descriptor) => descriptor.toolName).sort(),
    withoutAnswer(STRUCTURED_CODING_SESSION_TOOL_NAMES).sort(),
  )
})

test('terminal tools are offered only when the reviewed machine facts include a terminal', async () => {
  const offered = await toolset({ agents: ['claude', 'terminal'], mcpServers: ['coding-sessions'] }).built
  assert.deepEqual(
    offered.descriptors.map((descriptor) => descriptor.toolName).sort(),
    withoutAnswer(CODING_SESSION_TOOL_NAME_SET).sort(),
  )
})

test('ticket work gets the coding tools and other programs already granted in Computers', async () => {
  const ticketWork: TicketWorkCodingScope = {
    agentId, allowedRootNames: ['nessie'], codingAgents: ['claude'], contextId: `ticket:${runId}:${owner}`,
    executorId: '00000000-0000-4000-8000-000000000005', organizationId, ownerKey: 'sha256:owner',
    actorUserId: owner, runId, taskId: owner, title: 'NES-1 Fix login', workId: '00000000-0000-4000-8000-000000000006',
  }
  const offered = await toolset({ ticketWork, ticketQuestions: true }).built
  const names = offered.descriptors.map((descriptor) => descriptor.toolName)
  for (const name of STRUCTURED_CODING_SESSION_TOOL_NAMES) assert.ok(names.includes(name), name)
  assert.ok(offered.handledNames.has('executor_mcp_call'))
  assert.ok(offered.handledNames.has('executor_mcp_tools'))
  assert.deepEqual(serverEnum(offered.descriptors, 'executor_mcp_call'), ['kelpie'])
  const isolated = await toolset({ agents: ['codex'], ticketWork: {
    ...ticketWork, isolated: true, codingAgents: ['codex'],
  } }).built
  assert.ok(isolated.handledNames.has('coding_session_start'))
  assert.equal(isolated.repositorySetup, undefined)
  for (const name of ['executor_mcp_call', 'executor_mcp_tools', 'coding_session_push',
    'coding_session_steer', 'coding_session_queue', 'coding_session_review']) {
    assert.ok(!isolated.handledNames.has(name), name)
  }
  const withoutQuestions = await toolset({ ticketWork }).built
  assert.ok(!withoutQuestions.descriptors.some(({ toolName }) => toolName === CODING_SESSION_TOOL_NAMES.answer))
})


test('older executor facts cannot advertise experimental native input', async () => {
  const offered = await toolset({ existingSessions: false }).built
  const names = offered.descriptors.map((descriptor) => descriptor.toolName)
  for (const action of ['queue', 'push', 'steer']) assert.ok(!names.includes(`coding_session_${action}`))
  assert.ok(names.includes('coding_session_start'))
  assert.ok(names.includes('coding_session_wait'))
})

test('an existing-only pairing exposes input and inspection without a managed start', async () => {
  const offered = await toolset({ agents: [] }).built
  const names = offered.descriptors.map((descriptor) => descriptor.toolName)
  for (const action of ['queue', 'push', 'wait', 'list']) assert.ok(names.includes(`coding_session_${action}`))
  assert.ok(!names.includes('coding_session_start'))
  assert.ok(!names.includes('coding_session_send'))
  const wait = offered.descriptors.find((descriptor) => descriptor.toolName === 'coding_session_wait')!
  assert.ok((wait.inputSchema as { properties: Record<string, unknown> }).properties.wait)
})
