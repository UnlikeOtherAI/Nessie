import assert from 'node:assert/strict'
import test from 'node:test'

import { MAIL_DELIVERY_REASONS } from '@nessie/schemas'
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

// docs/standards/connected-mailboxes/delivery.md → "Who hears about it".
const ACCOUNT_ID = '11111111-0000-4000-8000-000000000001'
const CONVERSATION_ID = '22222222-0000-4000-8000-000000000001'

type News = NonNullable<UserAlertRecord['mailDelivery']>

const mailAlert = (news: Partial<News> | null, commsConversationId: string | null = null): UserAlertRecord => ({
  actorAgentId: null, actorDisplayName: null, actorUserId: null, boardSourceId: null, callId: null, channelId: null,
  channelLabel: null, commsConversationId, createdAt: '2026-12-30T10:00:00.000Z',
  id: '33333333-3333-4333-8333-333333333333', kind: 'mail_delivery', knowledgePageId: null, messageId: null,
  mailDelivery: news && { outcome: 'bounced', source: 'mailbox', accountId: ACCOUNT_ID, account: 'office@example.test',
    recipient: 'gone@example.org', reason: 'address_not_found', ...news },
  metadata: null, projectId: null, readAt: null, rootMessageId: null, taskId: null, threadId: null, triggerId: null,
  workflowRunId: null,
})

const line = (alert: UserAlertRecord): string => renderToStaticMarkup(createElement(AlertRow, { alert }))

test('the row names who the email came back from and opens the mailbox, or the customer’s conversation', () => {
  const row = line(mailAlert({}))
  assert.match(row, /gone@example\.org/)
  assert.match(row, /office@example\.test/)
  assert.deepEqual(getAlertLink(mailAlert({})), { to: `/channels/inbox/mail/mailbox/${ACCOUNT_ID}` })
  assert.deepEqual(getAlertLink(mailAlert({}, CONVERSATION_ID)), { to: `/comms/conversations/${CONVERSATION_ID}` })
  assert.deepEqual(getAlertLink(mailAlert(null)), { to: '/channels/inbox' })
})

test('an email that did not leave is named by the address it was for', () => {
  assert.match(line(mailAlert({ outcome: 'not_sent' })), /gone@example\.org/)
  assert.match(line(mailAlert({ outcome: 'unknown', reason: null })), /gone@example\.org/)
})

test('every locale has a sentence for each outcome and each reason', async () => {
  try {
    for (const language of ['cs', 'de', 'es', 'fr', 'it', 'en-GB', 'en-US']) {
      await i18n.changeLanguage(language)
      const sentences = [
        ...MAIL_DELIVERY_REASONS.flatMap((reason) =>
          [line(mailAlert({ reason })), line(mailAlert({ outcome: 'not_sent', reason })),
            line(mailAlert({ outcome: 'not_sent', recipient: null, reason }))]),
        line(mailAlert({ recipient: null })), line(mailAlert({ outcome: 'unknown', reason: null })),
        line(mailAlert({ outcome: 'unknown', recipient: null, reason: null })),
        line(mailAlert(null)),
      ]
      for (const sentence of sentences) {
        assert.doesNotMatch(sentence, /alertRow\.|\{\{|undefined/, `${language}: ${sentence}`)
      }
      assert.equal(new Set(sentences).size, sentences.length, `${language}: no two outcomes read the same`)
    }
  } finally {
    await i18n.changeLanguage(previousLanguage)
  }
})
