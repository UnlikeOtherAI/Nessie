import assert from 'node:assert/strict'
import test from 'node:test'

import { approvedGoogleCapabilitiesFrom } from '@nessie/schemas'

import { builtinAppsNotEnabled } from '../src/apps/app-builtin-integration.js'

const apps = [
  { id: 'gmail', integration: 'google-workspace' as const, googleCapabilities: ['gmail.read', 'gmail.compose'] as const },
  { id: 'drive', integration: 'google-workspace' as const, googleCapabilities: ['drive.read'] as const },
  { id: 'docs', integration: 'google-workspace' as const, googleCapabilities: ['docs.read', 'docs.write'] as const },
  { id: 'outlook', integration: 'microsoft-365' as const },
]

test('a Google row is not enabled when the operator approved none of its capabilities', () => {
  assert.deepEqual([...builtinAppsNotEnabled(apps, approvedGoogleCapabilitiesFrom(undefined))], ['drive', 'docs'])
  // One approved permission is enough for the row to connect; the picker shows the rest as not available yet.
  assert.deepEqual(
    [...builtinAppsNotEnabled(apps, approvedGoogleCapabilitiesFrom(['gmail.read', 'docs.read']))],
    ['drive'],
  )
  // A row that names no Google capability is never held back by Google's approvals.
  assert.equal(builtinAppsNotEnabled(apps, new Set()).has('outlook'), false)
})
