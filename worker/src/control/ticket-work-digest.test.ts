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

test('loadTicketWorkDigest scopes spend, per-session usage, main cache ratio and withdrawn state', async () => {
  let capturedAggWhere: unknown = null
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
          feedbackCheckedAt: new Date('2026-12-30T04:28:00Z'),
          pendingTurn: null, releasedAt: null, withdrawnAt: null,
          intent: { choice: { model: 'gpt-6.3-astra' } }, configured: null, coordination: [],
        },
        {
          id: 'w-2', sessionId: 'thread:withdrawn', branch: 't3/old', prNumber: null, prHead: null,
          feedbackState: null, feedbackCheckedAt: null,
          pendingTurn: null, releasedAt: null, withdrawnAt: new Date('2026-12-29T00:00:00Z'),
          intent: null, configured: null, coordination: [],
        },
      ],
    },
    devThreadLink: {
      findMany: async () => [
        {
          id: 'w-1', environmentId: 'env-1', state: 'idle',
          organizeState: { snoozed: true, snoozedUntil: '2099-01-01T00:00:00Z' },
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
          _count: { _all: 12, inputTokens: 12, cacheReadTokens: 12 },
          _sum: {
            inputTokens: 80_000_000n, cacheReadTokens: 72_000_000n, otherInputTokens: 20_000_000n,
            outputTokens: 20_000n, otherOutputTokens: 5_000n,
          },
        }
      },
      groupBy: async (args: { where: unknown }) => {
        capturedGroupByWhere = args.where
        return [
          {
            usageThreadId: 'ut-1',
            _count: { _all: 14, inputTokens: 14, cacheReadTokens: 14 },
            _sum: { inputTokens: 80_000_000n, cacheReadTokens: 72_000_000n, otherInputTokens: 20_000_000n },
            _max: { inputTokens: 22_000_000n },
          },
          {
            usageThreadId: 'ut-other-env',
            _count: { _all: 99, inputTokens: 99, cacheReadTokens: 99 },
            _sum: { inputTokens: 999_000_000n, cacheReadTokens: 998_000_000n, otherInputTokens: 0n },
            _max: { inputTokens: 50_000_000n },
          },
          {
            usageThreadId: 'ut-2',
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
    taskId: 'task-1',
    coverage: { notIn: ['not_started', 'unavailable'] },
    thread: expectedScope,
  })
  assert.deepEqual(capturedUsageThreadWhere, {
    taskId: 'task-1',
    ...expectedScope,
    threadId: { in: ['thread:shared', 'thread:withdrawn'] },
    environmentId: { in: ['env-1', 'env-2'] },
  })
  assert.deepEqual(capturedGroupByWhere, {
    taskId: 'task-1',
    coverage: { notIn: ['not_started', 'unavailable'] },
    usageThreadId: { in: ['ut-1', 'ut-other-env', 'ut-2'] },
    thread: expectedScope,
  })
  assert.deepEqual(digest.codingUsage, {
    runs: 12, inputTokens: 100_000_000, mainInputTokens: 80_000_000,
    cacheReadTokens: 72_000_000, outputTokens: 25_000,
  })
  assert.equal(digest.prStatus?.conflicts, 'clear')
  assert.equal(digest.prStatus?.head, 'abcdef123456')
  assert.ok(digest.prStatus?.checkedAt)
  assert.deepEqual(digest.sessions[0]?.usage, {
    runs: 14, inputTokens: 100_000_000, mainInputTokens: 80_000_000,
    cacheReadTokens: 72_000_000, peakRunInputTokens: 22_000_000,
  })
  assert.equal(digest.sessions[0]?.snoozedUntil, '2099-01-01T00:00:00Z')
  assert.equal(digest.sessions[1]?.withdrawn, true)
  assert.equal(digest.sessions[1]?.snoozedUntil, null)

  // Non-zero subagent input uses mainInputTokens (72M / 80M = 90%) so highContextReplay still fires.
  const rendered = renderTicketWorkDigest(digest).join('\n')
  assert.match(rendered, /100\.0M input \(90% main cached\)/)
  assert.match(rendered, /in=100\.0M \(90% main cached\), peakRunInput=22\.0M, highContextReplay=true/)

  // Withdrawn session with idle link must NOT be flagged as live highContextReplay.
  const withdrawnOnly = renderTicketWorkDigest({
    ...digest,
    sessions: [digest.sessions[1]!],
  }).join('\n')
  assert.match(withdrawnOnly, /withdrawn=true/)
  assert.doesNotMatch(withdrawnOnly, /highContextReplay=true/)
})

test('loadTicketWorkDigest handles mismatched head, unverified, partial cache, multi-PR, and retired PR', async () => {
  const checkedAt = new Date('2026-12-30T04:20:00Z')
  const fakeDb = {
    taskEval: { findMany: async () => [] },
    taskChecklist: { findUnique: async () => null },
    taskDependency: { findMany: async () => [], count: async () => 0 },
    taskComment: { findMany: async () => [] },
    devTicketWriter: {
      findMany: async () => [
        // Matching PR #32 intentionally placed AFTER PR #33 to prove pullRequestUrl matching.
        {
          id: 'w-open', sessionId: null, branch: 't3/pr-33', prNumber: 33, prHead: 'open22222222',
          feedbackState: {
            status: 'confirmed',
            snapshot: { state: 'open', head: 'open22222222', conflicts: 'present' },
          },
          feedbackCheckedAt: checkedAt, pendingTurn: null, releasedAt: null, withdrawnAt: null,
          intent: null, configured: null, coordination: [],
        },
        {
          id: 'w-merged', sessionId: null, branch: 't3/pr-32', prNumber: 32, prHead: 'merged111111',
          feedbackState: {
            status: 'confirmed',
            snapshot: { state: 'merged', head: 'merged111111', conflicts: 'present' },
          },
          feedbackCheckedAt: checkedAt, pendingTurn: null, releasedAt: new Date(), withdrawnAt: new Date(),
          intent: null, configured: null, coordination: [],
        },
        {
          id: 'w-mismatch', sessionId: null, branch: 't3/pr-34', prNumber: 34, prHead: 'published333',
          feedbackState: {
            status: 'confirmed',
            snapshot: { state: 'open', head: 'olderhost444', conflicts: 'present' },
          },
          feedbackCheckedAt: checkedAt, pendingTurn: null, releasedAt: null, withdrawnAt: null,
          intent: null, configured: null, coordination: [],
        },
        {
          id: 'w-unverified', sessionId: null, branch: 't3/pr-35', prNumber: 35, prHead: 'head55555555',
          feedbackState: {
            status: 'unverified',
            snapshot: { state: 'open', head: 'head55555555', conflicts: 'present' },
          },
          feedbackCheckedAt: checkedAt, pendingTurn: null, releasedAt: null, withdrawnAt: null,
          intent: null, configured: null, coordination: [],
        },
      ],
    },
    devThreadLink: {
      findMany: async () => [
        { id: 'w-open', environmentId: 'env-1', state: 'idle', organizeState: null },
        {
          id: 'w-merged', environmentId: 'env-1', state: 'closed',
          organizeState: { settled: false, archived: true },
        },
        { id: 'w-mismatch', environmentId: 'env-1', state: 'idle', organizeState: null },
        { id: 'w-unverified', environmentId: 'env-1', state: 'idle', organizeState: null },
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
    },
  } as unknown as Parameters<typeof loadTicketWorkDigest>[0]

  const digest = await loadTicketWorkDigest(fakeDb, {
    taskId: 'task-1', projectId: 'proj-1', workId: 'work-1',
  })
  assert.ok(digest)
  assert.equal(digest.prStatus?.state, 'MERGED')
  assert.equal(digest.prStatus?.head, 'merged111111')
  assert.equal(digest.prStatus?.conflicts, undefined)
  assert.equal(digest.prStatus?.checkedAt, undefined)
  assert.equal(digest.sessions[0]?.prConflicts, 'present')
  assert.equal(digest.sessions[1]?.prConflicts, undefined)
  assert.equal(digest.sessions[1]?.settled, false)
  assert.equal(digest.sessions[1]?.archived, true)
  assert.equal(digest.sessions[2]?.prHead, 'published333')
  assert.equal(digest.sessions[2]?.feedbackHead, 'olderhost444')
  assert.equal(digest.sessions[2]?.prConflicts, undefined)
  assert.equal(digest.sessions[3]?.prConflicts, undefined)
  assert.equal(digest.codingUsage?.cacheReadTokens, undefined)

  const rendered = renderTicketWorkDigest(digest).join('\n')
  assert.match(rendered, /PR #33 @open22222, conflicts=present/)
  assert.match(rendered, /PR #32 @merged111, released=true, settled=false, archived=true/)
  assert.match(rendered, /PR #34 @published \(host=@olderhost\)/)
  assert.doesNotMatch(rendered, /PR #34.*conflicts=/)
  assert.doesNotMatch(rendered, /% cached/)
})

test('loadTicketWorkDigest omits conflicts and checkedAt when primary open PR writer is retired', async () => {
  const fakeDb = {
    taskEval: { findMany: async () => [] },
    taskChecklist: { findUnique: async () => null },
    taskDependency: { findMany: async () => [], count: async () => 0 },
    taskComment: { findMany: async () => [] },
    devTicketWriter: {
      findMany: async () => [
        {
          id: 'w-retired', sessionId: null, branch: 't3/pr-40', prNumber: 40, prHead: 'abc123456789',
          feedbackState: {
            status: 'confirmed',
            snapshot: { state: 'open', head: 'abc123456789', conflicts: 'clear' },
          },
          feedbackCheckedAt: new Date('2026-12-30T05:00:00Z'),
          pendingTurn: null, releasedAt: new Date(), withdrawnAt: new Date(),
          intent: null, configured: null, coordination: [],
        },
      ],
    },
    devThreadLink: {
      findMany: async () => [{
        id: 'w-retired', environmentId: 'env-1', state: 'closed',
        organizeState: { settled: true, archived: true },
      }],
    },
    agentTicketWork: {
      findUnique: async () => ({
        pullRequestUrl: 'https://github.com/ImagePrintCz/ERP/pull/40',
        lastPrState: 'OPEN',
        lastChecks: null,
      }),
    },
    devRunUsage: { aggregate: async () => ({ _count: { _all: 0, inputTokens: 0, cacheReadTokens: 0 }, _sum: {} }) },
  } as unknown as Parameters<typeof loadTicketWorkDigest>[0]

  const digest = await loadTicketWorkDigest(fakeDb, { taskId: 'task-1', projectId: 'proj-1', workId: 'work-1' })
  assert.ok(digest?.prStatus)
  assert.equal(digest.prStatus.state, 'OPEN')
  assert.equal(digest.prStatus.head, 'abc123456789')
  assert.equal(digest.prStatus.conflicts, undefined)
  assert.equal(digest.prStatus.checkedAt, undefined)
  assert.equal(digest.sessions[0]?.settled, true)
  assert.equal(digest.sessions[0]?.archived, true)
})
