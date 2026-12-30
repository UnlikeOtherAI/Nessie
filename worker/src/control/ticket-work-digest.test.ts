import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { TicketChangedStoredConfigSchema } from '@nessie/schemas'

import { decideTicketTrigger } from './ticket-trigger-decision.js'
import { loadTicketWorkDigest, renderTicketWorkDigest } from './ticket-work-digest.js'
import { renderTicketWorkKickoff } from './ticket-work-kickoff.js'
import { renderPlan } from '../run/execute/run-work-log-render.js'
import { emptyWorkState } from '../run/execute/run-work-state.js'

test('renderTicketWorkDigest formats evals, PR state, spend, replay, and redacts cross-project titles', () => {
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
      checkedAt: new Date('2026-12-30T04:28:00Z'),
      checks: { passed: 6, failed: 2, pending: 0 },
    },
    codingUsage: {
      runs: 54,
      inputTokens: 269_347_237,
      mainInputTokens: 269_347_237,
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
          mainInputTokens: 120_000_000,
          cacheReadTokens: 118_500_000,
          peakRunInputTokens: 38_700_000,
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
  assert.match(
    text,
    /PR status: state=OPEN; head=abcdef123; conflicts=present; checked=2026-12-30 04:28Z; checks=6 passed/,
  )
  assert.match(
    text,
    /Coding session spend \(this ticket\): 54 runs, 269\.3M input \(99% cached\) \/ 527k output tokens\./,
  )
  assert.match(text, /sessionId=sess-1, state=working, model=gpt-6\.3-astra, branch=t3\/ie-24/)
  assert.match(text, /PR #25 @abcdef123, conflicts=present, runs=25, in=120\.0M \(99% cached\)/)
  assert.match(text, /peakRunInput=38\.7M, highContextReplay=true, openQuestions=1, snoozedUntil=2026-12-30 01:00Z/)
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
    coverage: { not: 'not_started' },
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
    coverage: { not: 'not_started' },
    usageThreadId: { in: ['ut-1', 'ut-other-env', 'ut-2'] },
    thread: expectedScope,
  })
  assert.deepEqual(digest.codingUsage, {
    runs: 12, inputTokens: 100_000_000, mainInputTokens: 80_000_000,
    cacheReadTokens: 72_000_000, outputTokens: 25_000,
  })
  assert.equal(digest.prStatus?.conflicts, 'clear')
  assert.equal(digest.prStatus?.head, 'abcdef123456')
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

  // Low-volume session with >= 12 runs (200k total, 95% cached) must NOT fire highContextReplay.
  const lowVolume = renderTicketWorkDigest({
    ...digest,
    sessions: [{
      ...digest.sessions[0]!,
      usage: {
        runs: 15, inputTokens: 200_000, mainInputTokens: 200_000,
        cacheReadTokens: 190_000, peakRunInputTokens: 20_000,
      },
    }],
  }).join('\n')
  assert.doesNotMatch(lowVolume, /highContextReplay=true/)

  const unknownSpendText = renderTicketWorkDigest({
    ...digest,
    codingUsage: { runs: 3, inputTokens: null, outputTokens: null },
  }).join('\n')
  assert.match(unknownSpendText, /3 runs, token counts unavailable\./)
})

test('loadTicketWorkDigest handles mismatched head, unverified feedback, partial cache, multi-PR', async () => {
  const checkedAt = new Date('2026-12-30T04:20:00Z')
  const fakeDb = {
    taskEval: { findMany: async () => [] },
    taskChecklist: { findUnique: async () => null },
    taskDependency: { findMany: async () => [], count: async () => 0 },
    taskComment: { findMany: async () => [] },
    devTicketWriter: {
      findMany: async () => [
        {
          id: 'w-merged', sessionId: null, branch: 't3/pr-32', prNumber: 32, prHead: 'merged111111',
          feedbackState: {
            status: 'confirmed',
            snapshot: { state: 'merged', head: 'merged111111', conflicts: 'present' },
          },
          feedbackCheckedAt: checkedAt, pendingTurn: null, releasedAt: null, withdrawnAt: null,
          intent: null, configured: null, coordination: [],
        },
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
        { id: 'w-merged', environmentId: 'env-1', state: 'idle', organizeState: null },
        { id: 'w-open', environmentId: 'env-1', state: 'idle', organizeState: null },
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
  // prStatus matches pullRequestUrl PR #32 (MERGED) and suppresses stale conflicts.
  assert.equal(digest.prStatus?.state, 'MERGED')
  assert.equal(digest.prStatus?.head, 'merged111111')
  assert.equal(digest.prStatus?.conflicts, undefined)
  // Sibling open PR #33 still keeps its own confirmed conflicts=present.
  assert.equal(digest.sessions[0]?.prConflicts, undefined)
  assert.equal(digest.sessions[1]?.prConflicts, 'present')
  // Mismatched head keeps prHead, surfaces feedbackHead, and omits conflicts.
  assert.equal(digest.sessions[2]?.prHead, 'published333')
  assert.equal(digest.sessions[2]?.feedbackHead, 'olderhost444')
  assert.equal(digest.sessions[2]?.prConflicts, undefined)
  // Unverified feedback snapshot is completely ignored.
  assert.equal(digest.sessions[3]?.prConflicts, undefined)
  // Partial cache counts omit cacheReadTokens so percentage is not understated.
  assert.equal(digest.codingUsage?.cacheReadTokens, undefined)

  const rendered = renderTicketWorkDigest(digest).join('\n')
  assert.match(rendered, /PR #33 @open22222, conflicts=present/)
  assert.match(rendered, /PR #34 @published \(host=@olderhost\)/)
  assert.doesNotMatch(rendered, /PR #34.*conflicts=/)
  assert.doesNotMatch(rendered, /% cached/)
})

test('renderTicketWorkKickoff keeps t3-mcp guidance safe across wakes', () => {
  const facts = {
    ticket: { id: 't-1', title: 'Build quotes', priority: 'high', externalKey: 'IE-25', assignee: 'CTO' },
    board: null,
    column: { id: 'c-1', name: 'In progress', category: 'in_progress' },
    work: {
      status: 'active',
      stateReason: null,
      startedAt: new Date('2026-12-30T00:00:00Z'),
      startedBy: 'Ondrej',
      endedAt: null,
      wakeNumber: 4,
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
  const rendered = renderTicketWorkKickoff(facts, [{
    reason: 'reminder',
    at: '2026-12-30T02:00:00.000Z',
    text: 'Check progress.',
  }])
  assert.match(
    rendered,
    /Load the current t3-mcp skill before T3 use unless its text is already in this run's context\./,
  )
  assert.match(rendered, /On follow-up wakes, read only what changed:/)
})
