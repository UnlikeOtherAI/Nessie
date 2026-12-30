import assert from 'node:assert/strict'
import test from 'node:test'

import { renderTicketWorkDigest, type TicketWorkDigest } from './ticket-work-digest.js'
import { renderTicketWorkKickoff } from './ticket-work-kickoff.js'

const emptyDigest: TicketWorkDigest = {
  evals: { total: 0, ticked: 0, open: [] },
  checklist: null,
  dependencies: { incompleteBlockers: [], dependentCount: 0 },
  recentComments: [],
  sessions: [],
}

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

test('renderTicketWorkDigest renders host mismatch, 12-run 20M replay, low-volume, and unknown spend', () => {
  const hostMismatch = renderTicketWorkDigest({
    ...emptyDigest,
    prStatus: {
      state: 'OPEN',
      head: 'published111111',
      feedbackHead: 'hosthead222222',
      checks: null,
    },
    codingUsage: { runs: 3, inputTokens: null, outputTokens: null },
    sessions: [
      {
        sessionId: 'sess-12-runs',
        state: 'idle',
        branch: 't3/mid',
        model: 'gpt-6.3-astra',
        prNumber: 35,
        prHead: 'published111111',
        pendingTurn: false,
        released: false,
        openQuestions: 0,
        usage: {
          runs: 12,
          inputTokens: 25_000_000,
          mainInputTokens: 25_000_000,
          cacheReadTokens: 22_000_000,
          peakRunInputTokens: 5_000_000,
        },
      },
      {
        sessionId: 'sess-low-vol',
        state: 'idle',
        branch: 't3/small',
        model: 'gpt-6.3-astra',
        prNumber: null,
        prHead: null,
        pendingTurn: false,
        released: false,
        openQuestions: 0,
        usage: {
          runs: 15,
          inputTokens: 200_000,
          mainInputTokens: 200_000,
          cacheReadTokens: 190_000,
          peakRunInputTokens: 20_000,
        },
      },
    ],
  }).join('\n')

  assert.match(hostMismatch, /PR status: state=OPEN; head=published \(host=hosthead2\)\./)
  assert.match(hostMismatch, /3 runs, token counts unavailable\./)
  assert.match(hostMismatch, /sessionId=sess-12-runs.*highContextReplay=true/)
  assert.doesNotMatch(hostMismatch, /sessionId=sess-low-vol.*highContextReplay=true/)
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
    digest: emptyDigest,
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
  assert.match(rendered, /Formal prerequisites \(dependency_unblocked\) and human replies/)
  assert.match(rendered, /let the 12-hour check run instead of calling check_back_in\(60\)/)
})

test('renderTicketWorkDigest surfaces archive-only settlement hint and settled-read skip accurately', () => {
  const archivedUnsettled = renderTicketWorkDigest({
    ...emptyDigest,
    dependencies: {
      incompleteBlockers: [{
        id: 't-24', status: 'review', sameProject: true, number: 24,
        title: 'Pricing engine', prNumber: 25, prState: 'OPEN',
      }],
      dependentCount: 1,
    },
    sessions: [
      {
        sessionId: 'sess-settled', state: 'closed', branch: 't3/ie-17', model: 'gpt-6.3-astra',
        prNumber: 24, prHead: 'd7f2493da', pendingTurn: false, released: true,
        settled: true, archived: true, mergeSettledSha: 'f28b8448d', openQuestions: 0,
      },
      {
        sessionId: 'sess-archived-old', state: 'closed', branch: 't3/ie-17', model: 'gpt-6.3-astra',
        prNumber: 24, prHead: 'd7f2493da', pendingTurn: false, released: true,
        settled: false, archived: true, openQuestions: 0,
      },
    ],
  }).join('\n')

  assert.match(archivedUnsettled, /dependency_unblocked wakes you automatically when all prerequisites finish/)
  assert.match(archivedUnsettled, /archive-only settlement via dev_thread_organize \(action="settle", retire=true\)/)
  assert.match(archivedUnsettled, /Skip redundant dev_thread_read calls/)

  const allConfirmed = renderTicketWorkDigest({
    ...emptyDigest,
    prStatus: { state: 'MERGED', head: '30577f7', checks: null },
    sessions: [{
      sessionId: 'sess-done', state: 'closed', branch: 't3/ie-18', model: 'claude-opus-5-6',
      prNumber: 19, prHead: '30577f7', pendingTurn: false, released: true,
      settled: true, archived: true, mergeSettledSha: 'd27c713ce',
      importSettlement: 'confirmed', importSettledSha: 'd27c713ce', openQuestions: 0,
    }],
  }).join('\n')

  assert.match(allConfirmed, /Skip redundant dev_thread_read calls/)
  assert.doesNotMatch(allConfirmed, /archive-only settlement via dev_thread_organize/)

  const mergedWithoutReceipt = renderTicketWorkDigest({
    ...emptyDigest,
    prStatus: { state: 'MERGED', head: '30577f7', checks: null },
    sessions: [{
      sessionId: 'sess-no-merge-receipt', state: 'closed', branch: 't3/ie-18', model: 'claude-opus-5-6',
      prNumber: 19, prHead: '30577f7', pendingTurn: false, released: true,
      settled: true, archived: true, openQuestions: 0,
    }],
  }).join('\n')

  assert.doesNotMatch(mergedWithoutReceipt, /Skip redundant dev_thread_read calls/)

  const pendingImport = renderTicketWorkDigest({
    ...emptyDigest,
    prStatus: { state: 'MERGED', head: '30577f7', checks: null },
    sessions: [{
      sessionId: 'sess-pending-imp', state: 'closed', branch: 't3/ie-18', model: 'claude-opus-5-6',
      prNumber: 19, prHead: '30577f7', pendingTurn: false, released: true,
      settled: true, archived: true, mergeSettledSha: 'd27c713ce',
      importSettlement: 'pending', openQuestions: 0,
    }],
  }).join('\n')

  assert.doesNotMatch(pendingImport, /Skip redundant dev_thread_read calls/)
})

test('renderTicketWorkKickoff tells waiting open-question tickets not to poll with check_back_in', () => {
  const rendered = renderTicketWorkKickoff({
    ticket: { id: 't-17', title: 'Stock closing', priority: 'high', externalKey: 'IE-17', assignee: 'CTO' },
    board: null,
    column: { id: 'c-rev', name: 'Review', category: 'review' },
    work: {
      status: 'active', stateReason: null, startedAt: new Date('2026-12-30T00:00:00Z'),
      startedBy: 'Ondrej', endedAt: null, wakeNumber: 5, pullRequestUrl: null,
      pendingReminder: null, awaitingAnswerAt: new Date('2026-12-30T06:50:00Z'),
    },
    followKinds: ['comment'] as const,
    documentsWatched: false,
    instructions: { general: 'Ship cleanly.' },
    digest: emptyDigest,
  }, [{
    reason: 'reminder', at: '2026-12-30T09:50:00.000Z', text: 'Check progress.',
  }])

  assert.match(rendered, /Open question: your comment at 2026-12-30 06:50 UTC/)
  assert.match(rendered, /do not call check_back_in just to poll for the reply/)
})
