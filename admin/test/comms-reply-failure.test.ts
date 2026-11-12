import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { ApiClientError } from '@nessie/client-core'
import {
  beginReply,
  emptyReplyDraft,
  resetRejectedReply,
  settleReply,
} from '../src/components/features/comms/reply-draft-state.js'
import { classifyReplyFailure } from '../src/components/features/comms/reply-failure.js'

const refusal = (code: string, status: number) => new ApiClientError('refused', code, status)

const catalog = JSON.parse(readFileSync(
  new URL('../src/i18n/locales/en-GB/comms.json', import.meta.url), 'utf8',
)) as { reader: Record<string, unknown> }

// The composer applies the outcome exactly like this.
const apply = (code: string, status: number) => {
  const submitted = beginReply({ ...emptyReplyDraft(), body: 'Your order ships on Friday.' }, {
    body: 'Your order ships on Friday.',
    expectedRevision: 4,
    expectedSendFenceRevision: 2,
    streamId: 'stream-1',
    inReplyToMessageId: 'message-1',
  })
  const failure = classifyReplyFailure(refusal(code, status))
  const draft = failure.draft === 'reset' ? resetRejectedReply(submitted) : settleReply(submitted, failure.draft)
  return { draft, failure, submitted }
}

test('each Meta refusal reaches its own sentence before the generic status branches', () => {
  const cases: Array<[string, number, string, 'reset' | 'failed']> = [
    ['REPLY_WINDOW_CLOSED', 409, 'windowClosed', 'reset'],
    ['MESSAGE_TOO_LONG', 422, 'tooLong', 'reset'],
    ['REPLY_UNAVAILABLE', 409, 'replyUnavailable', 'reset'],
    ['CHANNEL_NEEDS_RECONNECTING', 422, 'needsReconnecting', 'failed'],
    ['RECIPIENT_UNAVAILABLE', 422, 'recipientUnavailable', 'failed'],
  ]
  for (const [code, status, message, draft] of cases) {
    const { failure } = apply(code, status)
    assert.equal(failure.message, message, code)
    assert.equal(failure.draft, draft, code)
    assert.equal(typeof catalog.reader[message], 'string', `reader.${message} has a sentence`)
  }
})

test('a refusal made before any send keeps the words editable under a new key', () => {
  for (const code of ['REPLY_WINDOW_CLOSED', 'MESSAGE_TOO_LONG', 'REPLY_UNAVAILABLE']) {
    const { draft, submitted } = apply(code, code === 'MESSAGE_TOO_LONG' ? 422 : 409)
    assert.equal(draft.submitted, null, code)
    assert.equal(draft.body, 'Your order ships on Friday.', code)
    assert.notEqual(draft.idempotencyKey, submitted.idempotencyKey, code)
  }
})

test('a refusal from Meta itself ends the send; a retry is deliberate', () => {
  for (const code of ['CHANNEL_NEEDS_RECONNECTING', 'RECIPIENT_UNAVAILABLE']) {
    const { draft, submitted } = apply(code, 422)
    assert.equal(draft.submitted?.deliveryState, 'failed', code)
    assert.equal(draft.idempotencyKey, submitted.idempotencyKey, code)
  }
})

test('only the refusals a channel page can repair link to it', () => {
  assert.equal(classifyReplyFailure(refusal('CHANNEL_NEEDS_RECONNECTING', 422)).channelLink, true)
  assert.equal(classifyReplyFailure(refusal('REPLY_UNAVAILABLE', 409)).channelLink, true)
  assert.equal(classifyReplyFailure(refusal('RECIPIENT_UNAVAILABLE', 422)).channelLink, false)
  assert.equal(classifyReplyFailure(refusal('REPLY_WINDOW_CLOSED', 409)).channelLink, false)
})

test('email refusals and unknown failures keep their branches', () => {
  assert.deepEqual(classifyReplyFailure(refusal('DELIVERY_UNKNOWN', 409)),
    { message: 'deliveryUnknown', draft: 'delivery_unknown', channelLink: false })
  assert.equal(classifyReplyFailure(refusal('EMAIL_THREADING_UNAVAILABLE', 409)).message, 'threadingUnavailable')
  assert.deepEqual(classifyReplyFailure(refusal('CONVERSATION_CHANGED', 409)),
    { message: 'replyChanged', draft: 'reset', channelLink: false })
  // A request key already spent on other words is a changed conversation: new key, words kept.
  assert.deepEqual(classifyReplyFailure(refusal('SEND_KEY_REUSED', 409)),
    { message: 'replyChanged', draft: 'reset', channelLink: false })
  assert.deepEqual(classifyReplyFailure(refusal('PROVIDER_REJECTED', 422)),
    { message: 'replyError', draft: 'failed', channelLink: false })
  assert.equal(classifyReplyFailure(refusal('INTERNAL', 500)).draft, 'delivery_unknown')
  assert.equal(classifyReplyFailure(new TypeError('network')).draft, 'delivery_unknown')
  // A code that happens to name an object property is still unknown.
  assert.equal(classifyReplyFailure(refusal('constructor', 409)).message, 'replyChanged')
})

test('verified prepaid refusal preserves editable text and offers billing recovery only for the typed shortage', () => {
  const { draft, failure, submitted } = apply('BILLING_SMS_INSUFFICIENT_CREDITS', 402)
  assert.equal(failure.billingRecovery, true)
  assert.equal(draft.submitted, null)
  assert.equal(draft.body, 'Your order ships on Friday.')
  assert.notEqual(draft.idempotencyKey, submitted.idempotencyKey)
  assert.equal(classifyReplyFailure(refusal('OTHER_PAYMENT_FAILURE', 402)).billingRecovery, undefined)
  assert.equal(classifyReplyFailure(refusal('BILLING_SMS_INSUFFICIENT_CREDITS', 503)).billingRecovery, undefined)
})

test('an iMessage refusal names its own reason and keeps the draft, never "the conversation changed"', () => {
  const cases: Array<[string, string]> = [
    ['IMESSAGE_MAC_OFFLINE', 'imessageMacOffline'],
    ['IMESSAGE_OFF', 'imessageOff'],
    ['IMESSAGE_GROUP_REPLY', 'imessageGroup'],
    ['IMESSAGE_ASSISTANT_ONLY', 'imessageAssistantOnly'],
  ]
  for (const [code, message] of cases) {
    const { draft, failure } = apply(code, 409)
    assert.equal(failure.message, message, code)
    assert.equal(failure.draft, 'reset', code)
    assert.equal(draft.body, 'Your order ships on Friday.', `${code} keeps the words`)
    assert.equal(typeof catalog.reader[message], 'string', `reader.${message} has a sentence`)
  }
})
