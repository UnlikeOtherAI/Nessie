import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { caseKey, score } from './score.mjs'

const [directory, phase, inventoryFile, selectionFile] = process.argv.slice(2)
const fixture = join(directory, 'fixture')
const read = name => JSON.parse(readFileSync(join(name.endsWith('-sql.json') ? directory : fixture, name)))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
function pinned(file, digest) {
  const bytes = readFileSync(file)
  assert.equal(hash(bytes), digest, file)
  return JSON.parse(bytes)
}
const plan = read('plan.json')
const snapshot = read(phase + '-sql.json')
const before = phase === 'before' ? snapshot : read('before-sql.json')
assert.equal(snapshot.database, 'private_admission_batch_test')
assert.equal(snapshot.role, 'admission_observer')
assert.equal(snapshot.readOnly, 'on')
assert.equal(snapshot.canWrite, false)
assert.equal(snapshot.pending, 0)
const rows = [plan.calibration, ...plan.rows]
for (const field of ['triggerId', 'threadId', 'dedupeKey']) {
  assert.equal(new Set(rows.map(row => row[field])).size, rows.length)
}
assert.deepEqual(new Set(snapshot.triggers.map(row => row.id)), new Set(rows.map(row => row.triggerId)))
const starts = snapshot.starts ?? []
const deliveries = snapshot.deliveries ?? []
const runs = snapshot.runs ?? []
const admissions = snapshot.admissions ?? []
const jobs = snapshot.jobs ?? []
const signed = phase === 'before' ? [] : readFileSync(join(fixture, 'manual-http-actor.ndjson'), 'utf8')
  .trim().split('\n').map(line => JSON.parse(line))
  .filter(record => phase !== 'calibration' || Date.parse(record.observedAt) <= Date.parse(snapshot.at))
const responses = phase === 'before' ? [] : [read('marker.json')]
if (phase === 'final') responses.push(...read('http.json').responses)
const executed = phase === 'final' ? rows : phase === 'calibration' ? [plan.calibration] : []
assert.equal(signed.length, executed.filter(row => row.entry === '03.01').length)
assert.equal(responses.length, signed.length)
function one(records) {
  assert.equal(records.length, 1)
  return records[0]
}
let expectedRuns = 0
let expectedDeliveries = 0
for (const row of rows) {
  const rule = one(snapshot.triggers.filter(t => t.id === row.triggerId))
  assert.equal(rule.owner, plan.userId)
  assert.equal(rule.agent_id, plan.agentId)
  assert.deepEqual([rule.origin.userId, rule.origin.teamId, rule.origin.organizationId],
    [plan.userId, plan.teamId, plan.organizationId])
  assert.equal(rule.target_thread_id, row.threadId)
  if (phase === 'before' || !row.active) assert.equal(rule.status, row.active ? 'active' : 'paused')
  const fired = executed.includes(row)
  const delivery = deliveries.filter(d => d.trigger_id === row.triggerId)
  const localRuns = runs.filter(r => r.thread_id === row.threadId)
  const localStarts = starts.filter(s => s.thread === row.threadId)
  const manual = row.entry === '03.01'
  const missed = row.entry === '05.07'
  let response
  if (fired && manual) {
    const receipt = one(signed.filter(r => r.triggerId === row.triggerId && r.dedupeKey === row.dedupeKey))
    response = one(responses.filter(r => r.triggerId === row.triggerId && r.requestId === receipt.requestId))
    assert.deepEqual(receipt.actor, { type: 'user', userId: plan.userId, teamId: plan.teamId,
      organizationId: plan.organizationId, uoaSubject: null })
    assert.equal(receipt.authenticatedWith, 'session')
    assert.equal(receipt.status, row.active ? 202 : 409)
    assert.equal(response.status, receipt.status)
    if (!row.active) assert.equal(response.code, 'TRIGGER_UNAVAILABLE')
  }
  assert.equal(delivery.length, Number(fired && row.active))
  expectedDeliveries += delivery.length
  if (delivery.length) {
    const d = one(delivery)
    assert.equal(d.source, manual ? 'manual' : 'scheduler')
    assert.equal(d.launch_revision, one(before.triggers.filter(t => t.id === row.triggerId)).launch_revision)
    assert.equal(d.status, missed ? 'skipped' : 'delivered')
    if (missed) assert.equal(d.reason, 'scheduled_occurrence_missed')
    if (manual) {
      assert.equal(response.deliveryId, d.id)
      assert.equal(d.dedupe_key, ['manual', plan.organizationId, plan.teamId, plan.userId, row.dedupeKey].join(':'))
      assert.equal(d.manual_authority.invokerOrigin.userId, plan.userId)
      assert.equal(d.manual_authority.configuredByUserId, plan.userId)
      assert.equal(d.manual_authority.agentId, plan.agentId)
    } else {
      assert.equal(d.manual_authority, null)
      assert.equal(d.dedupe_key, 'scheduled:' + row.triggerId + ':' + row.nextRunAt)
    }
  }
  const shouldStart = fired && row.active && !missed
  assert.equal(localRuns.length, Number(shouldStart))
  assert.equal(localStarts.length, Number(shouldStart))
  if (!shouldStart) continue
  expectedRuns++
  const run = one(localRuns)
  assert.equal(run.agent_id, plan.agentId)
  assert.equal(run.team, plan.teamId)
  assert.equal(run.status, 'completed')
  assert.equal(run.trigger_delivery_id, delivery[0].id)
  assert.deepEqual(run.actor, manual ? { actorType: 'user', actorId: plan.userId } :
    { actorType: 'agent', actorId: plan.agentId })
  assert.equal(run.effective_user, manual ? null : plan.userId)
  if (manual) assert.equal(response.runId, run.id)
  assert.equal(one(localStarts).run, run.id)
  assert.deepEqual(one(admissions.filter(a => a.run === run.id)), {
    run: run.id, verified: true, nested: null, deliveries: [delivery[0].id],
  })
  assert.equal(one(jobs.filter(j => j.run === run.id)).status, 'done')
}
assert.equal(deliveries.length, expectedDeliveries)
for (const group of [runs, admissions, starts, jobs]) assert.equal(group.length, expectedRuns)
if (phase === 'final') {
  const http = read('http.json')
  const requestIds = new Set(signed.filter(r => r.triggerId !== plan.calibration.triggerId).map(r => r.serverRequestId))
  assert.equal(requestIds.size, 50)
  const pending = new Set()
  let peak = 0
  for (const event of http.events) {
    assert.ok(requestIds.has(event.request))
    if (event.phase === 'request') { assert.ok(!pending.has(event.request)); pending.add(event.request) }
    else { assert.equal(event.phase, 'response'); assert.ok(pending.delete(event.request)) }
    peak = Math.max(peak, pending.size)
  }
  assert.equal(http.events.length, 2 * requestIds.size)
  assert.equal(pending.size, 0)
  assert.equal(peak, http.peak)
  const inventory = pinned(inventoryFile, 'b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1')
  const selection = pinned(selectionFile, '84ea8e789b4e1417796b25a44fc24bfb67782dd75da7687f411fda61bf1ed25c')
  assert.equal(inventory.sourceRevision, plan.product)
  assert.equal(inventory.cases.length, 1304)
  const entries = new Set(plan.rows.map(row => row.entry))
  const cases = inventory.cases.filter(row => entries.has(row.entry) && row.principalMode === 'private-owner' &&
    row.stage === 'admission' && row.transport === (row.entry === '03.01' ? 'http' : 'scheduler'))
  assert.equal(cases.length, 9)
  const reserved = new Set(selection.cases.map(row => JSON.stringify(row.key)))
  assert.ok(cases.every(row => !reserved.has(caseKey(row))))
  // These captures have no second independent invoke comparator. Submit only
  // the inventory keys, leaving the four missing comparison arms open.
  const strict = score(inventory, { build: plan.product, cases }, [])
  assert.equal(strict.verdict, 'OPEN')
  assert.ok(strict.results.every(row => row.verdict === 'OPEN'))
  console.log(JSON.stringify({ product: plan.product, peakHttp: peak, distinctHttpTasks: requestIds.size,
    tasks: plan.rows.length, startsExcludingCalibration: starts.length - 1,
    skipped: deliveries.filter(d => d.status === 'skipped').length,
    pausedWithoutDelivery: plan.rows.filter(r => !r.active).length, results: strict.results }, null, 2))
}
