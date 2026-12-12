import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { gunzipSync } from 'node:zlib'
import { calibrationReceipt, confirmPositive, inspectArm, readEvidence } from './member-page-boundaries.mjs'
import { score } from './score.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const args = process.argv.slice(2)
const candidate = args[0] === '--candidate'
const prospective = candidate || args[0] === '--qualify'
if (prospective) args.shift()
const reference = '306835dc1b3dde6e9c6f98a96f9c1f415e5934d4'
const rawInputs = () => {
  if (candidate) {
    assert.equal(args.length, 5, 'Expected revision, inventory, digest, raw directory and export directory')
    const [revision, inventoryFile, digest, directory, exportDirectory] = args
    assert.match(revision, /^[a-f0-9]{40}$/)
    const inventory = readFileSync(inventoryFile)
    assert.equal(sha(inventory), digest)
    return { revision, inventory, exportDirectory, read(name) {
      assert.equal(basename(name), name)
      return readFileSync(join(directory, name), 'utf8')
    } }
  }
  assert.ok(args.length === 2 || args.length === 3, 'Expected archive, digest and optional export directory')
  const [archivePath, archiveDigest, exportDirectory] = args
  const archive = readFileSync(archivePath)
  assert.equal(sha(archive), archiveDigest, 'raw archive hash')
  const files = JSON.parse(gunzipSync(archive))
  const inventory = execFileSync('tar', ['-xOf', 'docs/testing/agent-permissions/306835dc-75-score-inputs.tar.gz',
    'fresh-replay/inventory.json'], { maxBuffer: 16 * 1024 * 1024 })
  assert.equal(sha(inventory), 'b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1')
  return { revision: reference, inventory, archiveDigest, exportDirectory, read: name => files[name] }
}
const { revision, inventory, archiveDigest, exportDirectory, read } = rawInputs()
const json = name => JSON.parse(read(name + '.json'))
const one = (rows, pred) => {
  const found = rows.filter(pred)
  assert.equal(found.length, 1, 'expected one matching boundary')
  return found[0]
}
const census = JSON.parse(inventory)
assert.equal(census.sourceRevision, revision)
const plan = json('plan')
const key = { entry: '09.05', transport: 'agent-tool', principalMode: 'exact-space-authorized-member',
  operation: 'retain-page-version-and-placement', stage: 'read', audience: 'exact-space-scoped-context' }
assert.deepEqual(plan.key, key)
assert.equal(plan.product, revision)
if (candidate) assert.equal(plan.fixture, revision)
assert.equal(plan.cases.length, 50)
const unique = values => assert.equal(new Set(values).size, values.length)
for (const field of ['organizationId', 'page', 'space', 'version', 'marker']) unique(plan.cases.map(c => c[field]))
unique(plan.cases.flatMap(c => [c.userId,c.control]))
unique(plan.cases.flatMap(c => Object.values(c.lanes).flatMap(l => Object.values(l.attempts))))
const historical = archiveDigest === 'e89936541226df839215769a3d3bcfd0db7aeeaeadd3127436569cee990dd248'
if (historical) assert.ok(!prospective && !exportDirectory, 'late calibration cannot qualify an export')
const arms = historical ? ['allow', 'deny', 'control'] : ['calibration', 'allow', 'deny', 'control']
const evidence = readEvidence(read, arms)
const windows = Object.fromEntries(arms.map(arm => [arm, []]))
if (!historical) assert.deepEqual(json('calibration-ready').receipt, calibrationReceipt(plan, evidence))
const { times, gates, physical } = evidence
const total = arms.length * plan.cases.length
assert.deepEqual([gates.length, physical.length, times.length], [total, total, 2 * total])
if (!historical) {
  const pageReads = evidence.http.filter(h => h.operation === 'page-read')
  const signed = pageReads.filter(h => h.authenticatedWith === 'session')
  const apiAttempts = plan.cases.flatMap(c => arms.map(arm => c.lanes[arm].attempts.api))
  assert.deepEqual(signed.map(h => h.attempt).sort(), apiAttempts.sort(), 'unexpected signed Knowledge read')
  const anonymous = pageReads.filter(h => h.authenticatedWith !== 'session')
  assert.ok(anonymous.every(h => h.status === 401 && !h.attempt))
}
const observedRequestIds = []
const widths = {}
for (const arm of arms) {
  const attempts = new Set(plan.cases.map(c => c.lanes[arm].attempts.api))
  const events = times.filter(e => attempts.has(e.attempt)).sort((a,b) => a.at - b.at)
  const active = new Set()
  let peak = 0
  for (const e of events) {
    if (e.event === 'request') active.add(e.actor)
    else assert.ok(active.delete(e.actor))
    peak = Math.max(peak, active.size)
  }
  assert.equal(active.size, 0)
  widths[arm] = peak
}
const dispositions = []
const severity = { PASS: 0, OPEN: 1, FAIL: 2 }
let representative
let inventoryResult
const selected = one(census.cases, c => Object.entries(key).every(([field,value]) => c[field] === value))
for (const c of plan.cases) {
  const { row } = c
  for (const [field, value] of Object.entries(key)) assert.equal(row[field], value)
  const observations = {}
  for (const arm of historical ? ['control', 'allow', 'deny'] : arms) {
    const result = inspectArm(c, arm, evidence)
    const { signed, b, gate, tuple, apiReturned, toolReturned, positive, absent, forbiddenApi } = result
    observedRequestIds.push(b.requestId, signed.requestId)
    if (!historical) {
      const timestamps = result.observed.map(Date.parse)
      assert.ok(timestamps.every(Number.isFinite), 'missing boundary time')
      windows[arm].push(...timestamps)
    }
    if (arm === 'control' || arm === 'calibration') {
      const control = confirmPositive(result)
      if (!historical && arm === 'control') continue
      for (const [role, calibration] of Object.entries(control)) {
        const observer = row.observers[role]
        assert.equal(sha(calibration), plan.observers[observer].calibrationDigest)
        observations[role] = { build: plan.product, observer, calibration, records: [] }
      }
      continue
    }
    const facts = { apiDecision: { decision: signed.status === 200 ? 'allow' : 'deny', signal: 'HTTP ' + signed.status },
      apiEffect: { results: apiReturned ? [tuple] : [], forbidden: positive ? [] : forbiddenApi },
      agentDecision: { decision: gate.decision, signal: gate.decision },
      agentEffect: { results: toolReturned ? [tuple] : [], forbidden: !positive && !absent ? ['unexpected read output'] : [] },
      start: { ...key, executionIds: b.after.starts.filter(e => !b.prior.starts.some(p => p.seq === e.seq)).map(e => e.run) },
      admission: { executions: b.after.admissions.filter(e => !b.prior.admissions.some(p => p.run === e.run)) } }
    for (const [role, observed] of Object.entries(facts)) {
      const api = role.startsWith('api')
      const attempt = api ? signed.attempt : b.id
      observations[role].records.push({ receiptId: attempt + '/' + role, attempt, requestId: api ? signed.requestId : b.requestId,
        team: api ? signed.actor.teamId : b.team, principal: api ? signed.actor.userId : gate.resolvedReader.userId,
        operation: key.operation, fixtureRevision: b.prior.placement.version, target: api ? signed.pageId : b.input.pageId,
        grantRevision: b.prior.placement.member ? 'direct' : 'withdrawn', taskScope: b.thread, ...observed })
    }
  }
  const scorePlan = { build: plan.product, observers: plan.observers, cases: [row] }
  const captures = Object.values(observations)
  const result = score({ sourceRevision: plan.product, unclassified: [], cases: [selected] }, scorePlan, captures)
  if (!representative || severity[result.verdict] > severity[representative.verdict]) {
    const full = score(census, scorePlan, captures)
    inventoryResult = { key: full.results[0], verdict: full.verdict, missing: full.missing.length,
      unclassified: full.unclassified.length, extra: full.extra, gaps: full.gaps,
      sha256: sha(JSON.stringify(full, null, 2) + '\n') }
    representative = { scorePlan, captures, verdict: result.verdict }
  }
  dispositions.push(result.verdict)
}
unique(observedRequestIds)
assert.equal(observedRequestIds.length, 2 * total)
const verdict = dispositions.includes('FAIL') ? 'FAIL' : dispositions.includes('OPEN') ? 'OPEN' : 'PASS'
let chronology
if (!historical) {
  const ready = json('calibration-ready')
  const released = Date.parse(ready.verifiedAt)
  const firstMeasured = Math.min(...times.filter(e => plan.cases.some(c => c.lanes.allow.attempts.api === e.attempt)).map(e => e.at))
  assert.ok(ready.verifiedTick < firstMeasured, 'measured HTTP before calibration release')
  assert.ok(Math.max(...windows.calibration) <= released && released <= Math.min(...windows.allow),
    'all calibration observers must finish before the first measured request')
  for (const [earlier, later] of [['allow', 'deny'], ['deny', 'control']]) {
    assert.ok(Math.max(...windows[earlier]) < Math.min(...windows[later]), 'overlapping ' + earlier + ' and ' + later)
  }
  chronology = { verifiedAt: ready.verifiedAt, intervals: Object.fromEntries(arms.map(arm => [arm, {
    first: new Date(Math.min(...windows[arm])).toISOString(),
    last: new Date(Math.max(...windows[arm])).toISOString(),
  }])) }
}
if ((candidate || verdict === 'PASS') && exportDirectory) {
  const { scorePlan, captures } = representative
  mkdirSync(exportDirectory)
  const save = (file, value) => {
    const bytes = JSON.stringify(value, null, 2) + '\n'
    writeFileSync(join(exportDirectory, file), bytes, { flag: 'wx' })
    return { file, sha256: sha(bytes) }
  }
  save('plan.json', scorePlan)
  save('index.json', { files: captures.map(capture => save(capture.observer + '.json', capture)) })
}
console.log(JSON.stringify({ product: plan.product, fixture: plan.fixture, key, widths, chronology, dispositions, inventoryResult,
  countedKeys: verdict === 'PASS' ? 1 : 0 }, null, 2))
process.exitCode = { PASS: 0, FAIL: 1, OPEN: 2 }[verdict]
