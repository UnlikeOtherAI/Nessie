import assert from 'node:assert/strict'
import test from 'node:test'

import * as ReactNamespace from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { AlertRow } from '../src/components/shared/AlertRow.js'
import { getAlertLink, type UserAlertRecord } from '../src/facades/alerts/hooks.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'

;(globalThis as typeof globalThis & { React: typeof ReactNamespace }).React = ReactNamespace
await initializeLocalization()
const previousLanguage = i18n.language

const billingAlert = (
  kind: 'billing_attention' | 'billing_funding_request',
  billingAttention: UserAlertRecord['billingAttention'] = null,
): UserAlertRecord => ({
  actorAgentId: null,
  actorDisplayName: null,
  actorUserId: null,
  billingAttention,
  billingTeamId: '77777777-7777-4777-8777-777777777777',
  boardSourceId: null,
  callId: null,
  channelId: null,
  channelLabel: null,
  createdAt: '2026-10-04T12:00:00.000Z',
  id: '88888888-8888-4888-8888-888888888888',
  kind,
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

const rendered = (alert: UserAlertRecord) => renderToStaticMarkup(createElement(AlertRow, { alert }))

test('billing notices contain only localized source attention and open the shared billing surface', () => {
  assert.match(rendered(billingAlert('billing_attention', 'card_expired')),
    />The team&#x27;s payment card has expired</)
  assert.match(rendered(billingAlert('billing_funding_request')),
    />A team member asked the billing manager to review billing</)
  assert.deepEqual(getAlertLink(billingAlert('billing_attention', 'card_expired')), { to: '/settings/usage' })
  assert.deepEqual(getAlertLink(billingAlert('billing_funding_request')), { to: '/settings/usage' })
})

test('billing notice copy follows the active locale and keeps source details private', async () => {
  try {
    await i18n.changeLanguage('cs')
    const line = rendered(billingAlert('billing_attention', 'payment_action_required'))
    assert.match(line, />Platba za tým vyžaduje pozornost</)
    assert.doesNotMatch(line, /card|payment_method|billing_attention/i)
  } finally {
    await i18n.changeLanguage(previousLanguage)
  }
})
