import assert from 'node:assert/strict'
import test from 'node:test'

import {
  approvedGoogleCapabilitiesFrom,
  DEFAULT_GOOGLE_CAPABILITIES,
  GOOGLE_REGISTRATION_DEFAULT_CAPABILITIES,
} from '@nessie/schemas'
import { scopesForCapabilities } from '@nessie/schemas/google-capabilities'

import { resolveStartCapabilities } from '../src/services/comms/oauth-config.js'

/**
 * A Google start never asks Google for a scope the installation's sign-in is
 * not approved for: that would show the person Google's unverified-app
 * warning, Gmail-only people included.
 */
test('a Google start requests only capabilities the operator approved', () => {
  const byDefault = approvedGoogleCapabilitiesFrom(undefined)
  const start = (named: string[] | undefined, approved = byDefault) => resolveStartCapabilities('google', named, approved)
  assert.deepEqual(start(['gmail.read', 'drive.read']), { ok: false, notApproved: true })
  assert.deepEqual(start(['docs.write']), { ok: false, notApproved: true })
  assert.deepEqual(start(['gmail.read', 'calendar.read']), { ok: true, capabilities: ['gmail.read', 'calendar.read'],
    scopes: scopesForCapabilities(['gmail.read', 'calendar.read']) })
  assert.deepEqual(start(undefined), { ok: true, capabilities: [...DEFAULT_GOOGLE_CAPABILITIES],
    scopes: scopesForCapabilities([...DEFAULT_GOOGLE_CAPABILITIES]) })
  const withDrive = approvedGoogleCapabilitiesFrom([...GOOGLE_REGISTRATION_DEFAULT_CAPABILITIES, 'drive.read'])
  assert.deepEqual(start(['gmail.read', 'drive.read'], withDrive), { ok: true, capabilities: ['gmail.read', 'drive.read'],
    scopes: scopesForCapabilities(['gmail.read', 'drive.read']) })
  // An id outside the catalog stays a validation error, not an approval question.
  assert.deepEqual(start(['drive.write'], withDrive), { ok: false })
})
