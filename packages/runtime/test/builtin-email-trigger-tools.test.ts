import assert from 'node:assert/strict'
import test from 'node:test'
import { parseEmailTriggerReplyToolArgs } from '../src/builtin-email-trigger-tools.js'

test('the exact-arrival reply verb has no arbitrary recipient or approval surface', () => {
  const input = { text: 'Už je to hotový, mrkni na poslední rozhodnutí.',
    message: { kind: 'mailbox', uid: 10, uidValidity: 7, folder: 'INBOX' } }
  assert.deepEqual(parseEmailTriggerReplyToolArgs('email_trigger_reply', input), input)
  for (const field of ['to', 'cc', 'bcc', 'from', 'subject', 'connectionId', 'approved', 'skipApproval', 'credential']) {
    assert.throws(() => parseEmailTriggerReplyToolArgs('email_trigger_reply', { ...input, [field]: 'unapproved' }), field)
  }
  assert.throws(() => parseEmailTriggerReplyToolArgs('email_trigger_reply', { ...input,
    message: { ...input.message, uid: 0 } }))
  assert.throws(() => parseEmailTriggerReplyToolArgs('email_trigger_reply_permission_request', {
    triggerId: '00000000-0000-4000-8000-000000000001', senderAddress: 'arbitrary@example.test', approved: true,
  }))
})
