import assert from 'node:assert/strict'
import test from 'node:test'

import { decideTicketTrigger } from './ticket-trigger-decision.js'
import { renderTicketWorkDigest } from './ticket-work-digest.js'
import { renderPlan } from '../run/execute/run-work-log-render.js'
import { emptyWorkState } from '../run/execute/run-work-state.js'

test('renderTicketWorkDigest formats evals, checklist, sessions, comments and redacts cross-project blocker titles', () => {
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
        { id: 't-1', status: 'in_progress', sameProject: true, number: 17, title: 'Fix auth token' },
        { id: 't-2', status: 'todo', sameProject: false, number: null, title: null },
      ],
      dependentCount: 2,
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
      },
    ],
  })
  const text = lines.join('\n')
  assert.match(text, /Evals: 1\/3 ticked/)
  assert.match(text, /"Live staging smoke" \[live\] \(evalId=eval-2\)/)
  assert.match(text, /Checklist: 2\/4 done/)
  assert.match(text, /#17 "Fix auth token" \[in_progress\]/)
  assert.match(text, /cross-project blocker \[todo\]/)
  assert.match(text,
    /sessionId=sess-1, state=working, model=gpt-6\.3-astra, branch=t3\/ie-24, PR #25 @abcdef123, openQuestions=1/)
  assert.match(text, /pullRequest:true/)
})

test('decideTicketTrigger wakes live work on human evals_updated and on agent/system dependency_unblocked', () => {
  const trigger = {
    agentId: 'agent-1',
    config: {
      boardId: 'board-1',
      onAssignment: false,
      typeIds: [],
      endOn: [{ category: 'done' as const }],
      follow: { kinds: ['comment' as const, 'description' as const, 'moved' as const], includeSourceEvents: false },
      pickup: { columnIds: ['col-in-progress'], assignOnPickup: true },
    },
    columns: [
      { id: 'col-in-progress', category: 'in_progress' as const },
      { id: 'col-done', category: 'done' as const },
    ],
  }
  const liveWork = { id: 'work-1', status: 'active' as const, live: true }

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
    origin: { kind: 'agent', agentId: 'agent-1', runId: 'r1' },
    authorCanEditBoard: false,
    toColumnId: null,
    fromColumnId: null,
  }, trigger, liveWork)
  assert.equal(agentEvalRefused.kind, 'skip')

  const depWake = decideTicketTrigger({
    eventType: 'dependency_unblocked',
    origin: { kind: 'agent', agentId: 'agent-1', runId: 'r1' },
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
