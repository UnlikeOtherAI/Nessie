import assert from 'node:assert/strict'
import test from 'node:test'

import { createConsumedSourceSink, PrivateConversationSourceSchema } from './disclosure-basis.js'
import { contextSourceReceiptHash, sourceReceiptFromSink } from './context-source-receipt.js'

test('database disclosure rows become immutable channel-and-author receipt values', () => {
  const sink = createConsumedSourceSink()
  const source = { messageId: 'old-message', sourceAuthorUserId: null as string | null,
    sourceChannelId: 'private-channel' }
  sink.addPrivateConversationSource(source)
  const receipt = sourceReceiptFromSink('history', sink)

  assert.deepEqual(receipt.privateSources, [{ sourceAuthorUserId: null, sourceChannelId: 'private-channel' }])
  assert.equal(receipt.source.hash, contextSourceReceiptHash({ ...receipt,
    privateSources: PrivateConversationSourceSchema.array().parse(receipt.privateSources) }))
  source.sourceAuthorUserId = 'later-author'
  assert.deepEqual(sink.privateConversationSources(), receipt.privateSources,
    'changing the database row cannot rewrite admitted source ownership')
  assert.equal(receipt.source.hash, contextSourceReceiptHash(receipt))
})
