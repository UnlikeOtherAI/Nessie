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

// docs/standards/capability-health-alerts.md → "An agent's AI model": the
// owner's bell names the agent and opens its page, where its model is chosen.
const AGENT_ID = '11111111-0000-4000-8000-000000000001'

const modelAlert = (actorDisplayName: string | null): UserAlertRecord => ({
  actorAgentId: AGENT_ID,
  actorDisplayName,
  actorUserId: null,
  boardSourceId: null,
  callId: null,
  channelId: null,
  channelLabel: null,
  createdAt: '2026-12-26T05:00:00.000Z',
  id: '33333333-3333-4333-8333-333333333333',
  kind: 'agent_model_health',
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

const line = (alert: UserAlertRecord): string => renderToStaticMarkup(createElement(AlertRow, { alert }))

test('the alert names the agent, says why it cannot work, and opens its page', () => {
  assert.match(line(modelAlert('Lead')), />Lead can’t work: its AI model isn’t answering</)
  assert.match(line(modelAlert(null)), />One of your agents can’t work: its AI model isn’t answering</)
  assert.deepEqual(getAlertLink(modelAlert('Lead')), { to: `/admin/agents/${AGENT_ID}` })
})

test('every locale says that an agent cannot work', async () => {
  try {
    for (const language of ['cs', 'de', 'es', 'fr', 'it', 'en-US']) {
      await i18n.changeLanguage(language)
      assert.match(line(modelAlert('Lead')), /Lead/, language)
      assert.doesNotMatch(line(modelAlert(null)), /alertRow\./, `${language} has every key`)
    }
  } finally {
    await i18n.changeLanguage(previousLanguage)
  }
})
