import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { decryptExecutorCommandJson, encryptExecutorCommandJson, executorCommandDigest } from '../src/executor-command-codec.js'
import { receiveT3SessionList } from '../src/t3-local-sessions.js'

const secret = 'session-test-secret'
const now = new Date()
const key = randomUUID()
const ownerId = randomUUID()
const executorId = randomUUID()
const snapshot = { environmentId: randomUUID(), more: false, rows: [
  { id: 'thread', title: 'Private title', running: true, updatedAt: now.toISOString() },
] }
const report = { key, digest: executorCommandDigest(snapshot), snapshot }
const machine: Parameters<typeof receiveT3SessionList>[1] = {
  id: executorId, pairingOwnerUserId: ownerId, scopeKind: 'private', organizationId: randomUUID(),
  status: 'online', devSettings: {}, ownerPausedAt: null, devPausedAt: null, devPausedUntil: null,
  t3SessionFeed: { executorId, ownerId, teamId: randomUUID(), digest: null, key,
    requestedUntil: new Date(+now + 60_000), ciphertext: null, snapshotRefreshedAt: null,
    organizeId: null, organizeExpiresAt: null, organizeRequest: null, organizeResult: null },
  builderellaObservedAt: null, t3LocalBridgeObservedAt: null, t3LocalBridgeEnvironmentId: null,
  t3ConnectObservedAt: null, t3ConnectHost: null,
  activeConnectionEpoch: 1n, lastSeenAt: now, removedAt: null, machinePublicKey: 'fixture',
  monitorObservedAt: null, monitorRequestedUntil: null,
}

test('session reports need a live opt-in and only update the encrypted list when the content changes', async () => {
  const writes: { digest: string | null; ciphertext: string | null }[] = []
  const tx = {
    executor: { findFirst: async () => ({ id: machine.id }) },
    team: { findFirst: async () => ({ externalTeamId: null }) },
    executorT3SessionFeed: { update: async ({ data }: { data: typeof writes[number] }) => writes.push(data) },
  } as unknown as Parameters<typeof receiveT3SessionList>[0]
  const receive = (overrides: Partial<typeof machine>, allowed = true, value: typeof report | null = report) =>
    receiveT3SessionList(tx, { ...machine, ...overrides }, allowed, value ?? undefined, now, now, secret)
  assert.equal(await receive({ t3SessionFeed: null }), undefined)
  assert.equal(await receive({ scopeKind: 'organization' }), undefined)
  assert.equal(await receive({ pairingOwnerUserId: randomUUID() }), undefined)
  assert.equal(await receive({ devPausedAt: now }), undefined)
  assert.equal(await receive({ devSettings: { sessions: { enabled: false, hours: null } } }), undefined)
  assert.deepEqual(await receive({ t3ConnectObservedAt: now }), { key })
  assert.equal(await receive({ t3SessionFeed: { ...machine.t3SessionFeed!, requestedUntil: now } }), undefined)
  assert.deepEqual(await receive({}, true, { ...report, key: randomUUID() }), { key })
  assert.deepEqual(await receive({}, true, { ...report, digest: 'bad' }), { key })
  assert.equal(writes.length, 0)
  assert.deepEqual(await receive({}), { key, digest: report.digest })
  const ciphertext = writes[0]?.ciphertext
  assert.ok(ciphertext && !ciphertext.includes('Private title'))
  assert.deepEqual(decryptExecutorCommandJson(secret, ciphertext), { key, snapshot })
  const saved = { t3SessionFeed: { ...machine.t3SessionFeed!, digest: report.digest, ciphertext,
    snapshotRefreshedAt: now } }
  assert.deepEqual(await receive(saved), { key, digest: report.digest })
  assert.equal(writes.length, 1)
  assert.equal(await receive(saved, false), undefined)
  assert.deepEqual(await receive(saved, true, null), { key, digest: report.digest })
  assert.deepEqual(writes.slice(1), [{ digest: null, ciphertext: null, snapshotRefreshedAt: null }])
})

test('an expired command clears the entire queue slot before another heartbeat can deliver it', async () => {
  const writes: unknown[] = []
  const tx = {
    executor: { findFirst: async () => ({ id: machine.id }) },
    team: { findFirst: async () => ({ externalTeamId: null }) },
    executorT3SessionFeed: { update: async ({ data }: { data: unknown }) => writes.push(data) },
  } as unknown as Parameters<typeof receiveT3SessionList>[0]
  const t3SessionFeed = { ...machine.t3SessionFeed!, digest: report.digest, organizeId: randomUUID(),
    snapshotRefreshedAt: now, organizeExpiresAt: now, organizeRequest: 'sealed', organizeResult: 'sealed' }
  const response = await receiveT3SessionList(tx, { ...machine, t3SessionFeed }, true, report, now, now, secret)
  assert.deepEqual(response, { key, digest: report.digest })
  assert.deepEqual(writes, [{ organizeId: null, organizeExpiresAt: null, organizeRequest: null, organizeResult: null }])
})

test('a snapshot taken before an accepted action cannot overwrite its confirmed state', async () => {
  const observed = { ...snapshot, observedAt: now.toISOString(), rows: [{ ...snapshot.rows[0]!, pinned: false }] }
  const earlier = { ...snapshot, observedAt: new Date(+now - 1000).toISOString(),
    rows: [{ ...snapshot.rows[0]!, pinned: true }] }
  const digest = executorCommandDigest(observed)
  const t3SessionFeed = { ...machine.t3SessionFeed!, digest, snapshotRefreshedAt: now,
    ciphertext: encryptExecutorCommandJson(secret, { key, snapshot: observed }) }
  const tx = {
    executor: { findFirst: async () => ({ id: machine.id }) },
    team: { findFirst: async () => ({ externalTeamId: null }) },
  } as unknown as Parameters<typeof receiveT3SessionList>[0]
  assert.deepEqual(await receiveT3SessionList(tx, { ...machine, t3SessionFeed }, true,
    { key, digest: executorCommandDigest(earlier), snapshot: earlier }, now, now, secret), { key, digest })
})
