import assert from 'node:assert/strict'
import test from 'node:test'

import { approvedGoogleCapabilitiesFrom, GOOGLE_REGISTRATION_DEFAULT_CAPABILITIES } from '@nessie/schemas'

import { capabilitiesFor } from '../src/routes/comms/oauth-config.js'

/**
 * A Google start never asks Google for a scope the installation's sign-in is
 * not approved for: that would show the person Google's unverified-app
 * warning, Gmail-only people included.
 */
test('a Google start requests only capabilities the operator approved', () => {
  const byDefault = approvedGoogleCapabilitiesFrom(undefined)
  assert.equal(capabilitiesFor('google', ['gmail.read', 'drive.read'], byDefault), 'not_approved')
  assert.equal(capabilitiesFor('google', ['docs.write'], byDefault), 'not_approved')
  assert.deepEqual(capabilitiesFor('google', ['gmail.read', 'calendar.read'], byDefault),
    { provider: 'google', ids: ['gmail.read', 'calendar.read'] })
  assert.deepEqual(capabilitiesFor('google', undefined, byDefault), { provider: 'google', ids: ['gmail.read', 'meet.create'] })
  const withDrive = approvedGoogleCapabilitiesFrom([...GOOGLE_REGISTRATION_DEFAULT_CAPABILITIES, 'drive.read'])
  assert.deepEqual(capabilitiesFor('google', ['gmail.read', 'drive.read'], withDrive),
    { provider: 'google', ids: ['gmail.read', 'drive.read'] })
  // An id outside the catalog stays a validation error, not an approval question.
  assert.equal(capabilitiesFor('google', ['drive.write'], withDrive), 'invalid')
})
