import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { TicketChangedStoredConfigSchema } from '@nessie/schemas'

import { decideTicketTrigger } from './ticket-trigger-decision.js'
import { loadTicketWorkDigest, renderTicketWorkDigest } from './ticket-work-digest.js'
import { renderTicketWorkKickoff } from './ticket-work-kickoff.js'
import { renderPlan } from '../run/execute/run-work-log-render.js'
import { emptyWorkState } from '../run/execute/run-work-state.js'

test('renderTicketWorkDigest formats evals, PR checks, spend, blockers and redacts cross-project titles', () => {
  const lines = renderTicketWorkDigest({
    evals: {
      total: 3,
      ticked: 1,
      open: [
        { id: 'eval-1', title: 'Export invoice PDF', liveVerification: false },
        { id: 'eval-2', title: 'Live staging smoke', liveVerification: true },
      ],
    },
    checklist: {
      total: 4,
      completed: 2,
      open: [{ key: 'step-3', title: 'Run review' }],
    },
    dependencies: {
      incompleteBlockers: [
        {
          id: 't-1', status: 'review', sameProject: true, number: 17,
          title: 'Fix auth token', prNumber: 24, prState: 'OPEN',
        },
        {
          id: 't-2', status: 'todo', sameProject: false, number: null,
          title: null, prNumber: null, prState: null,
        },
      ],
      dependentCount: 2,
    },
    prStatus: {
      state: 'OPEN',
      head: 'abcdef1234567890abcdef1234567890abcdef12',
      conflicts: 'present',
      checks: { passed: 6, failed: 2, pending: 0 },
    },
    codingUsage: {
      runs: 54,
      inputTokens: 269_347_237,
      cacheReadTokens: 266_000_000,
      outputTokens: 527_369,
    },
    recentComments: [
      {
        id: 'c-1',
        author: 'Ondrej',
        createdAt: new Date('2026-12-29T10:15:00Z'),
        preview: 'Please check PR #25 review comments.',
      },
    ],
    sessions: [
      {
        sessionId: 'sess-1',
        state: 'working',
        branch: 't3/ie-24',
        model: 'gpt-6.3-astra',
        prNumber: 25,
        prHead: 'abcdef1234567890abcdef1234567890abcdef12',
        prConflicts: 'present',
        pendingTurn: false,
        released: false,
        openQuestions: 1,
        snoozedUntil: '2026-12-30T01:00:00Z',
        usage: {
          runs: 25,
          inputTokens: 120_000_000,
          cacheReadTokens: 118_500_000,
          peakTurnInputTokens: 38_700_000,
        },
      },
    ],
  })
  const text = lines.join('\n')
  assert.match(text, /Evals: 1\/3 ticked/)
  assert.match(text, /"Live staging smoke" \[live\] \(evalId=eval-2\)/)
  assert.match(text, /Checklist: 2\/4 done/)
  assert.match(text, /#17 "Fix auth token" \[review, PR #24 OPEN\]/)
  assert.match(text, /cross-project blocker \[todo\]/)
  assert.match(text, /PR status: state=OPEN; head=abcdef123; conflicts=present; checks=6 passed, 2 failed, 0 pending\./)
  assert.match(text, /Coding session spend \(this ticket\): 54 runs, 269\.3M input \(99% cached\) \/ 527k output tokens\./)
  assert.match(text, /sessionId=sess-1, state=working, model=gpt-6\.3-astra, branch=t3\/ie-24/)
  assert.match(text, /PR #25 @abcdef123, conflicts=present, runs=25, in=120\.0M \(99% cached\), peakTurn=38\.7M, highContextReplay=true, openQuestions=1, snoozedUntil=2026-12-30 01:00Z/)
  assert.match(text, /highContextReplay=true is replaying large thread history/)
  assert.match(text, /pullRequest:true/)
})

test('decideTicketTrigger wakes live work on human evals_updated and on agent/system dependency_unblocked', () => {
  const colInProgress = randomUUID()
  const colDone = randomUUID()
  const agentId = randomUUID()
  const runId = randomUUID()
  const trigger = {
    agentId,
    config: TicketChangedStoredConfigSchema.parse({
      boardId: randomUUID(),
      onAssignment: false,
      typeIds: [],
      endOn: [{ category: 'done' }],
      follow: { kinds: ['comment', 'description', 'moved'], includeSourceEvents: false },
      pickup: { columnIds: [colInProgress], assignOnPickup: true },
    }),
    columns: [
      { id: colInProgress, category: 'in_progress' as const },
      { id: colDone, category: 'done' as const },
    ],
  }
  const liveWork = { id: randomUUID(), status: 'active' as const, live: true }

  const evalWake = decideTicketTrigger({
    eventType: 'evals_updated',
    origin: { kind: 'session' },
    authorCanEditBoard: true,
    toColumnId: null,
    fromColumnId: null,
  }, trigger, liveWork)
  assert.equal(evalWake.kind, 'follow')
  assert.equal(evalWake.wakeReason, 'ticket_description_changed')

  const agentEvalRefused = decideTicketTrigger({
    eventType: 'evals_updated',
    origin: { kind: 'agent', agentId, runId },
    authorCanEditBoard: false,
    toColumnId: null,
    fromColumnId: null,
  }, trigger, liveWork)
  assert.equal(agentEvalRefused.kind, 'skip')

  const depWake = decideTicketTrigger({
    eventType: 'dependency_unblocked',
    origin: { kind: 'agent', agentId, runId },
    authorCanEditBoard: false,
    toColumnId: null,
    fromColumnId: null,
  }, trigger, liveWork)
  assert.equal(depWake.kind, 'follow')
  assert.equal(depWake.wakeReason, 'ticket_moved')
})

test('renderPlan renders neutral empty plan without nudging extra context_view calls', () => {
  assert.equal(renderPlan(emptyWorkState()), 'Plan: none.')
})

test('loadTicketWorkDigest scopes spend, includes subagents, drops cancelled blockers, checks snooze', async () => {
  let capturedUsageWhere: unknown = null
  const fakeDb = {
    taskEval: { findMany: async () => [] },
    taskChecklist: { findUnique: async () => null },
    taskDependency: {
      findMany: async () => [
        {
          dependsOn: {
            id: 'b-open', projectId: 'proj-1', status: 'review', archivedAt: null, number: 17,
            title: 'Stock movements',
            agentWork: [{ pullRequestUrl: 'https://github.com/ImagePrintCz/ERP/pull/24', lastPrState: 'OPEN' }],
          },
        },
        {
          dependsOn: {
            id: 'b-cancelled', projectId: 'proj-1', status: 'cancelled', archivedAt: null, number: 18,
            title: 'Dropped ticket', agentWork: [],
          },
        },
        {
          dependsOn: {
            id: 'b-other', projectId: 'proj-2', status: 'in_progress', archivedAt: null, number: 99,
            title: 'Secret title',
            agentWork: [{ pullRequestUrl: 'https://github.com/org/other/pull/9', lastPrState: 'OPEN' }],
          },
        },
      ],
      count: async () => 1,
    },
    taskComment: { findMany: async () => [] },
    devTicketWriter: {
      findMany: async () => [
        {
          id: 'w-1', sessionId: 'thread:shared', branch: 't3/ie-24', prNumber: 25, prHead: 'oldhead12345',
          feedbackState: { snapshot: { state: 'open', head: 'freshhead987654', conflicts: 'clear' } },
          pendingTurn: null, releasedAt: null, withdrawnAt: null,
          intent: { choice: { model: 'gpt-6.3-astra' } }, configured: null, coordination: [],
        },
        {
          id: 'w-2', sessionId: 'thread:old', branch: 't3/old', prNumber: null, prHead: null,
          feedbackState: null, pendingTurn: null, releasedAt: new Date('2026-12-29T00:00:00Z'), withdrawnAt: null,
          intent: null, configured: null, coordination: [],
        },
      ],
    },
    devThreadLink: {
      findMany: async () => [
        { id: 'w-1', environmentId: 'env-1', state: 'idle', organizeState: { snoozed: true, snoozedUntil: '2099-01-01T00:00:00Z' } },
        { id: 'w-2', environmentId: 'env-2', state: 'closed', organizeState: { snoozed: false, snoozedUntil: '2099-01-01T00:00:00Z' } },
      ],
    },
    devUsageThread: {
      findMany: async () => [
        { id: 'ut-1', environmentId: 'env-1', threadId: 'thread:shared' },
        { id: 'ut-other-env', environmentId: 'env-other', threadId: 'thread:shared' },
        { id: 'ut-2', environmentId: 'env-2', threadId: 'thread:old' },
      ],
    },
    agentTicketWork: {
      findUnique: async () => ({ lastPrState: 'OPEN', lastChecks: { passed: 6, failed: 2, pending: 0 } }),
    },
    devRunUsage: {
      aggregate: async (args: { where: unknown }) => {
        capturedUsageWhere = args.where
        return {
          _count: { _all: 12 },
          _sum: {
            inputTokens: 1_000_000n, cacheReadTokens: 900_000n, otherInputTokens: 500_000n,
            outputTokens: 20_000n, otherOutputTokens: 5_000n,
          },
        }
      },
      groupBy: async () => [
        {
          usageThreadId: 'ut-1',
          _count: { _all: 14 },
          _sum: { inputTokens: 85_000_000n, cacheReadTokens: 84_000_000n, otherInputTokens: 0n },
          _max: { inputTokens: 22_000_000n },
        },
        {
          usageThreadId: 'ut-other-env',
          _count: { _all: 99 },
          _sum: { inputTokens: 999_000_000n, cacheReadTokens: 998_000_000n, otherInputTokens: 0n },
          _max: { inputTokens: 50_000_000n },
        },
        {
          usageThreadId: 'ut-2',
          _count: { _all: 20 },
          _sum: { inputTokens: 100_000_000n, cacheReadTokens: 99_000_000n, otherInputTokens: 0n },
          _max: { inputTokens: 30_000_000n },
        },
      ],
    },
  } as unknown as Parameters<typeof loadTicketWorkDigest>[0]

  const digest = await loadTicketWorkDigest(fakeDb, {
    taskId: 'task-1', organizationId: 'org-1', teamId: 'team-1', projectId: 'proj-1', workId: 'work-1',
  })
  assert.ok(digest)
  assert.deepEqual(capturedUsageWhere, {
    taskId: 'task-1',
    coverage: { not: 'not_started' },
    thread: { organizationId: 'org-1', teamId: 'team-1', projectId: 'proj-1' },
  })
  assert.deepEqual(digest.codingUsage, {
    runs: 12, inputTokens: 1_500_000, cacheReadTokens: 900_000, outputTokens: 25_000,
  })
  assert.deepEqual(digest.prStatus, {
    state: 'OPEN', head: 'freshhead987654', conflicts: 'clear', checks: { passed: 6, failed: 2, pending: 0 },
  })
  assert.equal(digest.dependencies.incompleteBlockers.length, 2)
  assert.equal(digest.dependencies.incompleteBlockers[0]?.prNumber, 24)
  assert.equal(digest.dependencies.incompleteBlockers[1]?.title, null)
  assert.equal(digest.dependencies.incompleteBlockers[1]?.prNumber, null)
  assert.equal(digest.sessions[0]?.prHead, 'freshhead987654')
  assert.equal(digest.sessions[0]?.prConflicts, 'clear')
  assert.deepEqual(digest.sessions[0]?.usage, {
    runs: 14, inputTokens: 85_000_000, cacheReadTokens: 84_000_000, peakTurnInputTokens: 22_000_000,
  })
  assert.equal(digest.sessions[0]?.snoozedUntil, '2099-01-01T00:00:00Z')
  assert.equal(digest.sessions[1]?.snoozedUntil, null)

  // Released/closed sessions must not be flagged as live highContextReplay.
  const releasedOnly = renderTicketWorkDigest({
    ...digest,
    sessions: [digest.sessions[1]!],
  }).join('\n')
  assert.doesNotMatch(releasedOnly, /highContextReplay=true/)

  const unknownSpendText = renderTicketWorkDigest({
    ...digest,
    codingUsage: { runs: 3, inputTokens: null, outputTokens: null },
  }).join('\n')
  assert.match(unknownSpendText, /3 runs, token counts unavailable\./)
})

test('loadTicketWorkDigest omits stale PR conflicts when PR is already merged', async () => {
  const fakeDb = {
    taskEval: { findMany: async () => [] },
    taskChecklist: { findUnique: async () => null },
    taskDependency: { findMany: async () => [], count: async () => 0 },
    taskComment: { findMany: async () => [] },
    devTicketWriter: {
      findMany: async () => [
        {
          id: 'w-1', sessionId: null, branch: 't3/ie-60', prNumber: 32, prHead: 'deadbeef1234',
          feedbackState: { snapshot: { state: 'open', head: 'deadbeef1234', conflicts: 'present' } },
          pendingTurn: null, releasedAt: new Date(), withdrawnAt: null, intent: null, configured: null, coordination: [],
        },
      ],
    },
    devThreadLink: { findMany: async () => [{ id: 'w-1', environmentId: 'env-1', state: 'closed', organizeState: null }] },
    agentTicketWork: { findUnique: async () => ({ lastPrState: 'MERGED', lastChecks: null }) },
    devRunUsage: { aggregate: async () => ({ _count: { _all: 0 }, _sum: {} }) },
  } as unknown as Parameters<typeof loadTicketWorkDigest>[0]

  const digest = await loadTicketWorkDigest(fakeDb, {
    taskId: 'task-1', projectId: 'proj-1', workId: 'work-1',
  })
  assert.ok(digest?.prStatus)
  assert.equal(digest.prStatus.state, 'MERGED')
  assert.equal(digest.prStatus.conflicts, undefined)
})

test('renderTicketWorkKickoff avoids telling follow-up wakes with active sessions to reload t3-mcp', () => {
  const baseFacts = {
    ticket: { id: 't-1', title: 'Build quotes', priority: 'high', externalKey: 'IE-25', assignee: 'CTO' },
    board: null,
    column: { id: 'c-1', name: 'In progress', category: 'in_progress' },
    work: {
      status: 'active',
      stateReason: null,
      startedAt: new Date('2026-12-30T00:00:00Z'),
      startedBy: 'Ondrej',
      endedAt: null,
      wakeNumber: 1,
      pullRequestUrl: null,
      pendingReminder: null,
      awaitingAnswerAt: null,
    },
    followKinds: ['comment'] as const,
    documentsWatched: false,
    instructions: { general: 'Ship cleanly.' },
    digest: {
      evals: { total: 0, ticked: 0, open: [] },
      checklist: null,
      dependencies: { incompleteBlockers: [], dependentCount: 0 },
      recentComments: [],
      sessions: [],
    },
  }
  const firstWake = renderTicketWorkKickoff(baseFacts, [{ kind: 'moved', at: new Date('2026-12-30T00:00:00Z') }])
  assert.match(firstWake, /Load the current t3-mcp skill before first T3 use\./)

  const followWake = renderTicketWorkKickoff({
    ...baseFacts,
    work: { ...baseFacts.work, wakeNumber: 4 },
    digest: {
      ...baseFacts.digest,
      sessions: [{
        sessionId: 's-1', state: 'idle', branch: 't3/ie-25', model: 'gpt-6.3-astra',
        prNumber: 26, prHead: 'abc123456', pendingTurn: false, released: false, openQuestions: 0,
      }],
    },
  }, [{ kind: 'reminder', at: new Date('2026-12-30T02:00:00Z') }])
  assert.match(followWake, /Skip reloading t3-mcp if you already loaded it in this thread\./)
  assert.match(followWake, /Skip reloading unchanged skills, KB guides, or project docs/)
})
