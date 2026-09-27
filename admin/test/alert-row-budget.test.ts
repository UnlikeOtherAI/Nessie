import assert from 'node:assert/strict'
import test from 'node:test'

import * as ReactNamespace from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { AlertRow } from '../src/components/shared/AlertRow.js'
import { getAlertLink, type UserAlertRecord } from '../src/facades/alerts/hooks.js'

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof ReactNamespace }).React = ReactNamespace

// Plan §10.9: a budget alert is a bell row. It says which budget, what
// happened and when, and opens Usage and limits, where budgets are changed.
const budgetAlert = (budget: UserAlertRecord['budgetAlert']): UserAlertRecord => ({
  actorAgentId: null,
  actorDisplayName: null,
  actorUserId: null,
  boardSourceId: null,
  budgetAlert: budget,
  callId: null,
  channelId: null,
  channelLabel: null,
  createdAt: '2026-09-26T12:00:00.000Z',
  id: '66666666-6666-4666-8666-666666666666',
  kind: 'budget_alert',
  knowledgePageId: null,
  messageId: null,
  metadata: null,
  projectId: null,
  readAt: null,
  rootMessageId: null,
  taskId: null,
  threadId: null,
  triggerId: null,
  workflowRunId: null,
})

test('a budget alert names the budget, how far it went and when', () => {
  const threshold = renderToStaticMarkup(createElement(AlertRow, {
    alert: budgetAlert({ kind: 'threshold', percentUsed: 85, period: 'monthly', scopeName: 'Design', scopeType: 'team' }),
  }))
  assert.match(threshold, />The Design team has used 85% of its budget this month</)

  // A name that already says what it is is not repeated.
  const named = renderToStaticMarkup(createElement(AlertRow, {
    alert: budgetAlert({ kind: 'blocked', percentUsed: 100, period: 'weekly', scopeName: 'Default Team', scopeType: 'team' }),
  }))
  assert.match(named, />Default Team is over its budget this week, so its automations have stopped</)

  const blocked = renderToStaticMarkup(createElement(AlertRow, {
    alert: budgetAlert({ kind: 'blocked', percentUsed: 104, period: 'weekly', scopeName: 'Acme', scopeType: 'organization' }),
  }))
  assert.match(blocked, />Acme is over its budget this week, so its automations have stopped</)

  const gone = renderToStaticMarkup(createElement(AlertRow, {
    alert: budgetAlert({ kind: 'threshold', percentUsed: null, period: 'yearly', scopeName: null, scopeType: 'project' }),
  }))
  assert.match(gone, />A project reached its budget’s warning level this year</)

  // A row whose marker could not be read still says what kind of thing it is.
  const bare = renderToStaticMarkup(createElement(AlertRow, { alert: budgetAlert(null) }))
  assert.match(bare, />A budget needs your attention</)
})

test('a budget alert opens Usage and limits', () => {
  assert.deepEqual(
    getAlertLink(budgetAlert({ kind: 'threshold', percentUsed: 85, period: 'monthly', scopeName: 'Design', scopeType: 'team' })),
    { to: '/admin/usage' },
  )
})
