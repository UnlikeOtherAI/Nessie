import assert from 'node:assert/strict'
import test from 'node:test'
import { initializeLocalization } from '../src/i18n/i18n'
import { getDisplayName } from '../src/components/features/channels/channel-feed'
import {
  currentMessageUserIdentity, messageUserDetails, messageUserIdentity,
} from '../src/components/features/channels/channel-participants'
import { resolveAvatarSource, uoaAvatarPath } from '../src/components/shared/UserAvatar'
import type { ThreadMessageRecord, UserRecord } from '../src/lib/api-client'

await initializeLocalization()
const stale = { id: 'author', displayName: 'Stale directory', email: 'stale@example.test',
  avatarUrl: 'https://stale.example/photo.png', avatarAttachmentId: 'stale-attachment' } as unknown as UserRecord
const message = (author: ThreadMessageRecord['author']) => ({ role: 'user', userId: 'author', author }) as ThreadMessageRecord

test('an explicit null human name remains neutral instead of becoming the viewer', () => {
  const row = message({ id: 'author', displayName: null, avatarAvailable: false })
  assert.equal(getDisplayName(row, 'Viewer', null), 'Unknown user')
  const identity = messageUserIdentity(row, 'author', { avatarUrl: 'https://stale.example/viewer.png' }, 'Viewer')!
  assert.equal(identity.id, 'author')
  assert.equal(identity.displayName, null)
  assert.equal(identity.avatarUrl, undefined)
  const details = messageUserDetails(identity, [stale])
  assert.equal(details.displayName, null)
  assert.equal(details.avatarUrl, undefined)
  assert.equal(details.avatarAttachmentId, undefined)
  assert.equal(details.email, undefined)
})

test('canonical historical labels stay exact regardless of unavailable image or a stale directory row', () => {
  for (const name of ['Former colleague', 'Deleted user', 'Bývalý člen 🍵']) {
    const row = message({ id: 'author', displayName: name, avatarAvailable: false })
    assert.equal(getDisplayName(row, 'Viewer', null), name)
    const identity = messageUserIdentity(row, 'viewer', {}, 'Viewer')!
    assert.equal(messageUserDetails(identity, [stale]).displayName, name)
  }
})

test('unavailable images suppress cached BFF, attachment and URL sources independently of the name', () => {
  const sources = { avatarAvailable: false, userId: 'author', avatarUrl: stale.avatarUrl! }
  assert.equal(uoaAvatarPath(sources), null)
  assert.equal(resolveAvatarSource(sources, { customUrl: 'blob:cached-attachment', uoaUrl: 'blob:cached-bff' }), null)
  assert.equal(uoaAvatarPath({ ...sources, avatarAvailable: true }), '/api/users/author/avatar')
  assert.equal(resolveAvatarSource({ ...sources, avatarAvailable: true },
    { customUrl: null, uoaUrl: 'blob:canonical' }), 'blob:canonical')
  const unknownActive = messageUserIdentity(message({ id: 'author', displayName: null, avatarAvailable: true }),
    'viewer', {}, 'Viewer')!
  assert.equal(messageUserDetails(unknownActive, [stale]).displayName, null)
  assert.equal(unknownActive.avatarAvailable, true)
})

test('local no-IdP fields and genuinely absent optimistic author metadata retain their existing behavior', () => {
  const local = message({ id: 'author', displayName: 'Local author', avatarUrl: 'https://local.example/avatar.png' })
  assert.equal(getDisplayName(local, 'Viewer', null), 'Local author')
  assert.equal(messageUserDetails(messageUserIdentity(local, 'viewer', {}, 'Viewer')!, [stale]).displayName,
    stale.displayName)
  assert.equal(uoaAvatarPath({ userId: 'author' }), '/api/users/author/avatar')
  const optimistic = { role: 'user', userId: 'viewer' } as ThreadMessageRecord
  assert.equal(getDisplayName(optimistic, 'Viewer', null), 'Viewer')
  assert.equal(messageUserIdentity(optimistic, 'viewer', { avatarUrl: 'https://local.example/self.png' }, 'Viewer')?.avatarUrl,
    'https://local.example/self.png')
})

test('an open selection follows its admitted embedded author by stable ID without mutating its snapshot', () => {
  const selected = { id: 'author', displayName: null, avatarAvailable: true,
    avatarUrl: 'https://old.example/avatar.png' }
  const retired = message({ id: 'author', displayName: 'Bývalý člen 🍵', avatarAvailable: false })
  const unrelated = { ...message({ id: 'another', displayName: 'Another person', avatarAvailable: true }),
    userId: 'another' }
  const current = currentMessageUserIdentity(selected, [retired, unrelated])
  assert.equal(current.id, selected.id)
  assert.equal(current.displayName, 'Bývalý člen 🍵')
  assert.equal(current.avatarAvailable, false)
  assert.equal(current.avatarUrl, undefined)
  assert.equal(messageUserDetails(current, [stale]).avatarUrl, undefined)
  assert.equal(selected.avatarAvailable, true, 'Only current presentation changes; selection/history is not rewritten')
  assert.equal(selected.displayName, null)
})

test('missing or mismatched author metadata cannot replace the selected person', () => {
  const selected = { id: 'author', displayName: 'Selected local author' }
  assert.equal(currentMessageUserIdentity(selected, [message(undefined)]), selected)
  assert.equal(currentMessageUserIdentity(selected,
    [message({ id: 'different-author', displayName: 'Wrong person', avatarAvailable: false })]), selected)
})
