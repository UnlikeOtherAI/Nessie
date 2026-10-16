import assert from 'node:assert/strict'
import test from 'node:test'

import { toAttachmentRecord } from '../src/contracts/messaging.js'

const UUID = '0b6f1c2a-3d4e-4f50-8a61-72839a4b5c6d'

test('attachment producer emits the shared public record without storage internals', () => {
  const record = toAttachmentRecord({
    id: UUID,
    organizationId: UUID,
    uploaderId: UUID,
    messageId: null,
    knowledgePageId: null,
    emailMessageId: UUID,
    kind: 'image',
    mime: 'image/png',
    filename: 'image.png',
    sizeBytes: 5_000_000_000n,
    width: 640,
    height: 480,
    createdAt: new Date('2026-10-16T12:00:00.000Z'),
    thumbnailKey: null,
    thumbnailMime: null,
    thumbnailSizeBytes: null,
    thumbnailWidth: null,
    thumbnailHeight: null,
    thumbnailStatus: 'future-status',
  })

  assert.equal(record.emailMessageId, UUID)
  assert.equal(record.hasThumbnail, false)
  assert.equal(record.sizeBytes, '5000000000')
  assert.equal(record.thumbnailStatus, undefined)
  assert.equal('thumbnailKey' in record, false)
})
