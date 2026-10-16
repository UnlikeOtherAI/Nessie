import assert from 'node:assert/strict'
import test from 'node:test'

import { ThreadMessageRecordSchema } from '@nessie/schemas'
import i18n from '../src/i18n/i18n.js'
import { getDisplayName } from '../src/components/features/channels/channel-feed.js'

const message = (author: { id: string; displayName: string | null } | undefined) =>
  ThreadMessageRecordSchema.parse({
    id: '00000000-0000-4000-8000-000000000001',
    threadId: '00000000-0000-4000-8000-000000000002',
    userId: '00000000-0000-4000-8000-000000000003',
    role: 'user',
    content: 'Hello',
    createdAt: '2026-10-16T12:00:00.000Z',
    ...(author ? { author: { ...author, avatarUrl: null } } : {}),
  })

test('a live author with no visible label does not inherit the viewer label', () => {
  assert.equal(
    getDisplayName(message({ id: '00000000-0000-4000-8000-000000000004', displayName: null }), 'Viewer', null),
    i18n.t('reactions.someone', { ns: 'channels' }),
  )
})

test('records without an embedded author retain the optimistic viewer label', () => {
  assert.equal(getDisplayName(message(undefined), 'Viewer', null), 'Viewer')
})
