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
const originalLanguage = i18n.language

const FORM_ID = '11111111-1111-4111-8111-111111111111'
const CONTACT_FORM_ID = '22222222-2222-4222-8222-222222222222'

const subscriberAlert = (summary: UserAlertRecord['newsletterSubscriber']): UserAlertRecord => ({
  actorAgentId: null,
  actorDisplayName: null,
  actorUserId: null,
  boardSourceId: null,
  callId: null,
  channelId: null,
  channelLabel: null,
  createdAt: '2026-10-17T07:00:00.000Z',
  id: '33333333-3333-4333-8333-333333333333',
  kind: 'newsletter_subscriber',
  knowledgePageId: null,
  messageId: null,
  metadata: null,
  newsletterSubscriber: summary,
  projectId: null,
  readAt: null,
  rootMessageId: null,
  taskId: null,
  threadId: null,
  triggerId: null,
  workflowRunId: null,
})

const signup = subscriberAlert({
  cadence: 'immediate', contactFormId: null, count: 1, email: 'visitor@example.org', formId: FORM_ID,
  teamName: 'Marketing',
})
const contact = subscriberAlert({
  cadence: 'immediate', contactFormId: CONTACT_FORM_ID, count: 1, email: 'buyer@example.org', formId: null,
  teamName: 'Marketing',
})
const digest = subscriberAlert({
  cadence: 'weekly', contactFormId: null, count: 7, email: null, formId: null, teamName: 'Marketing',
})

const line = (alert: UserAlertRecord) => renderToStaticMarkup(createElement(AlertRow, { alert }))

test('subscriber alerts identify the signup or digest in the bell', async () => {
  try {
    await i18n.changeLanguage('en-GB')
    assert.match(line(signup), /visitor@example.org joined a newsletter list/)
    assert.match(line(digest), /Weekly subscriber digest: 7 new/)
    await i18n.changeLanguage('cs')
    assert.match(line(signup), /visitor@example.org se přidal/)
  } finally {
    await i18n.changeLanguage(originalLanguage)
  }
})

test('subscriber alerts open the relevant form or the forms list', () => {
  assert.deepEqual(getAlertLink(signup), { to: `/comms/newsletter/forms/${FORM_ID}?tab=signups` })
  assert.deepEqual(getAlertLink(contact), { to: `/comms/contact-forms/${CONTACT_FORM_ID}?tab=messages` })
  assert.deepEqual(getAlertLink(digest), { to: '/comms/newsletter?tab=forms' })
})
