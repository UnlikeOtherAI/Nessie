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
      attachmentCount: 0,
      currentUserId: 'user-1',
      draftText: 'hello thread',
      messages: [message({ clientMessageId: 'client-key-1' })],
      threadId: 'thread-1',
    }),
    true,
  )

  assert.equal(
    isSendAttemptConfirmedInMessages({
      attempt: attempt({ extras: { rootMessageId: 'root-1' } }),
      attachmentCount: 0,
      currentUserId: 'user-1',
      draftText: 'hello thread',
      messages: [message({ clientMessageId: 'client-key-1', rootMessageId: 'root-1' })],
      threadId: 'thread-1',
    }),
    true,
  )

  // A different clientMessageId never reconciles the stored attempt even with identical text.
  assert.equal(
    isSendAttemptConfirmedInMessages({
      attempt: attempt(),
      attachmentCount: 0,
      currentUserId: 'user-1',
      draftText: 'hello thread',
      messages: [message({ clientMessageId: 'different-key' })],
      threadId: 'thread-1',
    }),
    false,
  )
})

test('reconciliation falls back to sender + content + timestamp only when clientMessageId is absent', () => {
  assert.equal(
    isSendAttemptConfirmedInMessages({
      attempt: attempt(),
      attachmentCount: 0,
      currentUserId: 'user-1',
      draftText: 'hello thread',
      messages: [message()],
      threadId: 'thread-1',
    }),
    true,
  )

  // Historical message sent before the attempt does not falsely clear a new unconfirmed send.
  assert.equal(
    isSendAttemptConfirmedInMessages({
      attempt: attempt(),
      attachmentCount: 0,
      currentUserId: 'user-1',
      draftText: 'hello thread',
      messages: [message({ createdAt: '2026-12-20T17:55:00.000Z' })],
      threadId: 'thread-1',
    }),
    false,
  )

  // Another user's message, a deleted message, or pending direct copies never reconcile.
  assert.equal(
    isSendAttemptConfirmedInMessages({
      attempt: attempt(),
      attachmentCount: 0,
      currentUserId: 'user-1',
      draftText: 'hello thread',
      messages: [message({ userId: 'user-2' })],
      threadId: 'thread-1',
    }),
    false,
  )
  assert.equal(
    isSendAttemptConfirmedInMessages({
      attempt: attempt(),
      attachmentCount: 0,
      currentUserId: 'user-1',
      draftText: 'hello thread',
      messages: [message({ deletedAt: '2026-12-20T18:01:00.000Z' })],
      threadId: 'thread-1',
    }),
    false,
  )
  assert.equal(
    isSendAttemptConfirmedInMessages({
      attempt: attempt({
        directCopies: [{ clientMessageId: 'dm-key', userId: '11111111-1111-4111-8111-111111111111' }],
      }),
      attachmentCount: 0,
      currentUserId: 'user-1',
      draftText: 'hello thread',
      messages: [message({ clientMessageId: 'client-key-1' })],
      threadId: 'thread-1',
    }),
    false,
  )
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
