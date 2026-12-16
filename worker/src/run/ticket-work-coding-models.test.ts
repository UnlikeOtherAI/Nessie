import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { ExecutorCodingModelCatalog } from '@nessie/schemas'
import type { ExecutorCodingSessions } from './executor-coding-sessions.js'
import { ticketWorkCodingSessions, type TicketWorkCodingScope } from './ticket-work-coding-sessions.js'

test('ticket selection uses scoped provider evidence, refreshes a refused selection, and keeps the review independent', async () => {
  const catalog: ExecutorCodingModelCatalog = {
    configDigest: `sha256:${'1'.repeat(64)}`, checkedAt: new Date().toISOString(),
    providers: {
      codex: { status: 'listed', models: [
        { id: 'routine', displayName: 'Routine', description: 'Low latency for small edits',
          selectable: true, efforts: [{ level: 'low' }] },
      ] },
      claude: { status: 'listed', models: [
        { id: 'review', displayName: 'Review', description: 'Complex multi-file review',
          selectable: true, efforts: [{ level: 'high' }] },
      ] },
    },
  }
  const scope: TicketWorkCodingScope = { agentId: 'cto', actorUserId: 'person', allowedRootNames: ['source'],
    codingAgents: ['codex', 'claude'], contextId: 'ctx', executorId: 'computer', modelCatalog: catalog,
    organizationId: 'org', ownerKey: 'key', runId: 'run', taskId: 'task', title: 'Fix a typo', workId: 'work' }
  const sessionIds: string[] = []
  const prisma = {
    $queryRaw: async () => [], $executeRaw: async () => 0,
    agentTicketWork: { findUnique: async () => ({ sessionIds, sessionOrigins: {},
      pullRequestUrl: 'https://github.com/example/example/pull/1' }) },
    executor: { findUnique: async () => null },
  } as unknown as PrismaClient
  const dispatched: Record<string, unknown>[] = []
  const base: ExecutorCodingSessions = { descriptors: [], server: 'coding-sessions',
    execute: async (tool, args, _id, hooks) => {
      if (tool === 'coding_session_list') {
        assert.deepEqual(args, { managedOnly: true })
        hooks?.onList?.({ modelCatalog: catalog,
          subscriptions: [{ accountId: 'private-account', remainingPercent: 92 }],
          sessions: [
            { sessionId: 'unrelated-session', model: 'unrelated-model', lastTurnCostUsd: 25 },
            { sessionId: 'own-session', model: 'requested-alias', lastTurnModel: 'resolved-version',
              lastTurnCostUsd: 0.05, lastTurnDurationMs: 1200, remainingPercent: 47 },
          ] })
        return { success: true, inputSummary: '', output: 'This result is projected by the ticket tool.' }
      }
      dispatched.push(args)
      if (dispatched.length === 1) {
        hooks?.onModelRefused?.()
        return { success: false, inputSummary: '', output: 'Model unavailable before start.' }
      }
      return { success: true, inputSummary: '', output: 'Started.' }
    },
  }
  const tool = ticketWorkCodingSessions(prisma, base, scope)
  const implementer = { agent: 'codex', model: 'routine', effort: 'low', root: 'source',
    task: 'Fix one typo', selectionReason: 'The provider describes low latency for a small edit.' }
  assert.equal((await tool.execute('coding_session_start', implementer, 'before-read')).success, false)
  const initial = await tool.execute('coding_session_list', {}, 'catalog-1')
  assert.match(initial.output, /Low latency for small edits/u)
  assert.match(initial.output, /Complex multi-file review/u)
  assert.match(initial.output, /Follow the published owner and agent instructions for this role/u)
  assert.match(initial.output, /Remaining account allowance is unknown/u)
  assert.doesNotMatch(initial.output, /prefer a different provider|unrelated-model|private-account|remainingPercent/u)
  assert.equal((await tool.execute('coding_session_start', implementer, 'first-attempt')).success, false)
  assert.equal((await tool.execute('coding_session_start', implementer, 'stale-retry')).success, false)
  assert.equal(dispatched.length, 1)

  catalog.providers.codex = { status: 'unavailable', reason: 'signed_out' }
  const updated = await tool.execute('coding_session_list', {}, 'catalog-2')
  assert.match(updated.output, /unavailable \(signed_out\)/u)
  assert.match(updated.output, /Remaining account allowance is unknown/u)
  assert.equal((await tool.execute('coding_session_start', implementer, 'old-choice')).success, false)
  const review = { ...implementer, agent: 'claude', role: 'reviewer', model: 'review', effort: 'high',
    task: 'Review the PR adversarially.', selectionReason: 'Provider describes multi-file review. Comparative cost is unknown.' }
  assert.equal((await tool.execute('coding_session_start', review, 'review')).success, true)
  assert.equal(dispatched.length, 2)
  assert.equal(dispatched[1]?.model, 'review')
  assert.match(String(dispatched[1]?.task), /https:\/\/github\.com\/example\/example\/pull\/1/u)

  // Both roles may use the same provider and model if that is the permitted role choice.
  const fallback = { ...implementer, agent: 'claude', model: 'review', effort: 'high',
    selectionReason: 'The published instructions permit this fallback.' }
  assert.equal((await tool.execute('coding_session_start', fallback, 'implementation-retry')).success, true)
  assert.equal(dispatched[1]?.role, 'reviewer')
  assert.equal(dispatched[2]?.role, 'implementer')
  assert.equal(dispatched[2]?.model, dispatched[1]?.model)
  sessionIds.push('own-session')
  const measured = await tool.execute('coding_session_list', {}, 'measured')
  assert.match(measured.output, /"lastTurnModel":"resolved-version"/u)
  assert.match(measured.output, /"lastTurnCostUsd":0\.05/u)
  assert.match(measured.output, /Remaining account allowance is unknown/u)
  assert.doesNotMatch(measured.output, /unrelated-model|private-account|remainingPercent/u)
})


test('rejects explicit and default Fable choices before a native writer reaches the executor', async () => {
  const fable = { id: 'claude-fable-5', displayName: 'Fable', selectable: true }
  const catalog: ExecutorCodingModelCatalog = {
    configDigest: `sha256:${'2'.repeat(64)}`, checkedAt: new Date().toISOString(),
    providers: { claude: { status: 'listed', models: [fable,
      { id: 'default', resolvedModel: fable.id, displayName: 'Default', selectable: true, isDefault: true },
      { id: 'opus', displayName: 'Opus', selectable: true }] } },
  }
  const scope: TicketWorkCodingScope = { agentId: 'cto', actorUserId: 'person', allowedRootNames: ['source'],
    codingAgents: ['claude'], contextId: 'ctx', executorId: 'computer', modelCatalog: catalog,
    organizationId: 'org', ownerKey: 'key', runId: 'run', taskId: 'task', title: 'Fix a typo', workId: 'work' }
  const prisma = { $queryRaw: async () => [], agentTicketWork: { findUnique: async () => ({ sessionIds: [] }) },
    executor: { findUnique: async () => null } } as unknown as PrismaClient
  const starts: Record<string, unknown>[] = []
  const base: ExecutorCodingSessions = { descriptors: [], server: 'coding-sessions',
    execute: async (name, args, _id, hooks) => {
      if (name === 'coding_session_list') hooks?.onList?.({ modelCatalog: catalog, sessions: [] })
      else starts.push(args)
      return { success: true, inputSummary: '', output: '' }
    },
  }
  const wrapped = ticketWorkCodingSessions(prisma, base, scope)
  await wrapped.execute('coding_session_list', {}, 'list')
  const start = (model?: string) => wrapped.execute('coding_session_start',
    { root: 'source', task: 'Fix a typo', selectionReason: 'Use an advertised ticket writer', model }, 'start')
  for (const model of [fable.id, 'default', undefined]) {
    const result = await start(model)
    assert.equal(result.success, false)
    assert.match(result.output, /Fable is reserved/u)
  }
  assert.equal(starts.length, 0)
  assert.equal((await start('opus')).success, true)
  assert.equal(starts[0]?.model, 'opus')

  const unresolvedDefault: ExecutorCodingModelCatalog = {
    configDigest: `sha256:${'3'.repeat(64)}`, checkedAt: new Date().toISOString(),
    providers: { claude: { status: 'listed', models: [
      { id: 'default', displayName: 'Default', selectable: true, isDefault: true },
      { id: 'opus', displayName: 'Opus', selectable: true }] } },
  }
  const unresolvedScope: TicketWorkCodingScope = { ...scope, modelCatalog: unresolvedDefault }
  const unresolvedStarts: Record<string, unknown>[] = []
  const unresolvedBase: ExecutorCodingSessions = { descriptors: [], server: 'coding-sessions',
    execute: async (name, args, _id, hooks) => {
      if (name === 'coding_session_list') hooks?.onList?.({ modelCatalog: unresolvedDefault, sessions: [] })
      else unresolvedStarts.push(args)
      return { success: true, inputSummary: '', output: '' }
    },
  }
  const unresolvedWrapped = ticketWorkCodingSessions(prisma, unresolvedBase, unresolvedScope)
  await unresolvedWrapped.execute('coding_session_list', {}, 'list-unresolved')
  for (const model of ['default', undefined]) {
    const result = await unresolvedWrapped.execute('coding_session_start',
      { root: 'source', task: 'Fix a typo', selectionReason: 'Use an advertised ticket writer', model }, 'start-unresolved')
    assert.equal(result.success, false)
    assert.match(result.output, /specific approved Claude model/u)
  }
  assert.equal(unresolvedStarts.length, 0)
})
