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

// docs/executor-protocol/live-sessions.md → "Alerts": the owner's bell names
// the session and its computer, says why it rang, and opens the session.
const EXECUTOR_ID = '11111111-0000-4000-8000-000000000001'
const SESSION_ID = 'cccc0001-0000-4000-8000-000000000001'

const sessionAlert = (summary: UserAlertRecord['executorSession']): UserAlertRecord => ({
  actorAgentId: null,
  actorDisplayName: null,
  actorUserId: null,
  boardSourceId: null,
  callId: null,
  channelId: null,
  channelLabel: null,
  createdAt: '2026-11-05T12:00:00.000Z',
  executorId: EXECUTOR_ID,
  executorSession: summary,
  id: '33333333-3333-4333-8333-333333333333',
  kind: 'executor_session',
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

const summary = (
  reason: 'waiting' | 'turn_finished' | 'failed' | 'closed',
  pendingKind: 'approval' | 'question' | 'secret' | null = null,
  names: { executorLabel?: string | null; title?: string | null } = {},
): NonNullable<UserAlertRecord['executorSession']> => ({
  executorLabel: names.executorLabel === undefined ? 'Studio Mac' : names.executorLabel,
  pendingKind,
  reason,
  sessionId: SESSION_ID,
  title: names.title === undefined ? 'Rename the board column menu' : names.title,
})

const line = (alert: UserAlertRecord): string => renderToStaticMarkup(createElement(AlertRow, { alert }))

test('a coding session alert says why it rang, then names the session and its computer', () => {
  const named = 'Rename the board column menu on Studio Mac'
  assert.match(line(sessionAlert(summary('waiting', 'approval'))), new RegExp(`>Needs your approval: ${named}<`))
  assert.match(line(sessionAlert(summary('waiting', 'question'))), new RegExp(`>Has a question: ${named}<`))
  assert.match(line(sessionAlert(summary('waiting', 'secret'))), new RegExp(`>Asks for a secret: ${named}<`))
  assert.match(line(sessionAlert(summary('turn_finished'))), new RegExp(`>Finished its turn: ${named}<`))
  assert.match(line(sessionAlert(summary('failed'))), new RegExp(`>Failed: ${named}<`))
  assert.match(line(sessionAlert(summary('closed'))), new RegExp(`>Closed: ${named}<`))
})

test('a coding session alert without a name still reads as a sentence', () => {
  assert.match(line(sessionAlert(summary('waiting', null))),
    />Needs your answer: Rename the board column menu on Studio Mac</)
  assert.match(line(sessionAlert(summary('failed', null, { title: null }))), />Failed: a coding session on Studio Mac</)
  assert.match(line(sessionAlert(summary('closed', null, { executorLabel: null }))),
    />Closed: Rename the board column menu</)
  assert.match(line(sessionAlert(summary('failed', null, { executorLabel: null, title: null }))),
    />Failed: a coding session</)
  assert.match(line(sessionAlert(null)), />A coding session needs your attention</)
})

test('a coding session alert opens the session’s own page, or Dev when it cannot name one', () => {
  assert.deepEqual(getAlertLink(sessionAlert(summary('waiting', 'approval'))),
    { to: `/dev/${EXECUTOR_ID}/${SESSION_ID}` })
  assert.deepEqual(getAlertLink(sessionAlert(null)), { to: '/dev' })
  assert.deepEqual(getAlertLink({ ...sessionAlert(summary('failed')), executorId: null }), { to: '/dev' })
})

test('every locale says why a coding session rang', async () => {
  try {
    for (const language of ['cs', 'de', 'es', 'fr', 'it', 'en-US']) {
      await i18n.changeLanguage(language)
      const markup = line(sessionAlert(summary('waiting', 'approval')))
      assert.match(markup, /Rename the board column menu/, language)
      assert.match(markup, /Studio Mac/, language)
      assert.doesNotMatch(markup, /alertRow\./, `${language} has every key`)
    }
  } finally {
    await i18n.changeLanguage(previousLanguage)
  }
})
