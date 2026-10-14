import assert from 'node:assert/strict'
import test from 'node:test'
import { initializeLocalization } from '../src/i18n/i18n'
import { userDisplayLabel } from '../src/lib/user-display-label'
import { resolvePeopleDirectory } from '../src/layouts/admin-shell/sidebar-dm-lists'
import type { MeResponse, UserRecord } from '../src/lib/api-client'

await initializeLocalization()

test('missing canonical names use neutral presentation without changing identity or deriving an email name', () => {
  const me = { user: { id: 'self', displayName: null, email: 'mirror-name@example.test' } } as unknown as MeResponse
  assert.equal(userDisplayLabel(me.user.displayName), 'Unknown user')
  const [self] = resolvePeopleDirectory(me, [], [])
  assert.equal(self?.label, 'Unknown user')
  assert.equal(self?.displayName, null, 'Avatar rendering receives the same absent canonical name')
  assert.equal(self?.id, 'self')
  assert.equal(me.user.displayName, null)
  assert.equal(JSON.stringify(self).includes('mirror-name'), false)
  assert.equal(resolvePeopleDirectory(me, [], [], 'Neznámý uživatel')[0]?.label, 'Neznámý uživatel')
})

test('known canonical names remain exact across label and self-directory presentation', () => {
  for (const name of ['Čaj 🍵', '  Canonical Name  ', 'real-name@example.test']) {
    assert.equal(userDisplayLabel(name), name)
    const me = { user: { id: 'self', displayName: name } } as unknown as MeResponse
    assert.equal(resolvePeopleDirectory(me, [], [])[0]?.label, name)
    assert.equal(resolvePeopleDirectory(me, [], [])[0]?.displayName, name)
    assert.equal(me.user.displayName, name)
  }
})

test('UOA self avatars never revive directory mirrors when canonical avatar fields are omitted', () => {
  const me = { auth: { providerType: 'uoa' }, user: { id: 'self', displayName: null } } as unknown as MeResponse
  const mirror = { id: 'self', displayName: 'Stale mirror', avatarUrl: 'https://mirror.example/old.png',
    avatarAttachmentId: 'old-attachment' } as unknown as UserRecord
  const [self] = resolvePeopleDirectory(me, [mirror], [])
  assert.equal(self?.id, 'self', 'The shared avatar still resolves this self through its authenticated BFF')
  assert.equal(self?.avatarUrl, null)
  assert.equal(self?.avatarAttachmentId, null)
  assert.equal(self?.displayName, null)
  assert.equal(JSON.stringify(self).includes('mirror'), false)
})

test('UOA canonical self avatar fields remain authoritative over stale directory fields', () => {
  const me = { auth: { providerType: 'uoa' }, user: { id: 'self', displayName: 'Canonical',
    avatarUrl: 'https://api.example/api/users/self/avatar' } } as unknown as MeResponse
  const mirror = { id: 'self', avatarUrl: 'https://mirror.example/old.png',
    avatarAttachmentId: 'old-attachment' } as unknown as UserRecord
  const [self] = resolvePeopleDirectory(me, [mirror], [])
  assert.equal(self?.avatarUrl, me.user.avatarUrl)
  assert.equal(self?.avatarAttachmentId, null)
})

test('local no-IdP self avatars retain the directory and self-photo behavior', () => {
  const me = { auth: { providerType: 'local-bootstrap' }, user: { id: 'self', displayName: 'Local',
    avatarUrl: 'https://local.example/provider.png', avatarAttachmentId: 'self-attachment' } } as unknown as MeResponse
  const mirror = { id: 'self', avatarUrl: 'https://local.example/upload.png',
    avatarAttachmentId: 'directory-attachment' } as unknown as UserRecord
  assert.equal(resolvePeopleDirectory(me, [mirror], [])[0]?.avatarUrl, mirror.avatarUrl)
  assert.equal(resolvePeopleDirectory(me, [mirror], [])[0]?.avatarAttachmentId, mirror.avatarAttachmentId)
  assert.equal(resolvePeopleDirectory(me, [], [])[0]?.avatarUrl, me.user.avatarUrl)
  assert.equal(resolvePeopleDirectory(me, [], [])[0]?.avatarAttachmentId, me.user.avatarAttachmentId)
})
