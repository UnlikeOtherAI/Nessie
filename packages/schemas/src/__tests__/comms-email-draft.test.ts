import assert from 'node:assert/strict'
import test from 'node:test'
import { CommsEmailDraftInputSchema, CommsEmailDraftSchema } from '../comms-email-draft.js'
import { CommsReplyInputSchema } from '../customer-comms.js'

const id = '11111111-1111-4111-8111-111111111111'
const context = { streamId: id, inReplyToMessageId: id, expectedRevision: 1, expectedSendFenceRevision: 1 }

test('Send as it is preserves the exact typed body while refusing whitespace-only replies', () => {
  const body = '  Hello,\n\nI will check.  \n'
  const reply = { ...context, body, idempotencyKey: id }
  assert.equal(CommsReplyInputSchema.parse(reply).body, body)
  assert.equal(CommsReplyInputSchema.safeParse({ ...reply, body: ' \n ' }).success, false)
})

test('AI Email accepts an empty brief and binds the returned draft to one recipient and reply context', () => {
  assert.equal(CommsEmailDraftInputSchema.parse(context).body, '')
  assert.equal(CommsEmailDraftSchema.safeParse({ ...context, mailboxAddress: 'support@example.test',
    to: ['customer@example.test'], subject: 'Help', body: 'Hello' }).success, true)
  assert.equal(CommsEmailDraftSchema.safeParse({ ...context, mailboxAddress: 'support@example.test',
    to: ['customer@example.test', 'another@example.test'], subject: 'Help', body: 'Hello' }).success, false)
})
