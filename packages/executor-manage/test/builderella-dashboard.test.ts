import { test } from 'node:test'
import assert from 'node:assert/strict'
import { currentBuilderella } from '../src/builderella-dashboard.js'

const now = new Date()
const host = { fleetId: 'flt_' + 'b'.repeat(32), publicKey: 'a'.repeat(87) }
const computer = {
  id: 'computer', label: 'Studio', scopeKind: 'private' as const, status: 'online' as const,
  pairingOwnerUserId: 'owner', lastSeenAt: now, ownerPausedAt: null, removedAt: null,
  devPausedAt: null, devPausedUntil: null, builderellaHost: host, builderellaObservedAt: now,
}

test('a fresh local controller belongs to its pairing owner', () => {
  assert.deepEqual(currentBuilderella(computer, 'owner', now), { ...host, executorId: 'computer', label: 'Studio' })
  assert.equal(currentBuilderella(computer, 'other', now), null)
  for (const patch of [{ builderellaHost: null }, { builderellaObservedAt: new Date(0) },
    { ownerPausedAt: now }, { devPausedAt: now }, { removedAt: now }, { lastSeenAt: null },
    { status: 'offline' as const }, { builderellaHost: { ...host, url: 'untrusted' } }]) {
    assert.equal(currentBuilderella({ ...computer, ...patch }, 'owner', now), null)
  }
})
