import assert from 'node:assert/strict'
import test from 'node:test'
import type { ThreadMessageRecord } from '../src/lib/api-client'
import {
  reviveComposerDraft,
  type ComposerDraft,
} from '../src/components/features/channels/composer-draft'
import { isSendAttemptConfirmedInMessages } from '../src/components/features/channels/composer-send-reconciliation'

const message = (overrides: Partial<ThreadMessageRecord> = {}): ThreadMessageRecord => ({
  attachmentCount: 0,
  content: 'hello thread',
  createdAt: '2026-12-20T18:00:05.000Z',
  id: 'msg-1',
  role: 'user',
  rootMessageId: null,
  threadId: 'thread-1',
  userId: 'user-1',
  ...overrides,
})

const attempt = (
  overrides: Partial<NonNullable<ComposerDraft['sendAttempt']>> = {},
): NonNullable<ComposerDraft['sendAttempt']> => ({
  agentMentions: [],
  clientMessageId: 'client-key-1',
  content: 'hello thread',
  extras: {},
  startedAt: '2026-12-20T18:00:00.000Z',
  ...overrides,
})

test('reconciliation matches by exact clientMessageId for channel messages and thread replies', () => {
  assert.equal(
    isSendAttemptConfirmedInMessages({
      attempt: attempt(),
      currentUserId: 'user-1',
      messages: [message({ clientMessageId: 'client-key-1' })],
      threadId: 'thread-1',
    }),
    true,
  )

  assert.equal(
    isSendAttemptConfirmedInMessages({
      attempt: attempt({ extras: { rootMessageId: 'root-1' } }),
      currentUserId: 'user-1',
      messages: [message({ clientMessageId: 'client-key-1', rootMessageId: 'root-1' })],
      threadId: 'thread-1',
    }),
    true,
  )

  // A different clientMessageId never reconciles the stored attempt even with identical text.
  assert.equal(
    isSendAttemptConfirmedInMessages({
      attempt: attempt(),
      currentUserId: 'user-1',
      messages: [message({ clientMessageId: 'different-key' })],
      threadId: 'thread-1',
    }),
    false,
  )
})

test('an unkeyed message cannot settle another send with the same text, time or files', () => {
  for (const rootMessageId of [undefined, 'root-1']) {
    for (const content of ['hello thread', '']) {
      for (const createdAt of ['2026-12-20T17:55:00.000Z', '2026-12-20T18:00:05.000Z']) {
        const send = attempt({ content, extras: rootMessageId ? { rootMessageId, alsoSendToChannel: true } : {} })
        const same = message({ content, rootMessageId: rootMessageId ?? null, createdAt, attachmentCount: 1 })
        assert.equal(isSendAttemptConfirmedInMessages({
          attempt: send, currentUserId: 'user-1', messages: [same], threadId: 'thread-1',
        }), false)
      }
    }
  }
})

test('a readable send key confirms only its author, thread and root, and cannot settle direct copies', () => {
  const send = attempt({ extras: { rootMessageId: 'root-1' } })
  const row = message({ clientMessageId: send.clientMessageId, rootMessageId: 'root-1' })
  const confirmed = (entry: ThreadMessageRecord, candidate = send) => isSendAttemptConfirmedInMessages({
    attempt: candidate, currentUserId: 'user-1', messages: [entry], threadId: 'thread-1',
  })
  assert.equal(confirmed({ ...row, userId: 'user-2' }), false)
  assert.equal(confirmed({ ...row, deletedAt: '2026-12-20T18:01:00.000Z' }), false)
  assert.equal(confirmed({ ...row, restricted: true }), false)
  assert.equal(confirmed({ ...row, threadId: 'thread-2' }), false)
  assert.equal(confirmed({ ...row, rootMessageId: 'root-2' }), false)
  assert.equal(confirmed({ ...row, rootMessageId: null }), false)
  assert.equal(confirmed(row, { ...send,
    directCopies: [{ clientMessageId: 'dm-key', userId: '11111111-1111-4111-8111-111111111111' }],
  }), false)
  assert.equal(confirmed({ ...row, userId: null, author: { id: 'user-1', displayName: null } }), true)
  assert.equal(confirmed({ ...row, content: 'Changed after delivery' }), true)
})

test('reviveComposerDraft preserves valid startedAt timestamps and strips invalid ones', () => {
  const valid = reviveComposerDraft({
    attachments: [],
    sendAttempt: attempt(),
    text: 'hello thread',
  })
  assert.equal(valid?.sendAttempt?.startedAt, '2026-12-20T18:00:00.000Z')

  const invalid = reviveComposerDraft({
    attachments: [],
    sendAttempt: { ...attempt(), startedAt: 'not-a-date' },
    text: 'hello thread',
  })
  assert.equal(invalid?.sendAttempt?.startedAt, undefined)
})
