import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'

import {
  makeApp,
  organizationId,
  type DeviceRow,
  type SignIn,
  userA,
  userB,
} from './device-token-routes-harness.js'

test('an installed recovery key repairs a lost proof response and transfers one physical token', async () => {
  const rows: DeviceRow[] = []
  const recoveryKey = 'installed-recovery-key-that-never-left-the-webview-0123456789'
  const former = makeApp(userA, rows, organizationId, '1')
  const initial = await former.app.inject({
    method: 'POST',
    url: '/api/v1/messaging/devices',
    payload: { platform: 'ios', token: 'lost-response-token', deviceRecoveryKey: recoveryKey },
  })
  assert.equal(initial.statusCode, 201)
  const lostProof = (initial.json() as { data: { ownershipProof?: string } }).data.ownershipProof
  assert.equal(typeof lostProof, 'string')
  const attacker = makeApp(userB, rows, organizationId, '2')
  const denied = await attacker.app.inject({
    method: 'POST',
    url: '/api/v1/messaging/devices',
    payload: { platform: 'ios', token: 'lost-response-token' },
  })
  assert.equal(denied.statusCode, 403)

  const transferred = await attacker.app.inject({
    method: 'POST',
    url: '/api/v1/messaging/devices',
    payload: { platform: 'ios', token: 'lost-response-token', deviceRecoveryKey: recoveryKey },
  })
  assert.equal(transferred.statusCode, 201)
  const recoveredProof = (transferred.json() as { data: { ownershipProof?: string } }).data.ownershipProof
  assert.equal(typeof recoveredProof, 'string')
  assert.notEqual(recoveredProof, lostProof)
  assert.equal(rows.length, 1)
  assert.equal(rows[0]?.userId, userB)

  const stale = await former.app.inject({
    method: 'POST',
    url: '/api/v1/messaging/devices',
    payload: { platform: 'ios', token: 'lost-response-token', deviceRecoveryKey: recoveryKey },
  })
  assert.equal(stale.statusCode, 201)
  assert.equal(rows.length, 1)
  assert.equal(rows[0]?.userId, userB)
  await former.app.close()
  await attacker.app.close()
})

test('only a fresh former owner can bootstrap a legacy inactive installation', async () => {
  const rows: DeviceRow[] = [{
    id: randomUUID(),
    organizationId,
    userId: userA,
    platform: 'ios',
    token: 'legacy-tombstone-token',
    appVersion: null,
    apnsEnvironment: 'sandbox',
    registrationVersion: 3n,
    deviceRecoveryKeyHash: null,
    inactiveAt: new Date(),
    lastSeenAt: new Date(),
    createdAt: new Date(),
  }]
  const recoveryKey = 'new-key-held-by-the-legacy-installation-0123456789'
  const attacker = makeApp(userB, rows, organizationId, '4')
  const attackerResponse = await attacker.app.inject({
    method: 'POST',
    url: '/api/v1/messaging/devices',
    payload: { platform: 'ios', token: 'legacy-tombstone-token', deviceRecoveryKey: recoveryKey },
  })
  assert.equal(attackerResponse.statusCode, 403)

  const staleFormer = makeApp(userA, rows, organizationId, '2')
  const stale = await staleFormer.app.inject({
    method: 'POST',
    url: '/api/v1/messaging/devices',
    payload: { platform: 'ios', token: 'legacy-tombstone-token', deviceRecoveryKey: recoveryKey },
  })
  assert.equal(stale.statusCode, 201)
  assert.ok(rows[0]?.inactiveAt instanceof Date)

  const freshFormer = makeApp(userA, rows, organizationId, '4')
  const restored = await freshFormer.app.inject({
    method: 'POST',
    url: '/api/v1/messaging/devices',
    payload: { platform: 'ios', token: 'legacy-tombstone-token', deviceRecoveryKey: recoveryKey },
  })
  assert.equal(restored.statusCode, 201)
  const proof = (restored.json() as { data: { ownershipProof?: string } }).data.ownershipProof
  assert.equal(typeof proof, 'string')
  assert.equal(rows.length, 1)
  assert.equal(rows[0]?.inactiveAt, null)
  assert.equal(typeof rows[0]?.deviceRecoveryKeyHash, 'string')
  await attacker.app.close()
  await staleFormer.app.close()
  await freshFormer.app.close()
})

// An update that replaces the app's page takes the old recovery key and proof along, and iOS keeps the token.

const lastSeen = new Date('2026-12-20T10:00:00Z')
const later = new Date('2026-12-24T10:00:00Z')
const earlier = new Date('2026-12-01T10:00:00Z')
const otherOrganizationId = '00000000-0000-4000-8000-000000000099'
const newKey = 'key-of-the-updated-app-0123456789-0123456789'

const hashOf = (secret: string): string => createHash('sha256').update(secret).digest('base64url')

const updatedPhone = (over: Partial<DeviceRow> = {}): DeviceRow[] => [{
  id: randomUUID(),
  organizationId,
  userId: userA,
  platform: 'ios',
  token: 'updated-token',
  appVersion: null,
  apnsEnvironment: 'production',
  registrationVersion: 3n,
  deviceRecoveryKeyHash: hashOf('key-that-went-with-the-old-app-0123456789'),
  ownershipProofHash: hashOf('proof-that-went-with-the-old-app-0123456789'),
  inactiveAt: null,
  lastSeenAt: lastSeen,
  createdAt: earlier,
  ...over,
}]

const register = async (
  rows: DeviceRow[], signIn: SignIn | undefined,
  { user = userA, organization = organizationId, version = '4', keys = { deviceRecoveryKey: newKey } }: {
    user?: string; organization?: string; version?: string; keys?: Record<string, string>
  } = {},
) => {
  const { app } = makeApp(user, rows, organization, version, signIn)
  const response = await app.inject({
    method: 'POST', url: '/api/v1/messaging/devices', payload: { platform: 'ios', token: 'updated-token', ...keys },
  })
  await app.close()
  const body = response.json() as { data?: { ownershipProof?: string }; error?: { code: string } }
  return { status: response.statusCode, code: body.error?.code, proof: body.data?.ownershipProof }
}

test('the owner who signed in again gives the updated app a new key, and it moves between accounts again', async () => {
  const rows = updatedPhone()
  const first = await register(rows, { startedAt: later })
  assert.equal(first.status, 201)
  assert.equal(typeof first.proof, 'string')
  assert.equal(rows[0]?.deviceRecoveryKeyHash, hashOf(newKey))
  assert.equal(rows[0]?.ownershipProofHash, hashOf(first.proof ?? ''))

  const moved = await register(rows, { startedAt: later }, { user: userB, version: '5' })
  assert.equal(moved.status, 201)
  assert.equal(rows[0]?.userId, userB)
  assert.equal(rows.length, 1)
})

test('it works in another of their teams, and after they had signed out', async () => {
  for (const over of [{}, { inactiveAt: lastSeen }]) {
    const rows = updatedPhone(over)
    const answer = await register(rows, { startedAt: later }, { organization: otherOrganizationId })
    assert.equal(answer.status, 201)
    assert.equal(rows[0]?.organizationId, otherOrganizationId)
    assert.equal(rows[0]?.inactiveAt, null)
    assert.equal(rows[0]?.deviceRecoveryKeyHash, hashOf(newKey))
  }
})

test('the keys of the old app open nothing once they were replaced', async () => {
  const rows = updatedPhone()
  await register(rows, { startedAt: later })
  for (const keys of [
    { deviceRecoveryKey: 'key-that-went-with-the-old-app-0123456789' },
    { ownershipProof: 'proof-that-went-with-the-old-app-0123456789' },
  ]) {
    const answer = await register(rows, { startedAt: later }, { user: userB, version: '9', keys })
    assert.deepEqual([answer.status, answer.code], [403, 'DEVICE_OWNERSHIP_PROOF_REQUIRED'])
  }
  assert.equal(rows[0]?.userId, userA)
})

test('another person who knows the token replaces nothing, however fresh their sign-in is', async () => {
  for (const over of [{}, { inactiveAt: lastSeen }]) {
    const rows = updatedPhone(over)
    const before = { ...rows[0] }
    const answer = await register(rows, { startedAt: later }, { user: userB })
    assert.deepEqual([answer.status, answer.code], [403, 'DEVICE_OWNERSHIP_PROOF_REQUIRED'])
    assert.deepEqual(rows[0], before)
  }
})

test('a bearer of the owner without a sign-in after the last registration replaces nothing', async () => {
  const signIns: Array<[string, SignIn | undefined]> = [
    ['a session the phone has registered in', { startedAt: earlier }],
    ['a local session, which gets a new id at each switch', { startedAt: later, local: true }],
    ['a session that was ended', { startedAt: later, revokedAt: later }],
    ['a session of somebody else', { startedAt: later, userId: userB }],
    ['no session at all', undefined],
  ]
  for (const [what, signIn] of signIns) {
    const rows = updatedPhone()
    const { deviceRecoveryKeyHash, ownershipProofHash } = rows[0] ?? {}
    // The refresh of an active registration stays allowed, as it always was. The keys stay the phone's.
    const refreshed = await register(rows, signIn)
    assert.deepEqual([refreshed.status, refreshed.proof], [201, undefined], what)
    assert.equal(rows[0]?.deviceRecoveryKeyHash, deviceRecoveryKeyHash, what)
    assert.equal(rows[0]?.ownershipProofHash, ownershipProofHash, what)
    const moved = await register(rows, signIn, { organization: otherOrganizationId, version: '5' })
    assert.equal(moved.status, 403, what)
  }
})

test('one sign-in replaces the key once', async () => {
  const rows = updatedPhone()
  // `register` stamps the row with the time of the test, which is after this sign-in.
  await register(rows, { startedAt: new Date(Date.now() - 60_000) })
  const again = await register(rows, { startedAt: new Date(Date.now() - 60_000) }, {
    version: '5', keys: { deviceRecoveryKey: 'key-somebody-made-with-a-stolen-bearer-0123456789' },
  })
  assert.deepEqual([again.status, again.proof], [201, undefined])
  assert.equal(rows[0]?.deviceRecoveryKeyHash, hashOf(newKey))
})
