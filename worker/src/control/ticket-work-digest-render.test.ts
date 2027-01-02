import assert from 'node:assert/strict'
import test from 'node:test'

import { ticketCompletionRule, withMergeHandoff } from '../run/dev-ticket-writer.js'
import { loadTicketWorkDigest, renderTicketWorkDigest, type TicketWorkDigest } from './ticket-work-digest.js'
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
  assert.match(text, /pullRequest:true.*baseHead/)
})

test('renderTicketWorkDigest formats structural questionBreakdown and waitingKind without exposing text', () => {
  const text = renderTicketWorkDigest({
    ...emptyDigest,
    sessions: [
      {
        sessionId: 'sess-q',
        state: 'waiting',
        waitingKind: 'question',
        branch: 't3/ie-77',
        model: 'gpt-6.2-sol',
        prNumber: null,
        prHead: null,
        pendingTurn: false,
        released: false,
        openQuestions: 3,
        questionBreakdown: { engineering: 1, human: ['scope', 'secret'], pending: 0 },
      },
    ],
  }).join('\n')
  assert.match(text, /state=waiting\(question\)/)
  assert.match(text, /openQuestions=3 \(1 engineering, 2 human:scope\/secret\)/)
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

test('merge handoff guidance fits beside the PR marker without truncating the brief or settlement rule', () => {
  const brief = 'Implement the agreed change. ' + ticketCompletionRule
  const full = withMergeHandoff(brief, 19_700)
  assert.ok(full.startsWith(brief))
  assert.match(full, /leave the PR open/)
  assert.equal(withMergeHandoff(brief, full.length), full)
  assert.equal(withMergeHandoff(brief, full.length - 1), brief)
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
    /Load the t3-mcp skill via skill_read only when handling session imports, transfers, moves, or recovery edge cases/,
  )
  assert.match(rendered, /verification-only work, report results without changing code or reopening other tickets/)
  assert.match(rendered, /ticket key, criterion, revision and result. Leave their Evals unchanged/)
  assert.match(rendered, /cannot create tickets or change dependencies/)
  assert.match(rendered, /ticket_list without status once/)
  assert.match(rendered, /Group new findings in one comment here for a board editor/)
  assert.match(rendered, /routine follow-ups as findings without awaitsAnswer/)
  assert.match(
    rendered,
    /Flag urgent risks immediately in a separate comment with awaitsAnswer=true if a person must act/,
  )
  assert.match(rendered, /repeat the question in the new comment and keep awaitsAnswer=true/)
  assert.match(rendered, /leave the PR open and end the turn with the PR, head SHA and evidence/)
  assert.match(rendered, /A structured T3 question cannot collect that confirmation/)
  assert.match(rendered, /Before asking a person, check the original instruction/)
  assert.match(rendered, /wait for your confirmation, decide within your existing authority/)
  assert.match(rendered, /verifying the exact head, checks and independent review/)
  assert.match(rendered, /Honor all holds and human approval rules/)
  assert.match(rendered, /If authority is unclear, keep the PR open and ask/)
  const held = renderTicketWorkKickoff({ ...facts, work: { ...facts.work, deliveryHold: true } }, [])
  assert.match(held, /While delivery is on hold, do not direct a merge/)
  assert.doesNotMatch(held, /wait for your confirmation|resolve conflicts and merge/)
  const sponsored = renderTicketWorkKickoff({ ...facts, boardResearch: {
    readyColumnId: 'ready', readyTriggerId: 'trigger', coordinatorAgentId: 'coordinator',
    crmRegistryEntryIds: ['reader'], crmReadRegistryEntryIds: ['reader'], localOnly: true, dossierIndexing: 'none',
  } }, [])
  assert.match(sponsored, /sponsored serial company research/)
  assert.doesNotMatch(sponsored, /Group new findings|ticket_list without status/)
  const parked = renderTicketWorkKickoff({ ...facts, work: { ...facts.work, status: 'parked' } }, [])
  assert.doesNotMatch(parked, /Group new findings|ticket_list without status/)
  for (const text of [held, parked, sponsored]) {
    assert.doesNotMatch(text, /wait for your confirmation|A structured T3 question cannot collect/)
  }
  assert.match(rendered, /On follow-up wakes, trust the Live Snapshot first:/)
  assert.match(rendered, /Otherwise read only what changed:/)
  assert.match(rendered, /Formal prerequisites \(dependency_unblocked\) and human replies/)
  assert.match(
    rendered,
    /let Nessie schedule the next check \(up to 12 hours when idle\) instead of calling check_back_in\(60\)/,
  )
})

test('renderTicketWorkDigest surfaces archive-only settlement hint and settled-read skip accurately', () => {
  const archivedUnsettled = renderTicketWorkDigest({
    ...emptyDigest,
    prStatus: { state: 'MERGED', head: 'd7f2493da', checks: null },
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
        prNumber: 24, prState: 'MERGED', prHead: 'd7f2493da', pendingTurn: false, released: true,
        settled: true, archived: true, mergeSettledSha: 'f28b8448d', openQuestions: 0,
      },
      {
        sessionId: 'sess-archived-old', state: 'closed', branch: 't3/ie-17', model: 'gpt-6.3-astra',
        prNumber: 24, prState: 'MERGED', prHead: 'd7f2493da', pendingTurn: false, released: true,
        withdrawn: true, settled: false, archived: true, openQuestions: 0,
      },
    ],
    omittedSessionCount: 2,
  }).join('\n')

  assert.match(archivedUnsettled, /dependency_unblocked wakes you automatically when all prerequisites finish/)
  assert.match(archivedUnsettled, /superseded archived session\(s\) sess-archived-old lack settlement/)
  assert.match(archivedUnsettled, /dev_thread_organize \(action="settle", retire=true\)/)
  assert.match(archivedUnsettled, /\(2 earlier session\(s\) not shown/)
  assert.match(archivedUnsettled, /Skip redundant status or transcript dev_thread_read calls/)
  assert.match(archivedUnsettled, /imports:true and transfers:true checks still apply before Done/)

  const soleArchived = renderTicketWorkDigest({
    ...emptyDigest,
    sessions: [{
      sessionId: 'sess-sole', state: 'closed', branch: 't3/ie-17', model: 'gpt-6.3-astra',
      prNumber: null, prHead: null, pendingTurn: false, released: true,
      withdrawn: true, settled: false, archived: true, openQuestions: 0,
    }],
  }).join('\n')
  assert.doesNotMatch(soleArchived, /superseded archived session/)

  const openPrArchived = renderTicketWorkDigest({
    ...emptyDigest,
    prStatus: { state: 'OPEN', head: 'd7f2493da', checks: null },
    sessions: [
      {
        sessionId: 'sess-newer', state: 'idle', branch: 't3/ie-17', model: 'gpt-6.3-astra',
        prNumber: 24, prState: 'OPEN', prHead: 'd7f2493da', pendingTurn: false, released: false,
        openQuestions: 0,
      },
      {
        sessionId: 'sess-old-open-pr', state: 'closed', branch: 't3/ie-17', model: 'gpt-6.3-astra',
        prNumber: 24, prState: 'OPEN', prHead: 'd7f2493da', pendingTurn: false, released: true,
        withdrawn: true, settled: false, archived: true, openQuestions: 0,
      },
    ],
  }).join('\n')
  assert.doesNotMatch(openPrArchived, /superseded archived session/)

  const missingSettledFlag = renderTicketWorkDigest({
    ...emptyDigest,
    sessions: [
      {
        sessionId: 'sess-new', state: 'idle', branch: 't3/ie-17', model: 'gpt-6.3-astra',
        prNumber: null, prHead: null, pendingTurn: false, released: false, openQuestions: 0,
      },
      {
        sessionId: 'sess-unset', state: 'closed', branch: 't3/ie-17', model: 'gpt-6.3-astra',
        prNumber: null, prHead: null, pendingTurn: false, released: true,
        withdrawn: true, archived: true, openQuestions: 0,
      },
    ],
  }).join('\n')
  assert.match(missingSettledFlag, /superseded archived session\(s\) sess-unset lack settlement/)

  const allConfirmed = renderTicketWorkDigest({
    ...emptyDigest,
    prStatus: { state: 'MERGED', head: '30577f7', checks: null },
    sessions: [{
      sessionId: 'sess-done', state: 'closed', branch: 't3/ie-18', model: 'claude-opus-5-6',
      prNumber: 19, prState: 'MERGED', prHead: '30577f7', pendingTurn: false, released: true,
      settled: true, archived: true, mergeSettledSha: 'd27c713ce',
      importSettlement: 'confirmed', importSettledSha: 'd27c713ce', openQuestions: 0,
    }],
  }).join('\n')

  assert.match(allConfirmed, /Skip redundant status or transcript dev_thread_read calls/)
  assert.doesNotMatch(allConfirmed, /superseded archived session/)

  const mergedWithoutReceipt = renderTicketWorkDigest({
    ...emptyDigest,
    prStatus: { state: 'MERGED', head: '30577f7', checks: null },
    sessions: [{
      sessionId: 'sess-no-merge-receipt', state: 'closed', branch: 't3/ie-18', model: 'claude-opus-5-6',
      prNumber: 19, prState: 'MERGED', prHead: '30577f7', pendingTurn: false, released: true,
      settled: true, archived: true, openQuestions: 0,
    }],
  }).join('\n')

  assert.doesNotMatch(mergedWithoutReceipt, /Skip redundant status or transcript dev_thread_read calls/)

  const multiPrMergedWithoutReceipt = renderTicketWorkDigest({
    ...emptyDigest,
    prStatus: { state: 'OPEN', head: '9999999', checks: null },
    sessions: [{
      sessionId: 'sess-other-pr', state: 'closed', branch: 't3/ie-18a', model: 'claude-opus-5-6',
      prNumber: 18, prState: 'MERGED', prHead: '30577f7', pendingTurn: false, released: true,
      settled: true, archived: true, openQuestions: 0,
    }],
  }).join('\n')

  assert.doesNotMatch(multiPrMergedWithoutReceipt, /Skip redundant status or transcript dev_thread_read calls/)

  const pendingImport = renderTicketWorkDigest({
    ...emptyDigest,
    prStatus: { state: 'MERGED', head: '30577f7', checks: null },
    sessions: [{
      sessionId: 'sess-pending-imp', state: 'closed', branch: 't3/ie-18', model: 'claude-opus-5-6',
      prNumber: 19, prState: 'MERGED', prHead: '30577f7', pendingTurn: false, released: true,
      settled: true, archived: true, mergeSettledSha: 'd27c713ce',
      importSettlement: 'pending', openQuestions: 0,
    }],
  }).join('\n')

  assert.doesNotMatch(pendingImport, /Skip redundant status or transcript dev_thread_read calls/)

  const pendingTransfer = renderTicketWorkDigest({
    ...emptyDigest,
    prStatus: { state: 'MERGED', head: '30577f7', checks: null },
    sessions: [{
      sessionId: 'sess-pending-xfer', state: 'closed', branch: 't3/ie-18', model: 'claude-opus-5-6',
      prNumber: 19, prState: 'MERGED', prHead: '30577f7', pendingTurn: false, released: true,
      settled: true, archived: true, mergeSettledSha: 'd27c713ce',
      transferPending: true, openQuestions: 0,
    }],
  }).join('\n')

  assert.match(pendingTransfer, /transferSettlement=pending/)
  assert.doesNotMatch(pendingTransfer, /Skip redundant status or transcript dev_thread_read calls/)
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
  assert.match(rendered, /let Nessie schedule the next check \(up to 12 hours when idle\)/)
})

test('loadTicketWorkDigest loads transferPending, archiveSettleCandidate, prState, and omittedSessionCount', async () => {
  const fakeDb = {
    taskEval: { findMany: async () => [] },
    taskChecklist: { findUnique: async () => null },
    taskDependency: { findMany: async () => [], count: async () => 0 },
    taskComment: { findMany: async () => [] },
    devTicketWriter: {
      findMany: async () => [
        {
          id: 'w-xfer', sessionId: 'thread:xfer', workUnitId: null, branch: 't3/ie-18', prNumber: 19,
          prHead: 'aaaa1111', feedbackState: {
            status: 'confirmed', mergeWake: 'merge9999', settledMerge: 'merge9999',
            snapshot: { state: 'merged', head: 'aaaa1111' },
          },
          feedbackCheckedAt: null, shutdown: { archived: true }, pendingTurn: null,
          releasedAt: new Date('2026-12-30T01:00:00Z'), withdrawnAt: null,
          intent: { originalEnvironmentId: 'env-old', transferSettlements: {} }, configured: null, coordination: [],
        },
        {
          id: 'w-arch', sessionId: 'thread:arch', workUnitId: null, branch: 't3/ie-18', prNumber: 19,
          prHead: 'aaaa1111', feedbackState: null, feedbackCheckedAt: null, shutdown: { archived: true },
          pendingTurn: null, releasedAt: new Date('2026-12-29T23:00:00Z'),
          withdrawnAt: new Date('2026-12-29T22:50:00Z'), intent: null, configured: null, coordination: [],
        },
      ],
      count: async () => 5,
    },
    devThreadLink: {
      findMany: async () => [
        { id: 'w-xfer', environmentId: 'env-new', state: 'closed', organizeState: { settled: true, archived: true } },
        { id: 'w-arch', environmentId: 'env-old', state: 'closed', organizeState: { settled: false, archived: true } },
      ],
    },
    devTicketTurn: {
      findMany: async () => [
        { writerId: 'w-xfer', requestKey: 'req-1', receipt: { mode: 'transferred' } },
      ],
    },
    $queryRaw: async () => [{ id: 'w-arch' }],
    agentTicketWork: {
      findUnique: async () => ({
        pullRequestUrl: 'https://github.com/ImagePrintCz/ERP/pull/19',
        lastPrState: 'MERGED',
        lastChecks: null,
      }),
    },
  } as unknown as Parameters<typeof loadTicketWorkDigest>[0]

  const digest = await loadTicketWorkDigest(fakeDb, {
    taskId: 'task-18', organizationId: 'org-1', teamId: 'team-1', projectId: 'proj-1', workId: 'work-18',
  })
  assert.ok(digest)
  assert.equal(digest.omittedSessionCount, 3)
  assert.equal(digest.sessions[0]?.transferPending, true)
  assert.equal(digest.sessions[0]?.archiveSettleCandidate, false)
  assert.equal(digest.sessions[0]?.prState, 'MERGED')
  assert.equal(digest.sessions[1]?.archiveSettleCandidate, true)
  const text = renderTicketWorkDigest(digest).join('\n')
  assert.match(text, /transferSettlement=pending/)
  assert.match(text, /superseded archived session\(s\) w-arch lack settlement/)
  assert.match(text, /\(3 earlier session\(s\) not shown/)
  assert.doesNotMatch(text, /Skip redundant status or transcript dev_thread_read calls/)
})
