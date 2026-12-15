import assert from 'node:assert/strict'
import test from 'node:test'

import { ExecutorCapabilityDescriptorSchema, ExecutorDaemonHeartbeatResponseSchema } from '@nessie/executor-protocol/executor'
import {
  executorCodingSessionChoices,
  executorCodingSessionOwnerKeyInput,
  ExecutorCodingSessionsFactsSchema,
  ExecutorCodingSessionSummarySchema,
  ExecutorCodingSessionRecordSchema,
} from '@nessie/executor-protocol/executor-coding-sessions'
import { ExecutorLocalMcpReportSchema, ExecutorMcpCallPayloadSchema } from '@nessie/executor-protocol/executor-mcp'

const digest = `sha256:${'a'.repeat(64)}`
const ownerKey = `sha256:${'b'.repeat(64)}`
const agentId = '00000000-0000-4000-8000-000000000701'
const actorUserId = '00000000-0000-4000-8000-000000000702'
const runId = '00000000-0000-4000-8000-000000000703'

const facts = {
  serverName: 'coding-sessions',
  agents: ['claude', 'codex'],
  permissionMode: { claude: 'acceptEdits', codex: 'bypassApprovalsAndSandbox' },
  allowedToolCount: 3,
  environmentNames: ['ANTHROPIC_BASE_URL'],
  rootNames: ['nessie'],
  configDigest: digest,
}

const descriptor = {
  protocolVersion: 1,
  revision: 2,
  profiles: ['workspace_sandbox'],
  platform: { architecture: 'x64', os: 'windows', osMajorVersion: 19045 },
  supervisor: 'desktop',
  sandboxBackend: 'none',
  operationKeys: ['mcp.tools', 'mcp.call'],
  mcpServers: ['coding-sessions'],
  localPolicyDigest: digest,
  limits: { maxCommandRuntimeSeconds: 30, maxResultBytes: 65_536, maxSessions: 1 },
}

test('the descriptor carries the bridge\'s power facts, and nothing looser', () => {
  const parsed = ExecutorCapabilityDescriptorSchema.parse({ ...descriptor, codingSessions: facts })
  assert.deepEqual(parsed.codingSessions, facts)
  assert.equal(ExecutorCapabilityDescriptorSchema.safeParse(descriptor).success, true, 'absent means not offered')
  for (const loose of [
    { ...facts, rootPaths: ['C:/Users/ondre'] },
    { ...facts, serverName: 'kelpie' },
    { ...facts, agents: ['claude', 'claude'] },
    { ...facts, agents: ['cursor'] },
    { ...facts, permissionMode: { claude: 'acceptEdits' } },
    { ...facts, permissionMode: { ...facts.permissionMode, cursor: 'x' } },
    { ...facts, configDigest: 'sha256:short' },
    { ...facts, environmentNames: ['PATH', 'PATH'] },
    { ...facts, environmentNames: ['NOT A NAME'] },
    { ...facts, maxBudgetUsd: { claude: 5 } },
    { ...facts, maxBudgetUsd: { claude: 5, codex: null, cursor: 1 } },
    { ...facts, maxBudgetUsd: { claude: 0, codex: null } },
    { ...facts, maxBudgetUsd: { claude: 1_001, codex: null } },
    { ...facts, maxLiveSessionsPerOwner: 0 },
    { ...facts, maxLiveSessionsPerOwner: 2.5 },
    { ...facts, mergeCommands: ['git push', 'git push'] },
    { ...facts, mergeCommands: ['git push --force'] },
  ]) {
    assert.equal(ExecutorCodingSessionsFactsSchema.safeParse(loose).success, false, JSON.stringify(loose))
  }
})

test('the turn budget per agent and the live-session quota are signed facts; an older daemon states neither', () => {
  const stated = { ...facts, maxBudgetUsd: { claude: 2.5, codex: null }, maxLiveSessionsPerOwner: 3 }
  const parsed = ExecutorCapabilityDescriptorSchema.parse({ ...descriptor, codingSessions: stated })
  assert.deepEqual(parsed.codingSessions, stated)
  const uncapped = ExecutorCodingSessionsFactsSchema.parse({ ...stated, maxLiveSessionsPerOwner: null })
  assert.equal(uncapped.maxLiveSessionsPerOwner, null)
  const older = ExecutorCodingSessionsFactsSchema.parse(facts)
  assert.equal(older.maxBudgetUsd, undefined, 'not stated, which is not the same as no budget')
  assert.equal(older.maxLiveSessionsPerOwner, undefined)
  assert.equal(older.mergeCommands, undefined, 'a machine that has not said which merge commands it allows')
  const merging = { ...stated, mergeCommands: ['git push', 'gh pr create'] }
  assert.deepEqual(ExecutorCodingSessionsFactsSchema.parse(merging).mergeCommands, ['git push', 'gh pr create'])
})

test('the models and efforts a start may choose round-trip per agent; an older daemon states none', () => {
  const choosing = {
    ...facts,
    models: { claude: ['opus', 'claude-sonnet-4-5'], codex: [] },
    efforts: { claude: ['low', 'medium', 'high', 'xhigh', 'max'], codex: ['minimal', 'xhigh'] },
  }
  const parsed = ExecutorCapabilityDescriptorSchema.parse({ ...descriptor, codingSessions: choosing })
  assert.deepEqual(parsed.codingSessions, choosing)
  assert.deepEqual(JSON.parse(JSON.stringify(ExecutorCodingSessionsFactsSchema.parse(choosing))), choosing)
  assert.deepEqual(executorCodingSessionChoices(parsed.codingSessions!, 'codex'), { models: [], efforts: ['minimal', 'xhigh'] })
  const older = ExecutorCodingSessionsFactsSchema.parse(facts)
  assert.equal(older.models, undefined, 'a bridge that takes no model, not one that allows none')
  assert.deepEqual(executorCodingSessionChoices(older, 'claude'), {})
  const terminal = { ...choosing, agents: ['claude', 'codex', 'terminal'],
    permissionMode: { ...choosing.permissionMode, terminal: 'hostUser' } }
  assert.equal(ExecutorCodingSessionsFactsSchema.safeParse(terminal).success, true, 'the terminal states no lists')
  for (const loose of [
    { ...choosing, models: { claude: ['opus'] } },
    { ...choosing, models: { ...choosing.models, cursor: [] } },
    { ...terminal, models: { ...choosing.models, terminal: [] } },
    { ...choosing, models: { claude: ['opus', 'opus'], codex: [] } },
    { ...choosing, models: { claude: ['--dangerously-skip-permissions'], codex: [] } },
    { ...choosing, efforts: { claude: ['minimal'], codex: [] } },
    { ...choosing, efforts: { claude: [], codex: ['max'] } },
    { ...choosing, efforts: { claude: ['turbo'], codex: [] } },
  ]) {
    assert.equal(ExecutorCodingSessionsFactsSchema.safeParse(loose).success, false, JSON.stringify(loose))
  }
})

test('a terminal that starts the named command says so, and only when a terminal is offered', () => {
  const terminal = {
    ...facts, existingSessions: true, agents: ['terminal'], permissionMode: { terminal: 'hostUser' }, rootNames: [],
    terminalCommands: 'commandRules',
  }
  assert.equal(ExecutorCodingSessionsFactsSchema.parse(terminal).terminalCommands, 'commandRules')
  assert.equal(ExecutorCodingSessionsFactsSchema.safeParse({ ...facts, terminalCommands: 'commandRules' }).success, false)
  assert.equal(ExecutorCodingSessionsFactsSchema.safeParse({ ...terminal, terminalCommands: 'anything' }).success, false)
  const older = { ...terminal, agents: ['claude', 'terminal'], permissionMode: { claude: 'default', terminal: 'hostUser' } }
  delete (older as { terminalCommands?: string }).terminalCommands
  assert.equal(ExecutorCodingSessionsFactsSchema.parse(older).terminalCommands, undefined, 'an older daemon states nothing')
})

test('the mcp.call payload stamps an owner beside runId, outside the model\'s arguments', () => {
  const args = { server: 'coding-sessions', tool: 'session_list', arguments: {} }
  assert.equal(ExecutorMcpCallPayloadSchema.safeParse({ args, runId }).success, true)
  const owner = { agentId, actorUserId }
  assert.deepEqual(ExecutorMcpCallPayloadSchema.parse({ args, runId, owner }).owner, owner)
  assert.equal(ExecutorMcpCallPayloadSchema.safeParse({ args, runId, owner: { agentId, actorUserId, role: 'x' } }).success, false)
  assert.equal(ExecutorMcpCallPayloadSchema.safeParse({ args, runId, owner: { agentId } }).success, false)
  assert.equal(ExecutorMcpCallPayloadSchema.safeParse({ args, runId, extra: true }).success, false)
  assert.equal(
    ExecutorMcpCallPayloadSchema.safeParse({ args: { ...args, owner }, runId }).success,
    false,
    'an owner inside the model\'s envelope is refused, not honoured',
  )
  assert.equal(executorCodingSessionOwnerKeyInput('exec', { agentId: 'agent', actorUserId: 'user' }), 'exec|agent|user')
})

test('a ticket context rides the owner, and only in its one lowercase spelling', () => {
  const args = { server: 'coding-sessions', tool: 'session_list', arguments: {} }
  const contextId = `ticket:${agentId}:${runId}`
  const owner = { agentId, actorUserId, contextId }
  assert.deepEqual(ExecutorMcpCallPayloadSchema.parse({ args, runId, owner }).owner, owner)
  for (const bad of [
    '', 'ticket:', `ticket:${agentId}`, `lease:${agentId}:${runId}`, `ticket:${agentId}:${runId}:x`,
    `ticket:ABCDEF00-0000-4000-8000-000000000701:${runId}`, `ticket:${agentId}|${runId}`, ` ticket:${agentId}:${runId}`,
  ]) {
    const parsed = ExecutorMcpCallPayloadSchema.safeParse({ args, runId, owner: { ...owner, contextId: bad } })
    assert.equal(parsed.success, false, bad)
  }
})

test('the owner-key text: three ids without a context, exactly as before it existed, and four with one', () => {
  // The same vectors as the executor's daemon test and executor-manage's key
  // test: each runtime hashes this text, and all three must agree on every OS.
  const executorId = '00000000-0000-4000-8000-000000000801'
  const owner = { agentId: '00000000-0000-4000-8000-000000000802', actorUserId: '00000000-0000-4000-8000-000000000803' }
  const contextId = 'ticket:00000000-0000-4000-8000-000000000901:00000000-0000-4000-8000-000000000902'
  assert.equal(
    executorCodingSessionOwnerKeyInput(executorId, owner),
    '00000000-0000-4000-8000-000000000801|00000000-0000-4000-8000-000000000802|00000000-0000-4000-8000-000000000803',
  )
  assert.equal(
    executorCodingSessionOwnerKeyInput(executorId, { ...owner, contextId }),
    '00000000-0000-4000-8000-000000000801|00000000-0000-4000-8000-000000000802|00000000-0000-4000-8000-000000000803'
      + '|ticket:00000000-0000-4000-8000-000000000901:00000000-0000-4000-8000-000000000902',
  )
})

test('the heartbeat may tell the daemon whose sessions to close', () => {
  const base = { connectionEpoch: '3', status: 'online' }
  assert.equal(ExecutorDaemonHeartbeatResponseSchema.safeParse(base).success, true)
  for (const existingSessionsAllowed of [false, true]) {
    const answer = { ...base, existingSessionsAllowed }
    assert.deepEqual(ExecutorDaemonHeartbeatResponseSchema.parse(answer), answer)
  }
  assert.deepEqual(ExecutorDaemonHeartbeatResponseSchema.parse({
    ...base, codingSessionClose: [{ ownerKey, reason: 'lease_ended' }, { ownerKey, sessionId: runId, reason: 'closed_by_person' }],
  }).codingSessionClose?.length, 2)
  for (const bad of [
    [{ ownerKey: 'owner-a', reason: 'lease_ended' }],
    [{ ownerKey, reason: 'Because the lease ended.' }],
    [{ ownerKey, reason: 'lease_ended', note: 'x' }],
  ]) {
    assert.equal(ExecutorDaemonHeartbeatResponseSchema.safeParse({ ...base, codingSessionClose: bad }).success, false)
  }
})

test('only the coding-sessions report carries sessions, and a session carries no transcript', () => {
  const session = {
    sessionId: runId, ownerKey, title: 'Fix the flaky test', status: 'working', agent: 'claude', root: 'nessie',
    updatedAt: '2026-09-23T10:00:00.000Z',
  }
  const status = (server: string) => ({
    server, available: true, observedAt: '2026-09-23T10:00:00.000Z', codingSessions: [session],
  })
  assert.equal(ExecutorLocalMcpReportSchema.safeParse([status('coding-sessions')]).success, true)
  assert.equal(ExecutorLocalMcpReportSchema.safeParse([status('kelpie')]).success, false)
  assert.equal(ExecutorCodingSessionSummarySchema.safeParse({ ...session, lastAssistant: 'I edited…' }).success, false)
  assert.equal(ExecutorCodingSessionSummarySchema.safeParse({ ...session, title: 'x'.repeat(121) }).success, false)
  const record = { ...session, closing: false, ownerAgentName: null,
    ticketWork: { authorName: null, ticket: null } }
  assert.equal(ExecutorCodingSessionRecordSchema.parse(record).ticketWork?.authorName, null)
  assert.equal(ExecutorCodingSessionRecordSchema.safeParse({ ...record,
    ticketWork: { authorName: '', ticket: null } }).success, false)
})

test('a session states its turn and when its last turn ended, and an older report without them still parses', () => {
  const session = {
    sessionId: runId, ownerKey, title: 'Fix the flaky test', status: 'waiting_for_input', agent: 'claude', root: 'nessie',
    updatedAt: '2026-09-23T10:00:00.000Z',
  }
  const status = (sessions: unknown[]) => [{
    server: 'coding-sessions', available: true, observedAt: '2026-09-23T10:00:00.000Z', codingSessions: sessions,
  }]
  assert.equal(ExecutorLocalMcpReportSchema.safeParse(status([session])).success, true, 'an older daemon’s report')
  const turned = { ...session, turn: 3, lastTurnEndedAt: '2026-09-23T09:59:00.000Z' }
  assert.deepEqual(ExecutorCodingSessionSummarySchema.parse(turned), turned)
  assert.equal(ExecutorLocalMcpReportSchema.safeParse(status([turned])).success, true)
  const fresh = { ...session, status: 'working', turn: 0, lastTurnEndedAt: null }
  assert.deepEqual(ExecutorCodingSessionSummarySchema.parse(fresh), fresh, 'no turn has ended yet')
  for (const bad of [{ ...turned, turn: -1 }, { ...turned, turn: 1.5 }, { ...turned, lastTurnEndedAt: '' }]) {
    assert.equal(ExecutorCodingSessionSummarySchema.safeParse(bad).success, false, JSON.stringify(bad))
  }
})
