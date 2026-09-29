import assert from 'node:assert/strict'
import test from 'node:test'

import { ToolCatalog, type CatalogOperation } from '@nessie/runtime'

import { createConsumedSourceSink } from './disclosure-basis.js'
import {
  preloadAdmitsScope,
  readToolPreloadMode,
  RUN_PREPARATION_TIMEOUT_MS,
  startRunPreparation,
  type PreparationPrisma,
} from './run-preparation.js'
import type { RunContext } from './types.js'

/**
 * The structural sources over a fake Prisma, in precedence, with the drop
 * record; the app-group disclosure check; a resume and the flag; the record
 * written with the seed. Nothing here reads a person's words.
 */

const ORG = '10000000-0000-4000-8000-000000000001'
const TEAM = '10000000-0000-4000-8000-000000000002'
const PROJECT = '10000000-0000-4000-8000-000000000003'
const CHANNEL = '10000000-0000-4000-8000-000000000004'
const AGENT = '10000000-0000-4000-8000-000000000005'
const RUN = '10000000-0000-4000-8000-000000000006'
const THREAD = '10000000-0000-4000-8000-000000000007'
const TRIGGER = '10000000-0000-4000-8000-000000000008'
const PERSON = '10000000-0000-4000-8000-000000000009'

const context = (overrides: Partial<RunContext> = {}): RunContext => ({
  agent: { id: AGENT, agentKind: 'shared' },
  boundAgentIds: [AGENT],
  channel: {
    id: CHANNEL, organizationId: ORG, projectId: PROJECT, teamId: TEAM, visibility: 'public', systemChannelType: null,
  },
  consumedSources: createConsumedSourceSink(),
  run: {
    id: RUN, threadId: THREAD, createdAt: new Date(), replyPlacement: null, principalUserId: null, triggerId: null,
  },
  ...overrides,
} as unknown as RunContext)

type Written = { runId: string; record: unknown }

/** A fake Prisma: the previous run's set, the anchor's runs and their calls, and what the record write saw. */
const prisma = (facts: {
  sticky?: string[]
  historyRuns?: Array<{ id: string; calls: string[] }>
  slow?: boolean
} = {}) => {
  const written: Written[] = []
  const seen: { stickyWhere?: unknown; historyWhere?: unknown } = {}
  const delay = <T>(value: T): Promise<T> => facts.slow
    ? new Promise((resolve) => setTimeout(() => resolve(value), RUN_PREPARATION_TIMEOUT_MS + 200))
    : Promise.resolve(value)
  const fake: PreparationPrisma = {
    run: {
      findFirst: (async (args: { where: unknown }) => {
        seen.stickyWhere = args.where
        return delay(facts.sticky ? { activeToolIds: facts.sticky } : null)
      }) as never,
      findMany: (async (args: { where: unknown }) => {
        seen.historyWhere = args.where
        return (facts.historyRuns ?? []).map((run) => ({ id: run.id }))
      }) as never,
    },
    toolCall: {
      findMany: (async (args: { where: { toolName: { not: string } } }) => (facts.historyRuns ?? []).flatMap((run) =>
        run.calls.filter((toolName) => toolName !== args.where.toolName.not)
          .map((toolName) => ({ runId: run.id, toolName })))) as never,
    },
    runPreparation: {
      upsert: (async (args: { create: Written }) => { written.push(args.create); return args.create }) as never,
    },
  }
  return { prisma: fake, seen, written }
}

/** A catalog of many fat builtins, so the half budget admits only a few. */
const fatOperation = (id: string, capability: string, label: string): CatalogOperation => ({
  capabilityId: capability, capabilityLabel: label, capabilityBrief: `Work with ${label}.`,
  descriptor: { toolName: id, description: `Use ${id}. ${'x'.repeat(1_800)}`, inputSchema: { type: 'object' } },
  summary: `Use ${id}`,
})
const bigCatalog = (): ToolCatalog => new ToolCatalog([
  ...Array.from({ length: 12 }, (_, index) => fatOperation(`ticket_${index}`, 'projects', 'Projects & tickets')),
  ...Array.from({ length: 12 }, (_, index) => fatOperation(`msg_${index}`, 'conversation', 'Conversation')),
])

const mcp = (entries: Array<{ exposedName: string; scopeType: string; scopeId: string }>) => ({
  entries: entries.map((entry) => ({ ...entry, instanceId: 'inst', connectorLabel: 'Connector' })),
})

test('the flag is read once per run: structural by default, off and jev when set', () => {
  assert.equal(readToolPreloadMode({}), 'structural')
  assert.equal(readToolPreloadMode({ NESSIE_TOOL_PRELOAD: ' OFF ' }), 'off')
  assert.equal(readToolPreloadMode({ NESSIE_TOOL_PRELOAD: 'jev' }), 'jev')
  assert.equal(readToolPreloadMode({ NESSIE_TOOL_PRELOAD: 'sometimes' }), 'structural')
})

test('the sticky set restores whole from the previous completed run in the same conversation key', async () => {
  const sticky = ['ticket_0', 'ticket_1', 'ticket_2', 'ticket_3', 'ticket_4', 'ticket_5', 'ticket_6']
  const db = prisma({ sticky })
  const ctx = context({ replyRootMessageId: '10000000-0000-4000-8000-00000000000a' } as Partial<RunContext>)
  const handle = startRunPreparation(db.prisma, ctx, { mode: 'structural', resumed: false })
  const catalog = bigCatalog()
  const outcome = await handle.settle({ catalog, mcpToolset: mcp([]) })
  assert.ok(outcome?.seeded)
  assert.deepEqual(outcome.record.tools.bySource.sticky, sticky)
  assert.ok(sticky.every((id) => catalog.isActive(id) && catalog.isPinned(id)))
  assert.deepEqual(db.seen.stickyWhere, {
    agentId: AGENT, id: { not: RUN }, principalUserId: null,
    replyRootMessageId: '10000000-0000-4000-8000-00000000000a', status: 'completed', threadId: THREAD,
  })
  assert.deepEqual(outcome.record.tools.capabilities, [{ id: 'projects', label: 'Projects & tickets' }])
  assert.equal(outcome.record.jev.outcome, 'skipped')
  assert.equal(db.written.length, 1)
  assert.equal(db.written[0]!.runId, RUN)
})

test('history ranks the anchor\'s last runs\' calls by how many runs called them, the gateway excluded', async () => {
  const db = prisma({ historyRuns: [
    { id: 'r1', calls: ['msg_3', 'ticket_1', 'tool_catalog'] },
    { id: 'r2', calls: ['msg_3', 'tool_catalog', 'ghost'] },
    { id: 'r3', calls: ['msg_3', 'ticket_1', 'msg_7'] },
  ] })
  const ctx = context({ run: { id: RUN, threadId: THREAD, createdAt: new Date(), replyPlacement: null,
    principalUserId: null, triggerId: TRIGGER } } as Partial<RunContext>)
  const catalog = bigCatalog()
  const outcome = await startRunPreparation(db.prisma, ctx, { mode: 'structural', resumed: false })
    .settle({ catalog, mcpToolset: mcp([]) })
  assert.deepEqual(outcome?.record.tools.bySource.history, ['msg_3', 'ticket_1', 'msg_7'])
  assert.deepEqual(outcome?.record.tools.dropped, [{ id: 'ghost', reason: 'unknown', source: 'history' }])
  assert.deepEqual((db.seen.historyWhere as { triggerId: string }).triggerId, TRIGGER)
  assert.deepEqual(outcome?.record.tools.capabilities.map((c) => c.id), ['conversation', 'projects'])
})

test('precedence: sticky within the full budget, then the rest cut at the half with each drop recorded', async () => {
  const sticky = Array.from({ length: 9 }, (_, index) => `ticket_${index}`)
  const db = prisma({ sticky, historyRuns: [{ id: 'r1', calls: ['msg_0', 'msg_1'] }] })
  const ctx = context({ run: { id: RUN, threadId: THREAD, createdAt: new Date(), replyPlacement: null,
    principalUserId: null, triggerId: TRIGGER } } as Partial<RunContext>)
  const catalog = bigCatalog()
  const outcome = await startRunPreparation(db.prisma, ctx, { mode: 'structural', resumed: false })
    .settle({ catalog, mcpToolset: mcp([]), preparedToolName: 'msg_5' })
  assert.deepEqual(outcome?.record.tools.bySource.sticky, sticky)
  assert.equal(outcome?.record.tools.bySource.history, undefined, 'the half budget was full')
  assert.deepEqual(outcome?.record.tools.dropped.map((drop) => [drop.id, drop.source, drop.reason]), [
    ['msg_0', 'history', 'budget'], ['msg_1', 'history', 'budget'], ['msg_5', 'prepared', 'budget'],
  ])
})

test('a prepared call\'s tool and DeepCRM\'s opening set are structural sources', async () => {
  const catalog = new ToolCatalog([
    ...Array.from({ length: 12 }, (_, index) => fatOperation(`msg_${index}`, 'conversation', 'Conversation')),
    { ...fatOperation('mcp_crm_search', 'deep-crm', 'DeepCRM'), opening: true },
    fatOperation('mcp_crm_export', 'deep-crm', 'DeepCRM'),
  ])
  const db = prisma()
  const outcome = await startRunPreparation(db.prisma, context(), { mode: 'structural', resumed: false })
    .settle({
      catalog, mcpToolset: mcp([{ exposedName: 'mcp_crm_search', scopeId: TEAM, scopeType: 'team' }]),
      preparedToolName: 'msg_5',
    })
  assert.deepEqual(outcome?.record.tools.bySource['deep-crm'], ['mcp_crm_search'],
    'the opening set, not the capability')
  assert.deepEqual(outcome?.record.tools.bySource.prepared, ['msg_5'])
  assert.deepEqual(outcome?.record.tools.capabilities, [
    { id: 'deep-crm', label: 'DeepCRM' }, { id: 'conversation', label: 'Conversation' },
  ])
  assert.equal(catalog.isPinned('msg_5'), true)
})

test('a connected app\'s group is preloaded only where its scope adds nothing to the reply', async () => {
  const team = { scopeId: TEAM, scopeType: 'team' }
  const personal = { scopeId: PERSON, scopeType: 'user' }
  const shared = context()
  assert.equal(preloadAdmitsScope(shared, team), true, 'a team connector in a room of that team')
  assert.equal(preloadAdmitsScope(shared, personal), false, 'a personal connector in a shared room')
  const dm = context({ soleReaderUserId: PERSON, soleReaderScopes: [] } as Partial<RunContext>)
  assert.equal(preloadAdmitsScope(dm, personal), true, 'a person\'s own connector in their DM')
  const consumed = context()
  consumed.consumedSources.add(personal)
  assert.equal(preloadAdmitsScope(consumed, personal), true, 'a scope the run already consumed')

  // Through the seed: the refused group is recorded as a `disclosure` drop and the reply's basis is unchanged.
  const catalog = new ToolCatalog([
    { ...fatOperation('mcp_team_search', 'connected-apps', 'Connected apps'), groupId: 'team-app' },
    { ...fatOperation('mcp_me_search', 'connected-apps', 'Connected apps'), groupId: 'me-app' },
  ])
  const db = prisma({ sticky: ['mcp_team_search', 'mcp_me_search'] })
  const outcome = await startRunPreparation(db.prisma, shared, { mode: 'structural', resumed: false })
    .settle({ catalog, mcpToolset: mcp([
      { exposedName: 'mcp_team_search', ...team }, { exposedName: 'mcp_me_search', ...personal },
    ]) })
  assert.deepEqual(outcome?.record.tools.seeded, ['mcp_team_search'])
  // Recorded once, under the first source that asked: here the whole small catalog, ahead of the sticky set.
  assert.deepEqual(outcome?.record.tools.dropped, [{ id: 'mcp_me_search', reason: 'disclosure', source: 'catalog' }])
  assert.equal(shared.consumedSources.size(), 0)
})

test('a resume settles to nothing; the flag off seeds nothing and says so; a slow read is dropped', async () => {
  const resumed = startRunPreparation(prisma({ sticky: ['ticket_0'] }).prisma, context(),
    { mode: 'structural', resumed: true })
  assert.equal(await resumed.settle({ catalog: bigCatalog(), mcpToolset: mcp([]) }), null)

  const off = prisma({ sticky: ['ticket_0'] })
  const catalog = bigCatalog()
  const outcome = await startRunPreparation(off.prisma, context(), { mode: 'off', resumed: false })
    .settle({ catalog, mcpToolset: mcp([]) })
  assert.equal(outcome?.seeded, false)
  assert.deepEqual(outcome?.record.tools.seeded, [])
  assert.equal(outcome?.record.jev.reason, 'off')
  assert.deepEqual(catalog.snapshot().activeIds, [])

  const slow = prisma({ sticky: ['ticket_0'], slow: true })
  const started = Date.now()
  const late = await startRunPreparation(slow.prisma, context(), { mode: 'structural', resumed: false })
    .settle({ catalog: bigCatalog(), mcpToolset: mcp([]) })
  assert.ok(Date.now() - started < RUN_PREPARATION_TIMEOUT_MS + 150, 'the seed point waits for the budget, no longer')
  assert.equal(late?.record.tools.bySource.sticky, undefined, 'an answer that missed the seed point is never applied')
})
