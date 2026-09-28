import assert from 'node:assert/strict'
import test from 'node:test'
import { matchSurface } from '../src/navigation/surfaces'
import { accountPagePath } from '../src/components/features/accounts/account-presentation'

test('Google accounts have one personal home and registered detail navigation', () => {
  const path = accountPagePath({ id: 'comms:google-1', kind: 'comms', scope: 'person', service: 'google' })
  assert.equal(path, '/settings/google/comms:google-1')
  assert.ok(matchSurface('/settings/google'))
  assert.ok(matchSurface(path))
  assert.equal(accountPagePath({ id: 'comms:outlook-1', kind: 'comms', scope: 'person', service: 'microsoft' }),
    '/settings/accounts/comms:outlook-1')
})
