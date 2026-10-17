import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ThreadMessageRecordSchema,
  type ThreadMessageRecord,
} from '../message-records.js'
import { AttachmentRecordSchema, type AttachmentRecord } from '../attachments.js'

const UUID = '0b6f1c2a-3d4e-4f50-8a61-72839a4b5c6d'

test('public thread message contract is the runtime source for its inferred type', () => {
  const record: ThreadMessageRecord = ThreadMessageRecordSchema.parse({
    id: UUID,
    threadId: UUID,
    role: 'assistant',
    content: 'A reply',
    createdAt: '2026-10-16T12:00:00.000Z',
    embeddingSource: 'omitted_private_source',
    channelDecision: { private: true },
    clientMessageId: 'retry-secret',
  })

  assert.equal(record.content, 'A reply')
  assert.equal('embeddingSource' in record, false)
  assert.equal('channelDecision' in record, false)
  assert.equal('clientMessageId' in record, false)
})

test('message authors preserve stable ids when their live label is unavailable', () => {
  const record: ThreadMessageRecord = ThreadMessageRecordSchema.parse({
    id: UUID,
    threadId: UUID,
    role: 'user',
    content: 'A reply',
    createdAt: '2026-10-16T12:00:00.000Z',
    author: { id: UUID, displayName: null, avatarUrl: null, privateProfile: true },
  })

  assert.equal(record.author?.id, UUID)
  assert.equal(record.author?.displayName, null)
  assert.equal('privateProfile' in (record.author ?? {}), false)
})

test('public attachment contract preserves email linkage, thumbnail state, and JSON sizes', () => {
  const record: AttachmentRecord = AttachmentRecordSchema.parse({
    id: UUID,
    organizationId: UUID,
    emailMessageId: UUID,
    kind: 'image',
    mime: 'image/png',
    filename: 'image.png',
    sizeBytes: 5_000_000_000n,
    createdAt: '2026-10-16T12:00:00.000Z',
    hasThumbnail: false,
    thumbnailSizeBytes: 42n,
    storageKey: 'private',
  })

  assert.equal(record.emailMessageId, UUID)
  assert.equal(record.hasThumbnail, false)
  assert.equal(record.sizeBytes, '5000000000')
  assert.equal(record.thumbnailSizeBytes, '42')
  assert.equal('storageKey' in record, false)
  assert.equal(AttachmentRecordSchema.safeParse({
    id: UUID,
    organizationId: UUID,
    kind: 'image',
    mime: 'image/png',
    filename: 'image.png',
    sizeBytes: '1',
    createdAt: '2026-10-16T12:00:00.000Z',
  }).success, false, 'thumbnail state is part of the public contract')
})
