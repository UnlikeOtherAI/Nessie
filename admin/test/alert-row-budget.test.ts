import assert from 'node:assert/strict'
import test from 'node:test'

import * as ReactNamespace from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { AlertRow } from '../src/components/shared/AlertRow.js'
import { getAlertLink, type UserAlertRecord } from '../src/facades/alerts/hooks.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof ReactNamespace }).React = ReactNamespace
await initializeLocalization()
const previousLanguage = i18n.language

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
  assert.match(threshold, />team: Design has used 85% of its budget this month</)

  // The type remains explicit even when a user-authored name includes a type word.
  const named = renderToStaticMarkup(createElement(AlertRow, {
    alert: budgetAlert({ kind: 'blocked', percentUsed: 100, period: 'weekly', scopeName: 'Default Team', scopeType: 'team' }),
  }))
  assert.match(named, />team: Default Team went over its budget this week</)

  // Nothing stops on a budget, so an older 'blocked' row must not say anything did.
  const blocked = renderToStaticMarkup(createElement(AlertRow, {
    alert: budgetAlert({ kind: 'blocked', percentUsed: 104, period: 'weekly', scopeName: 'Acme', scopeType: 'organization' }),
  }))
  assert.match(blocked, />Acme went over its budget this week</)

  const gone = renderToStaticMarkup(createElement(AlertRow, {
    alert: budgetAlert({ kind: 'threshold', percentUsed: null, period: 'yearly', scopeName: null, scopeType: 'project' }),
  }))
  assert.match(gone, />A project reached its budget’s warning level this year</)

  // A row whose marker could not be read still says what kind of thing it is.
  const bare = renderToStaticMarkup(createElement(AlertRow, { alert: budgetAlert(null) }))
  assert.match(bare, />A budget needs your attention</)
})

test('budget alert scope and message follow the active locale', async () => {
  try {
    await i18n.changeLanguage('cs')
    const rendered = renderToStaticMarkup(createElement(AlertRow, {
      alert: budgetAlert({ kind: 'threshold', percentUsed: 85, period: 'weekly', scopeName: 'Design', scopeType: 'team' }),
    }))
    assert.match(rendered, />tým: Design tento týden využil 85 % rozpočtu</)
    // An older 'blocked' row says the same in every language: the budget was passed, nothing stopped.
    const blocked = renderToStaticMarkup(createElement(AlertRow, {
      alert: budgetAlert({ kind: 'blocked', percentUsed: 104, period: 'weekly', scopeName: 'Design', scopeType: 'team' }),
    }))
    assert.match(blocked, />tým: Design tento týden překročil rozpočet</)
  } finally {
    await i18n.changeLanguage(previousLanguage)
  }
})

test('a budget alert opens Usage and limits', () => {
  assert.deepEqual(
    getAlertLink(budgetAlert({ kind: 'threshold', percentUsed: 85, period: 'monthly', scopeName: 'Design', scopeType: 'team' })),
    { to: '/admin/usage' },
  )
})
