import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  beginReply,
  emptyReplyDraft,
  replyRequest,
  resetRejectedReply,
  retryFailedReply,
  settleReply,
} from '../src/components/features/comms/reply-draft-state.js'

const context = {
  body: 'Please send the revised document.',
  expectedRevision: 3,
  expectedSendFenceRevision: 2,
  streamId: 'stream-1',
  inReplyToMessageId: 'message-1',
}

test('submitted reply pins text, stream, target, revisions and request key through uncertain delivery', () => {
  const started = beginReply({ ...emptyReplyDraft(), body: context.body }, context)
  const uncertain = settleReply(started, 'delivery_unknown')
  assert.deepEqual(replyRequest(uncertain.submitted!), replyRequest(started.submitted!))
  assert.equal(uncertain.body, context.body)
  assert.equal(uncertain.submitted?.deliveryState, 'delivery_unknown')
})

test('failed sends need an explicit fresh key; a changed pre-send context also rotates the key', () => {
  const started = beginReply({ ...emptyReplyDraft(), body: context.body }, context)
  assert.equal(retryFailedReply(started), started)
  const failed = settleReply(started, 'failed')
  const retry = retryFailedReply(failed)
  assert.equal(retry.submitted, null)
  assert.equal(retry.body, context.body)
  assert.notEqual(retry.idempotencyKey, started.idempotencyKey)
  assert.notEqual(resetRejectedReply(started).idempotencyKey, started.idempotencyKey)
})
