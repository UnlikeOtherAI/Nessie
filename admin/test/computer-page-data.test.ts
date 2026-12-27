import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError } from '@nessie/client-core'
import type {
  ExecutorCodingSessionListResponse, ExecutorRecordResponse, ExecutorSharingView,
} from '@nessie/schemas'

import {
  accessErrorKey, isSessionRunning, lifecycleFor, toComputerDetail, type ComputerSources,
} from '../src/components/features/executors/home/computer-page-data.js'
import { canReadCodingSessionReport, type ExecutorAccessViewWithLocalMcp } from '../src/facades/executors/local-mcp.js'

/**
 * One computer's page is drawn from its model, and the model from what the
 * API answered this reader — nothing else. These cases pin the two things
 * that would otherwise lie on screen: a part only administrators may read is
 * `null` (the page says who can see it) rather than empty, and a state the
 * three presence words cannot carry keeps its own name.
 */

const executorId = '00000000-0000-4000-8000-0000000000c1'
const owner = '00000000-0000-4000-8000-0000000000a1'
const reader = '00000000-0000-4000-8000-0000000000a2'
const other = '00000000-0000-4000-8000-0000000000a3'
const at = (minute: number) => `2026-10-06T12:${String(minute).padStart(2, '0')}:00.000Z`

const record = (extra: Partial<ExecutorRecordResponse> = {}): ExecutorRecordResponse => ({
  authorizationRevision: 1,
  createdAt: at(0),
  id: executorId,
  label: 'Studio Mac',
  platformFacts: {
    platform: { architecture: 'arm64', os: 'macos', osMajorVersion: 15 },
    sandboxBackend: 'none',
    supervisor: 'launchd',
  },
  profiles: ['workspace_sandbox'],
  scope: { kind: 'private', organizationId: '00000000-0000-4000-8000-0000000000f1' },
  status: 'online',
  updatedAt: at(0),
  ...extra,
} as ExecutorRecordResponse)

const revision = (number: number, reviewStatus: 'active' | 'pending_review', operationKeys: string[]) => ({
  codingSessions: undefined,
  commandAllowlist: ['git', 'pnpm'],
  localPolicyDigest: `sha256:${String(number).repeat(64)}`,
  mcpServers: ['kelpie', 'coding-sessions'],
  operationKeys,
  profiles: ['workspace_sandbox'],
  reviewStatus,
  revision: number,
  workspaceFolders: ['website'],
})

const access = (canManage: boolean): ExecutorAccessViewWithLocalMcp => ({
  canManage,
  effectiveAccess: { organizationRole: 'member', privateAssignment: canManage ? 'admin' : 'use', projectRole: null },
  executorId,
  ...(canManage ? {
    descriptorRevisions: [
      revision(3, 'pending_review', ['file.read', 'command.run', 'mcp.call']),
      revision(2, 'active', ['file.list', 'file.read', 'mcp.call']),
    ],
    sessions: [{ createdAt: at(5), id: '00000000-0000-4000-8000-0000000000d1', originChannelId: other,
      profile: 'coding_session', status: 'stopped', updatedAt: at(6) }],
  } : {}),
} as ExecutorAccessViewWithLocalMcp)

const sharing: ExecutorSharingView = {
  availablePeople: [{ name: 'Petra', userId: other }, { name: 'Jana', userId: reader }],
  availableProjects: [{ name: 'Website', projectId: '00000000-0000-4000-8000-0000000000b1' }],
  everyone: false,
  executorId,
  ownerUserId: owner,
  people: [{ name: 'Ondrej', role: 'admin', userId: owner }, { name: 'Jana', role: 'admin', userId: reader }],
  projects: [{ name: 'Website', projectId: '00000000-0000-4000-8000-0000000000b1' }],
  teamId: '00000000-0000-4000-8000-0000000000e1',
}

const session = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
  agent: 'claude', root: 'website', sessionId: id, status, title: `Session ${id.slice(-1)}`, updatedAt: at(10), ...extra,
})

const coding: ExecutorCodingSessionListResponse = {
  canClose: true,
  sessions: [
    { ...session('00000000-0000-4000-8000-000000000001', 'working'), closing: false, ownerAgentName: 'CTO',
      ownerKey: `sha256:${'1'.repeat(64)}` },
    { ...session('00000000-0000-4000-8000-000000000002', 'waiting_for_input', { origin: 'external' }), closing: false,
      ownerAgentName: null, ownerKey: `sha256:${'0'.repeat(64)}` },
  ],
} as ExecutorCodingSessionListResponse

const sources = (extra: Partial<ComputerSources> = {}): ComputerSources => ({
  access: access(true),
  agentGrants: {
    agents: [
      { agentId: other, allowed: true, name: 'CTO', role: 'Engineering', tools: null, visibility: 'team' },
      { agentId: owner, allowed: null, name: 'Scout', role: null, tools: null, visibility: 'team' },
    ],
    canManage: true, manageReason: null, rule: 'listed', subjectId: `computer:${executorId}`, toolsLabel: null,
  },
  codingSessions: coding,
  drafts: [],
  hostSessions: [{ ...session('00000000-0000-4000-8000-000000000003', 'closed'), executorId, executorLabel: 'Studio Mac',
    shared: false } as ComputerSources['hostSessions'][number]],
  leases: [],
  models: [],
  personName: (userId) => `person ${userId.slice(-1)}`,
  record: record(),
  sharing,
  until: () => '14:30',
  viewerUserId: reader,
  ...extra,
})

test('an administrator reads what the signed report in force allows, never a pending one', () => {
  const computer = toComputerDetail(sources())
  // Revision 3 is newer but pending: its programs are not what the computer offers.
  assert.deepEqual(computer.allowed, { apps: ['Kelpie'], folders: ['website'], programs: [] })
  assert.equal(computer.os, 'macos')
  assert.deepEqual(computer.agents, ['CTO'])
  assert.deepEqual(computer.agentChoices?.map((agent) => [agent.name, agent.allowed]), [['CTO', true], ['Scout', false]])
})

test('the owner is named apart from the people it is shared with, and candidates exclude both', () => {
  const computer = toComputerDetail(sources())
  assert.equal(computer.sharing?.owner, 'Ondrej')
  assert.deepEqual(computer.sharing?.people.map((person) => person.name), ['Jana'])
  assert.deepEqual(computer.sharing?.candidates.people.map((person) => person.name), ['Petra'])
  assert.deepEqual(computer.sharing?.candidates.projects, [])
  assert.deepEqual(computer.access, { by: 'Ondrej', kind: 'person' })
  assert.deepEqual(toComputerDetail(sources({ record: record({ pairedByViewer: true }) })).access, { kind: 'yours' })
})

test('a reader who does not administer it is told who can see more, never shown an empty answer', () => {
  const computer = toComputerDetail(sources({
    access: access(false), agentGrants: null, codingSessions: null, leases: null, sharing: null,
  }))
  for (const part of ['access', 'agentChoices', 'allowed', 'history', 'inUse', 'sharing'] as const) {
    assert.equal(computer[part], null, `${part} is the administrators' to read`)
  }
  assert.deepEqual(computer.lifecycle, [])
  assert.deepEqual(computer.agents, [])
  // The sessions they may watch are theirs whatever their standing.
  assert.deepEqual(computer.sessions.map((entry) => [entry.id.slice(-1), entry.canOpen]), [['3', true]])
})

test('states the presence words cannot carry keep their own name and the computer’s own words', () => {
  const read = (status: ExecutorRecordResponse['status'], statusDetail?: string) =>
    toComputerDetail(sources({ record: record({ status, ...(statusDetail ? { statusDetail } : {}) }) }))
  assert.deepEqual([read('revoked').presence, read('revoked').condition], ['offline', 'disconnected'])
  assert.deepEqual([read('draining').presence, read('draining').condition], ['online', 'finishing'])
  assert.deepEqual([read('pending_pairing').condition, read('online').condition], ['unfinished', null])
  assert.equal(read('error', 'Disk full').conditionDetail, 'Disk full')
  assert.equal(read('offline', 'stale note').conditionDetail, null)
})

test('the lifecycle offers what the state allows, and Remove always', () => {
  assert.deepEqual(lifecycleFor('online'), ['pause', 'revoke', 'remove'])
  assert.deepEqual(lifecycleFor('paused'), ['resume', 'revoke', 'remove'])
  assert.deepEqual(lifecycleFor('revoked'), ['remove'])
  assert.deepEqual(lifecycleFor('pending_pairing'), ['remove'])
  assert.deepEqual(lifecycleFor('draining'), ['revoke', 'remove'])
})

test('only a matching management read can request a checked coding session report', () => {
  const manager = access(true)
  const bridge = { available: true, observedAt: at(5), server: 'coding-sessions', toolCount: 8 }
  assert.equal(canReadCodingSessionReport(executorId), false)
  assert.equal(canReadCodingSessionReport(other, manager), false)
  assert.equal(canReadCodingSessionReport(executorId, access(false)), false)
  assert.equal(canReadCodingSessionReport(executorId, manager), true, 'older computers can omit bridge status')
  assert.equal(canReadCodingSessionReport(executorId, { ...manager, localMcp: [bridge] }), false)
  assert.equal(canReadCodingSessionReport(executorId, { ...manager,
    localMcp: [{ ...bridge, codingSessions: [] }],
  }), true, 'an empty report was checked')
})

test('sessions join the machine’s report to the ones the reader may watch, newest first', () => {
  const computer = toComputerDetail(sources())
  const byId = new Map(computer.sessions.map((entry) => [entry.id.slice(-1), entry]))
  assert.equal(byId.get('1')?.status, 'working')
  assert.equal(byId.get('1')?.agent, 'CTO')
  assert.equal(byId.get('1')?.canClose, true)
  // A session found already open was not started through Nessie, so Nessie does not close it.
  assert.equal(byId.get('2')?.canClose, false)
  assert.equal(byId.get('2')?.status, 'waiting')
  assert.equal(byId.get('3')?.status, 'done')
  assert.equal(computer.running, 2)
  assert.deepEqual(computer.history?.map((entry) => [entry.work, entry.state, entry.channelId]),
    [['coding', 'stopped', other]])
})

test('a saved native conversation is listed but never counted as running', () => {
  const saved = { ...session('00000000-0000-4000-8000-000000000004', 'unknown', { origin: 'external' }), closing: false,
    ownerAgentName: null, ownerKey: `sha256:${'0'.repeat(64)}` }
  const computer = toComputerDetail(sources({
    codingSessions: { ...coding, sessions: [...coding.sessions, saved] } as ExecutorCodingSessionListResponse,
  }))
  const row = computer.sessions.find((entry) => entry.id === saved.sessionId)
  assert.equal(row?.status, 'unknown')
  assert.equal(row && isSessionRunning(row), false)
  assert.equal(computer.running, 2)
})

test('ticket work preserves an unavailable canonical author without inventing a name', () => {
  const active = coding.sessions[0]!
  const computer = toComputerDetail(sources({ codingSessions: { ...coding,
    sessions: [{ ...active, ticketWork: { authorName: null, ticket: null } }] } }))
  assert.deepEqual(computer.sessions.find(row => row.id === active.sessionId)?.ticket,
    { author: null, href: null, title: null })
})

test('a payload this build cannot read asks for an update, not a retry', () => {
  assert.equal(accessErrorKey(new ApiClientError('bad', 'INVALID_RESPONSE', 200)), 'staleBuild')
  assert.equal(accessErrorKey(new ApiClientError('nope', 'FORBIDDEN', 403)), 'loadFailed')
  assert.equal(accessErrorKey(new Error('network down')), 'loadFailed')
})
