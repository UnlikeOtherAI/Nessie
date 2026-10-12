import assert from 'node:assert/strict'
import test from 'node:test'

import * as ReactNamespace from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { AlertRow } from '../src/components/shared/AlertRow.js'
import { getAlertLink, type UserAlertRecord } from '../src/facades/alerts/hooks.js'
import { initializeLocalization } from '../src/i18n/i18n.js'

;(globalThis as typeof globalThis & { React: typeof ReactNamespace }).React = ReactNamespace
await initializeLocalization()

const applicationId = '5854ac02-2195-4da3-b2bc-6e1e42bf16aa'
// A number application's provider decision, for the person who submitted it: the bell names the country and
// what the decision asks of them, and opens the application's own page.
const decision = (status: 'approved' | 'rejected' | 'expired' | null): UserAlertRecord => ({
  actorAgentId: null, actorDisplayName: null, actorUserId: null, boardSourceId: null, callId: null,
  channelId: null, channelLabel: null, createdAt: '2026-10-12T12:00:00.000Z',
  id: '77777777-7777-4777-8777-777777777778', kind: 'sms_application_decision', knowledgePageId: null,
  messageId: null, metadata: null, projectId: null, readAt: null, rootMessageId: null, taskId: null,
  threadId: null, triggerId: null, workflowRunId: null,
  smsApplicationDecision: status ? { applicationId, country: 'GB', status } : null,
})
const rendered = (alert: UserAlertRecord) => renderToStaticMarkup(createElement(AlertRow, { alert }))

test('each decision names the country and the next step', () => {
  assert.match(rendered(decision('approved')),
    />Your United Kingdom SMS number application was approved — choose a number</)
  assert.match(rendered(decision('rejected')), />Your United Kingdom SMS number application was rejected — see why</)
  assert.match(rendered(decision('expired')), />Your United Kingdom SMS number application has expired</)
  assert.match(rendered(decision(null)), />An SMS number application was decided</)
})

test('a decision opens its application', () => {
  assert.deepEqual(getAlertLink(decision('approved')), { to: `/admin/phone-numbers/applications/${applicationId}` })
  assert.deepEqual(getAlertLink(decision(null)), { to: '/admin/phone-numbers?tab=applications' })
})
