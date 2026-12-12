import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

const { tree, peaks, httpEvents, workerPeak, rows, database } = JSON.parse(gunzipSync(readFileSync(process.argv[2])))
assert.equal(tree, '769a489c5874caf14840c94df25a39d730612c44')
assert.equal(rows.length, 52)
assert.equal(database.readOnly, 'on')
assert.equal(database.database, 'space_search_acceptance_test')
const stored = new Map(database.rows.map(row => [row.run, row]))
assert.equal(database.rows.length, rows.length)
assert.equal(stored.size, rows.length)
for (const field of ['userId', 'teamId', 'space', 'runId', 'thread', 'trigger', 'page', 'marker']) {
  assert.equal(new Set(rows.map(row => row[field])).size, rows.length, field)
}
const requests = new Set()
for (const row of rows) {
  const signer = { userId: row.userId, teamId: row.teamId, auth: 'session' }
  assert.deepEqual(row.signer, signer)
  assert.equal(row.reply.content, row.marker)
  assert.equal(row.reply.role, 'assistant')
  assert.equal(row.reply.agentId, row.agent)
  assert.deepEqual(row.reply.basisScopes, [{ scopeType: 'space', scopeId: row.space }])
  const observed = stored.get(row.runId)
  assert.deepEqual([observed.reply, observed.content, observed.thread, observed.agent],
    [row.reply.id, row.marker, row.thread, row.agent])
  assert.deepEqual(observed.basis, row.reply.basisScopes)
  assert.deepEqual([observed.control, observed.control_text, observed.owner, observed.control_has_no_basis],
    [row.control.id, row.control.content, row.userId, true])
  assert.equal(row.grant.userId, row.userId)
  assert.equal(row.grant.spaceId, row.space)
  assert.equal(row.write.messageId, row.reply.id)
  assert.equal(row.write.runId, row.runId)
  assert.equal(row.write.viewer.userId, row.userId)
  assert.equal(row.write.viewer.teamId, row.teamId)
  assert.deepEqual(Object.keys(row.reads).sort(), ['channel', 'channelControl', 'direct', 'global', 'globalControl', 'listing'])
  for (const [route, read] of Object.entries(row.reads)) {
    const target = route.endsWith('Control') ? row.control : row.reply
    assert.equal(read.id, target.id, route)
    assert.equal(read.text, target.content, route)
    assert.equal(read.status, 200)
    assert.deepEqual(read.signedEvidence, signer)
    assert.ok(read.requestId && !requests.has(read.requestId))
    requests.add(read.requestId)
    if (route !== 'direct' && route !== 'listing') assert.deepEqual(read.searchGate, {
      kind: 'search', requestId: read.requestId, userId: row.userId, teamId: row.teamId, actorId: row.userId,
    })
  }
}
const pending = new Set()
const measured = {}
const ownerIds = rows.map(row => row.userId)
const activeByOwner = new Map()
const ownerPeaks = {}
for (const [phase, key, event] of httpEvents) {
  // The HTTP observer prefixes each request ID with its fixture owner's UUID.
  const owner = ownerIds.find(id => key.startsWith(id))
  assert.ok(owner)
  if (event === 'request') {
    assert.ok(!pending.has(key))
    pending.add(key)
    activeByOwner.set(owner, (activeByOwner.get(owner) ?? 0) + 1)
  } else {
    assert.equal(event, 'response')
    assert.ok(pending.delete(key))
    const active = activeByOwner.get(owner)
    assert.ok(active > 0)
    if (active === 1) activeByOwner.delete(owner)
    else activeByOwner.set(owner, active - 1)
  }
  measured[phase] = Math.max(measured[phase] ?? 0, pending.size)
  ownerPeaks[phase] = Math.max(ownerPeaks[phase] ?? 0, activeByOwner.size)
}
assert.equal(pending.size, 0)
assert.equal(activeByOwner.size, 0)
assert.deepEqual(peaks, measured)
assert.deepEqual(Object.keys(ownerPeaks).sort(),
  ['channel', 'channelControl', 'direct', 'fire', 'global', 'globalControl', 'listing', 'page'])
for (const peak of Object.values(ownerPeaks)) assert.equal(peak, rows.length)
const workerEvents = rows.flatMap(row => [[row.workerStart, 1], [row.workerEnd, -1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
let running = 0
let maxRunning = 0
for (const [, delta] of workerEvents) maxRunning = Math.max(maxRunning, running += delta)
assert.equal(maxRunning, workerPeak)
assert.ok(Math.max(...rows.map(r => r.admittedAt)) <= Math.min(...rows.map(r => r.workerStart)))
const waits = rows.map(row => row.workerStart - row.admittedAt).sort((a, b) => a - b)
console.log(JSON.stringify({ tree, owners: rows.length, readRequests: requests.size, peaks, ownerPeaks, workerPeak,
  admittedBeforeFirstClaim: rows.length, admissionToHandlerMs: { min: waits[0], median: (waits[25] + waits[26]) / 2, max: waits.at(-1) },
  firstClickToLastHandlerMs: Math.max(...rows.map(r => r.workerEnd)) - Math.min(...rows.map(r => r.clickAt)) }, null, 2))
