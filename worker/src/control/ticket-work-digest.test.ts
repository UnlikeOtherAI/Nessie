import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { TicketChangedStoredConfigSchema } from '@nessie/schemas'

import { decideTicketTrigger } from './ticket-trigger-decision.js'
import { renderTicketWorkDigest } from './ticket-work-digest.js'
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
      checks: { passed: 6, failed: 2, pending: 0 },
    },
    codingUsage: {
      runs: 54,
      inputTokens: 269_347_237,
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
        pendingTurn: false,
        released: false,
        openQuestions: 1,
        snoozedUntil: '2026-12-30T01:00:00Z',
      },
    ],
  })
  const text = lines.join('\n')
  assert.match(text, /Evals: 1\/3 ticked/)
  assert.match(text, /"Live staging smoke" \[live\] \(evalId=eval-2\)/)
  assert.match(text, /Checklist: 2\/4 done/)
  assert.match(text, /#17 "Fix auth token" \[review, PR #24 OPEN\]/)
  assert.match(text, /cross-project blocker \[todo\]/)
  assert.match(text, /PR status: state=OPEN; checks=6 passed, 2 failed, 0 pending\./)
  assert.match(text, /Coding session spend \(this ticket\): 54 runs, 269\.3M input \/ 527k output tokens\./)
  assert.match(text, /sessionId=sess-1, state=working, model=gpt-6\.3-astra, branch=t3\/ie-24/)
  assert.match(text, /PR #25 @abcdef123, openQuestions=1, snoozedUntil=2026-12-30 01:00Z/)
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
