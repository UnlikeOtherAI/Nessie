import assert from 'node:assert/strict'
import test from 'node:test'
import { initializeLocalization } from '../src/i18n/i18n'
import { userDisplayLabel } from '../src/lib/user-display-label'
import { resolvePeopleDirectory } from '../src/layouts/admin-shell/sidebar-dm-lists'
import type { MeResponse } from '../src/lib/api-client'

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
