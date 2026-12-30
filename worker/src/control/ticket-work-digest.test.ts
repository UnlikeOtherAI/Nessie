import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { TicketChangedStoredConfigSchema } from '@nessie/schemas'

import { decideTicketTrigger } from './ticket-trigger-decision.js'
import { loadTicketWorkDigest, renderTicketWorkDigest } from './ticket-work-digest.js'
import { renderPlan } from '../run/execute/run-work-log-render.js'
import { emptyWorkState } from '../run/execute/run-work-state.js'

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

test('loadTicketWorkDigest scopes spend, counts unavailable runs, hides live settlement', async () => {
  let capturedAggWhere: unknown = null
  let capturedCountWhere: unknown = null
  let capturedUsageThreadWhere: unknown = null
  let capturedGroupByWhere: unknown = null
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
          id: 'w-1', sessionId: 'thread:shared', branch: 't3/ie-24', prNumber: 25, prHead: 'abcdef123456',
          feedbackState: { status: 'confirmed', snapshot: { state: 'open', head: 'abcdef123456', conflicts: 'clear' } },
          feedbackCheckedAt: new Date('2026-12-30T04:28:00Z'), shutdown: null,
          pendingTurn: null, releasedAt: null, withdrawnAt: null,
          intent: { choice: { model: 'gpt-6.3-astra' } }, configured: null, coordination: [],
        },
        {
          id: 'w-2', sessionId: 'thread:withdrawn', branch: 't3/old', prNumber: null, prHead: null,
          feedbackState: null, feedbackCheckedAt: null, shutdown: null,
          pendingTurn: null, releasedAt: null, withdrawnAt: new Date('2026-12-29T00:00:00Z'),
          intent: null, configured: null, coordination: [],
        },
      ],
    },
    devThreadLink: {
      findMany: async () => [
        {
          id: 'w-1', environmentId: 'env-1', state: 'idle',
          organizeState: { settled: false, archived: true, snoozed: true, snoozedUntil: '2099-01-01T00:00:00Z' },
        },
        {
          id: 'w-2', environmentId: 'env-2', state: 'idle',
          organizeState: { snoozed: false, snoozedUntil: '2099-01-01T00:00:00Z' },
        },
      ],
    },
    devUsageThread: {
      findMany: async (args: { where: unknown }) => {
        capturedUsageThreadWhere = args.where
        return [
          { id: 'ut-1', environmentId: 'env-1', threadId: 'thread:shared' },
          { id: 'ut-other-env', environmentId: 'env-other', threadId: 'thread:shared' },
          { id: 'ut-2', environmentId: 'env-2', threadId: 'thread:withdrawn' },
        ]
      },
    },
    agentTicketWork: {
      findUnique: async () => ({
        pullRequestUrl: 'https://github.com/ImagePrintCz/ERP/pull/25',
        lastPrState: 'OPEN',
        lastChecks: { passed: 6, failed: 2, pending: 0 },
      }),
    },
    devRunUsage: {
      aggregate: async (args: { where: unknown }) => {
        capturedAggWhere = args.where
        return {
          _count: { _all: 10, inputTokens: 10, cacheReadTokens: 10 },
          _sum: {
            inputTokens: 25_000_000n, cacheReadTokens: 22_500_000n, otherInputTokens: 5_000_000n,
            outputTokens: 20_000n, otherOutputTokens: 5_000n,
          },
        }
      },
      count: async (args: { where: unknown }) => {
        capturedCountWhere = args.where
        return 3
      },
      groupBy: async (args: { where: unknown }) => {
        capturedGroupByWhere = args.where
        return [
          {
            usageThreadId: 'ut-1', coverage: 'complete',
            _count: { _all: 10, inputTokens: 10, cacheReadTokens: 10 },
            _sum: { inputTokens: 25_000_000n, cacheReadTokens: 22_500_000n, otherInputTokens: 5_000_000n },
            _max: { inputTokens: 12_000_000n },
          },
          {
            usageThreadId: 'ut-1', coverage: 'unavailable',
            _count: { _all: 3, inputTokens: 0, cacheReadTokens: 0 },
            _sum: { inputTokens: null, cacheReadTokens: null, otherInputTokens: null },
            _max: { inputTokens: null },
          },
          {
            usageThreadId: 'ut-other-env', coverage: 'complete',
            _count: { _all: 99, inputTokens: 99, cacheReadTokens: 99 },
            _sum: { inputTokens: 999_000_000n, cacheReadTokens: 998_000_000n, otherInputTokens: 0n },
            _max: { inputTokens: 50_000_000n },
          },
          {
            usageThreadId: 'ut-2', coverage: 'complete',
            _count: { _all: 20, inputTokens: 20, cacheReadTokens: 20 },
            _sum: { inputTokens: 100_000_000n, cacheReadTokens: 99_000_000n, otherInputTokens: 0n },
            _max: { inputTokens: 30_000_000n },
          },
        ]
      },
    },
  } as unknown as Parameters<typeof loadTicketWorkDigest>[0]

  const digest = await loadTicketWorkDigest(fakeDb, {
    taskId: 'task-1', organizationId: 'org-1', teamId: 'team-1', projectId: 'proj-1', workId: 'work-1',
  })
  assert.ok(digest)
  const expectedScope = { organizationId: 'org-1', teamId: 'team-1', projectId: 'proj-1' }
  assert.deepEqual(capturedAggWhere, {
    taskId: 'task-1', coverage: { notIn: ['not_started', 'unavailable'] }, thread: expectedScope,
  })
  assert.deepEqual(capturedCountWhere, {
    taskId: 'task-1', coverage: 'unavailable', thread: expectedScope,
  })
  assert.deepEqual(capturedUsageThreadWhere, {
    taskId: 'task-1', ...expectedScope,
    threadId: { in: ['thread:shared', 'thread:withdrawn'] },
    environmentId: { in: ['env-1', 'env-2'] },
  })
  assert.deepEqual(capturedGroupByWhere, {
    taskId: 'task-1', coverage: { not: 'not_started' },
    usageThreadId: { in: ['ut-1', 'ut-other-env', 'ut-2'] }, thread: expectedScope,
  })
  // 10 measured + 3 unavailable = 13 total runs; main cache ratio stays 22.5M / 25M = 90%.
  assert.deepEqual(digest.codingUsage, {
    runs: 13, unmeasuredRuns: 3, inputTokens: 30_000_000, mainInputTokens: 25_000_000,
    cacheReadTokens: 22_500_000, outputTokens: 25_000,
  })
  assert.deepEqual(digest.sessions[0]?.usage, {
    runs: 13, unmeasuredRuns: 3, inputTokens: 30_000_000, mainInputTokens: 25_000_000,
    cacheReadTokens: 22_500_000, peakRunInputTokens: 12_000_000,
  })
  // Live session never leaks organizeState settled/archived flags.
  assert.equal(digest.sessions[0]?.settled, undefined)
  assert.equal(digest.sessions[0]?.archived, undefined)
  assert.equal(digest.sessions[1]?.withdrawn, true)

  // Full 13 runs (10 measured + 3 unmeasured) crosses the 12-run threshold with 25M main @ 90%.
  const rendered = renderTicketWorkDigest(digest).join('\n')
  assert.match(rendered, /13 runs \(3 unmeasured\), 30\.0M input \(90% main cached\)/)
  assert.match(rendered, /runs=13 \(3 unmeasured\), in=30\.0M \(90% main cached\)/)
  assert.match(rendered, /peakRunInput=12\.0M, highContextReplay=true/)

  // Withdrawn session with idle link must NOT be flagged as live highContextReplay.
  const withdrawnOnly = renderTicketWorkDigest({ ...digest, sessions: [digest.sessions[1]!] }).join('\n')
  assert.match(withdrawnOnly, /withdrawn=true/)
  assert.doesNotMatch(withdrawnOnly, /highContextReplay=true/)
})

test('loadTicketWorkDigest handles live merged PR, shutdown receipt, mismatch, unverified, multi-PR', async () => {
  const checkedAt = new Date('2026-12-30T04:20:00Z')
  const fakeDb = {
    taskEval: { findMany: async () => [] },
    taskChecklist: { findUnique: async () => null },
    taskDependency: { findMany: async () => [], count: async () => 0 },
    taskComment: { findMany: async () => [] },
    devTicketWriter: {
      findMany: async () => [
        // Matching PR #32 intentionally placed AFTER PR #33 and kept LIVE to prove prOpen suppresses conflicts.
        {
          id: 'w-open', sessionId: null, branch: 't3/pr-33', prNumber: 33, prHead: 'open22222222',
          feedbackState: {
            status: 'confirmed',
            snapshot: { state: 'open', head: 'open22222222', conflicts: 'present' },
          },
          feedbackCheckedAt: checkedAt, shutdown: null, pendingTurn: null, releasedAt: null, withdrawnAt: null,
          intent: null, configured: null, coordination: [],
        },
        {
          id: 'w-merged', sessionId: null, branch: 't3/pr-32', prNumber: 32, prHead: 'merged111111',
          feedbackState: {
            status: 'confirmed',
            snapshot: { state: 'merged', head: 'merged111111', conflicts: 'present' },
          },
          feedbackCheckedAt: checkedAt, shutdown: null, pendingTurn: null, releasedAt: null, withdrawnAt: null,
          intent: null, configured: null, coordination: [],
        },
        {
          id: 'w-mismatch', sessionId: null, branch: 't3/pr-34', prNumber: 34, prHead: 'published333',
          feedbackState: {
            status: 'confirmed',
            snapshot: { state: 'open', head: 'olderhost444', conflicts: 'present' },
          },
          feedbackCheckedAt: checkedAt, shutdown: null, pendingTurn: null, releasedAt: null, withdrawnAt: null,
          intent: null, configured: null, coordination: [],
        },
        {
          id: 'w-unverified', sessionId: null, branch: 't3/pr-35', prNumber: 35, prHead: 'head55555555',
          feedbackState: {
            status: 'unverified',
            snapshot: { state: 'open', head: 'head55555555', conflicts: 'present' },
          },
          feedbackCheckedAt: checkedAt, shutdown: null, pendingTurn: null, releasedAt: null, withdrawnAt: null,
          intent: null, configured: null, coordination: [],
        },
        // Stale organizeState (archived:false) before release overridden by shutdown receipt ({ archived:true }).
        {
          id: 'w-archived-receipt', sessionId: null, branch: 't3/pr-31', prNumber: 31, prHead: 'old111111111',
          feedbackState: null, feedbackCheckedAt: null, shutdown: { archived: true, threadId: 't-1' },
          pendingTurn: null, releasedAt: new Date('2026-12-30T04:10:00Z'), withdrawnAt: null,
          intent: null, configured: null, coordination: [],
        },
        // Missing shutdown receipt ({ archived:true, missing:true }) does NOT claim archived=true.
        {
          id: 'w-missing-receipt', sessionId: null, branch: 't3/pr-30', prNumber: 30, prHead: 'old000000000',
          feedbackState: null, feedbackCheckedAt: null, shutdown: { archived: true, missing: true },
          pendingTurn: null, releasedAt: new Date('2026-12-30T04:10:00Z'), withdrawnAt: null,
          intent: null, configured: null, coordination: [],
        },
        // Reopened after release: newer lastCheckedAt with organizeState.archived=false wins over shutdown receipt.
        {
          id: 'w-reopened-after-release', sessionId: null, branch: 't3/pr-29', prNumber: 29, prHead: 'old999999999',
          feedbackState: null, feedbackCheckedAt: null, shutdown: { archived: true, threadId: 't-2' },
          pendingTurn: null, releasedAt: new Date('2026-12-30T04:10:00Z'), withdrawnAt: null,
          intent: null, configured: null, coordination: [],
        },
      ],
    },
    devThreadLink: {
      findMany: async () => [
        { id: 'w-open', environmentId: 'env-1', state: 'idle', organizeState: null },
        { id: 'w-merged', environmentId: 'env-1', state: 'idle', organizeState: null },
        { id: 'w-mismatch', environmentId: 'env-1', state: 'idle', organizeState: null },
        { id: 'w-unverified', environmentId: 'env-1', state: 'idle', organizeState: null },
        {
          id: 'w-archived-receipt', environmentId: 'env-1', state: 'closed',
          lastCheckedAt: new Date('2026-12-30T04:05:00Z'),
          organizeState: { settled: false, archived: false },
        },
        {
          id: 'w-missing-receipt', environmentId: 'env-1', state: 'closed',
          lastCheckedAt: new Date('2026-12-30T04:05:00Z'),
          organizeState: { settled: false, archived: false },
        },
        {
          id: 'w-reopened-after-release', environmentId: 'env-1', state: 'closed',
          lastCheckedAt: new Date('2026-12-30T04:15:00Z'),
          organizeState: { settled: false, archived: false },
        },
      ],
    },
    agentTicketWork: {
      findUnique: async () => ({
        pullRequestUrl: 'https://github.com/ImagePrintCz/ERP/pull/32',
        lastPrState: 'MERGED',
        lastChecks: null,
      }),
    },
    devRunUsage: {
      aggregate: async () => ({
        _count: { _all: 5, inputTokens: 5, cacheReadTokens: 3 },
        _sum: { inputTokens: 50_000_000n, cacheReadTokens: 30_000_000n, otherInputTokens: 0n, outputTokens: 10_000n },
      }),
      count: async () => 0,
    },
  } as unknown as Parameters<typeof loadTicketWorkDigest>[0]

  const digest = await loadTicketWorkDigest(fakeDb, { taskId: 'task-1', projectId: 'proj-1', workId: 'work-1' })
  assert.ok(digest)
  assert.equal(digest.prStatus?.state, 'MERGED')
  assert.equal(digest.prStatus?.head, 'merged111111')
  assert.equal(digest.prStatus?.conflicts, undefined)
  assert.equal(digest.sessions[0]?.prConflicts, 'present')
  assert.equal(digest.sessions[1]?.prConflicts, undefined)
  assert.equal(digest.sessions[2]?.prHead, 'published333')
  assert.equal(digest.sessions[2]?.feedbackHead, 'olderhost444')
  assert.equal(digest.sessions[2]?.prConflicts, undefined)
  assert.equal(digest.sessions[3]?.prConflicts, undefined)
  assert.equal(digest.sessions[4]?.settled, false)
  assert.equal(digest.sessions[4]?.archived, true)
  assert.equal(digest.sessions[5]?.archived, false)
  assert.equal(digest.sessions[6]?.archived, false)
  assert.equal(digest.codingUsage?.cacheReadTokens, undefined)

  const rendered = renderTicketWorkDigest(digest).join('\n')
  assert.match(rendered, /PR #33 @open22222, conflicts=present/)
  assert.match(rendered, /PR #31 @old111111, released=true, settled=false, archived=true/)
  assert.match(rendered, /PR #30 @old000000, released=true, settled=false(?!, archived=true)/)
  assert.match(rendered, /PR #29 @old999999, released=true, settled=false(?!, archived=true)/)
  assert.match(rendered, /PR #34 @published \(host=@olderhost\)/)
  assert.doesNotMatch(rendered, /% cached/)
})

test('loadTicketWorkDigest handles withdrawn-only/released-only open PR and all-unavailable runs', async () => {
  const makeDb = (flags: { releasedAt: Date | null; withdrawnAt: Date | null }) => ({
    taskEval: { findMany: async () => [] },
    taskChecklist: { findUnique: async () => null },
    taskDependency: { findMany: async () => [], count: async () => 0 },
    taskComment: { findMany: async () => [] },
    devTicketWriter: {
      findMany: async () => [
        {
          id: 'w-ret', sessionId: null, branch: 't3/pr-40', prNumber: 40, prHead: 'abc123456789',
          feedbackState: {
            status: 'confirmed',
            snapshot: { state: 'open', head: 'abc123456789', conflicts: 'clear' },
          },
          feedbackCheckedAt: new Date('2026-12-30T05:00:00Z'), shutdown: null,
          pendingTurn: null, releasedAt: flags.releasedAt, withdrawnAt: flags.withdrawnAt,
          intent: null, configured: null, coordination: [],
        },
      ],
    },
    devThreadLink: {
      findMany: async () => [{ id: 'w-ret', environmentId: 'env-1', state: 'idle', organizeState: null }],
    },
    agentTicketWork: {
      findUnique: async () => ({
        pullRequestUrl: 'https://github.com/ImagePrintCz/ERP/pull/40',
        lastPrState: 'OPEN',
        lastChecks: null,
      }),
    },
    devRunUsage: {
      aggregate: async () => ({ _count: { _all: 0, inputTokens: 0, cacheReadTokens: 0 }, _sum: {} }),
      count: async () => 4,
    },
  }) as unknown as Parameters<typeof loadTicketWorkDigest>[0]

  for (const flags of [
    { releasedAt: new Date(), withdrawnAt: null },
    { releasedAt: null, withdrawnAt: new Date() },
  ]) {
    const digest = await loadTicketWorkDigest(makeDb(flags), {
      taskId: 'task-1', projectId: 'proj-1', workId: 'work-1',
    })
    assert.ok(digest?.prStatus)
    assert.equal(digest.prStatus.state, 'OPEN')
    assert.equal(digest.prStatus.head, undefined)
    assert.equal(digest.prStatus.conflicts, undefined)
    assert.equal(digest.prStatus.checkedAt, undefined)
    assert.deepEqual(digest.codingUsage, {
      runs: 4, unmeasuredRuns: 4, inputTokens: null, outputTokens: null,
    })
    const rendered = renderTicketWorkDigest(digest).join('\n')
    assert.match(rendered, /Coding session spend \(this ticket\): 4 runs, token counts unavailable\./)
  }
})

test('loadTicketWorkDigest surfaces recorded merge and import settlement receipts on released sessions', async () => {
  const sha = '03fbba4c6d569aa4f33f82d7d8a4bb3c3700f7f7'
  const tok = '3d83e94d5a068ffe3243b2fe0ca77d347f73c723'
  const releasedAt = new Date('2026-12-27T05:52:33Z')
  const fakeDb = {
    taskEval: { findMany: async () => [] },
    taskChecklist: { findUnique: async () => null },
    taskDependency: { findMany: async () => [], count: async () => 0 },
    taskComment: { findMany: async () => [] },
    devTicketWriter: {
      findMany: async () => [
        {
          id: 'w-ok', sessionId: 's-ok', branch: 'feat/a', prNumber: 12, prHead: sha,
          feedbackState: { mergeWake: sha, settledMerge: sha }, feedbackCheckedAt: null,
          shutdown: { archived: true }, pendingTurn: null, releasedAt, withdrawnAt: releasedAt,
          intent: { importToken: tok, importAttempt: { token: tok }, importSettlement: { sha, token: tok } },
          configured: null, coordination: [],
        },
        {
          id: 'w-pend', sessionId: 's-pend', branch: 'feat/b', prNumber: 13, prHead: sha,
          feedbackState: { mergeWake: sha, settledMerge: sha }, feedbackCheckedAt: null,
          shutdown: { archived: true }, pendingTurn: null, releasedAt, withdrawnAt: releasedAt,
          intent: { importToken: tok, importCleanup: { token: tok, sha }, importSettlement: { sha, token: tok } },
          configured: null, coordination: [],
        },
        {
          id: 'w-succ', sessionId: 's-succ', branch: 'feat/c', prNumber: 14, prHead: sha,
          feedbackState: { mergeWake: sha }, feedbackCheckedAt: null,
          shutdown: { archived: true }, pendingTurn: null, releasedAt, withdrawnAt: releasedAt,
          intent: { importToken: tok, importSuccessor: 'w-next' }, configured: null, coordination: [],
        },
        {
          id: 'w-live', sessionId: 's-live', branch: 'feat/d', prNumber: 15, prHead: sha,
          feedbackState: { mergeWake: sha, settledMerge: sha }, feedbackCheckedAt: null,
          shutdown: null, pendingTurn: null, releasedAt: null, withdrawnAt: null,
          intent: { importToken: tok, importSettlement: { sha, token: tok } }, configured: null, coordination: [],
        },
      ],
    },
    devThreadLink: {
      findMany: async () => [
        { id: 'w-ok', environmentId: 'e1', state: 'closed', organizeState: { settled: true, archived: true } },
        { id: 'w-pend', environmentId: 'e1', state: 'closed', organizeState: { settled: true, archived: true } },
        { id: 'w-succ', environmentId: 'e1', state: 'closed', organizeState: { settled: true, archived: true } },
        { id: 'w-live', environmentId: 'e1', state: 'idle', organizeState: null },
      ],
    },
    agentTicketWork: { findUnique: async () => ({ pullRequestUrl: null, lastPrState: 'MERGED', lastChecks: null }) },
    devRunUsage: { aggregate: async () => ({ _count: { _all: 0 }, _sum: {} }), count: async () => 0 },
  } as unknown as Parameters<typeof loadTicketWorkDigest>[0]

  const digest = await loadTicketWorkDigest(fakeDb, { taskId: 'task-1', projectId: 'proj-1', workId: 'work-1' })
  assert.ok(digest)
  const rendered = renderTicketWorkDigest(digest).join('\n')
  assert.match(rendered, /sessionId=w-ok,.*mergeSettled=03fbba4c6, importSettled=03fbba4c6/)
  assert.match(rendered, /sessionId=w-pend,.*mergeSettled=03fbba4c6, importSettlement=pending/)
  assert.doesNotMatch(rendered, /sessionId=w-succ,.*importSettle/)
  assert.doesNotMatch(rendered, /sessionId=w-live,.*(mergeSettled|importSettle)/)
})
