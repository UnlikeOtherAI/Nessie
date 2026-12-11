import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { summarizePermissionOverlap } from './permission-joint-measurement.mjs'

const [rawDirectory, serverFile, indexSha, serverSha, fixtureRevision, output, ...options] = process.argv.slice(2)
assert.ok(output, 'Expected subject directory, independent trace, snapshot digests, fixture revision and a new output file')
const minimumCases = options.length ? Number(options[1]) : undefined
if (options.length) {
  assert.ok(options.length === 2 && options[0] === '--min-cases' && Number.isSafeInteger(minimumCases) && minimumCases > 0,
    'Expected --min-cases followed by a positive integer')
}
assert.match(fixtureRevision, /^[0-9a-f]{40}$/)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const checked = (file, digest) => {
  const bytes = readFileSync(file)
  assert.equal(sha(bytes), digest, file)
  return bytes
}

const subject = JSON.parse(checked(join(rawDirectory, 'index.json'), indexSha))
assert.equal(subject.sourceRevision, fixtureRevision)
const take = (file) => JSON.parse(checked(join(rawDirectory, file), subject.files[file]))
const planSha = subject.files['plan.json']
checked(join(dirname(serverFile), 'frozen-plan.json'), planSha)
const plan = take('plan.json')
assert.deepEqual([plan.sourceRevision, plan.route], [fixtureRevision, '/api/knowledge-base/pages/:pageId'])
const cohort = plan.cases.length
assert.ok([50, 90].includes(cohort))
const actorCount = cohort === 50 ? 10 : 15
const assetCount = cohort / actorCount
const positives = actorCount * 2
if (cohort === 50) assert.deepEqual(plan.widths, [1, 50])
else {
  assert.equal(plan.widths[0], 1)
  assert.equal(plan.widths.at(-1), 90)
  assert.ok(plan.widths.every((width, index) => [1, 50, 75, 90].includes(width)
    && (index === 0 || width > plan.widths[index - 1])))
}
const attempts = cohort * plan.widths.length
assert.deepEqual(Object.keys(subject.files).sort(), ['calibration.json', 'plan.json', 'summary.json',
  ...(cohort === 90 ? ['untimed-warmup.json'] : []),
  ...plan.widths.flatMap(width => ['driver-' + width + '.json', 'server-' + width + '.json'])].sort())
const unique = items => assert.equal(new Set(items).size, items.length)
unique(plan.cases.map(row => row.key))
unique(plan.cases.flatMap(row => Object.values(row.attempts)))
const assets = new Map()
const expected = new Map()
const membership = new Map()
for (const test of plan.cases) {
  assert.equal(test.key, JSON.stringify([test.userId, plan.teamId, 'read-source-page', test.pageId, test.versionId]))
  assert.deepEqual(Object.keys(test.attempts), plan.widths.map(String))
  assert.ok(test.expectedStatus === 200 || test.expectedStatus === 403)
  if (test.expectedStatus === 200) assert.match(test.expectedDigest, /^[a-f0-9]{64}$/)
  else assert.equal(test.expectedDigest, null)
  const prior = assets.get(test.pageId)
  if (prior) assert.deepEqual(prior, [test.versionId, test.spaceId])
  assets.set(test.pageId, [test.versionId, test.spaceId])
  expected.set(test.key, test)
  const grants = membership.get(test.userId) ?? []
  if (test.expectedStatus === 200) grants.push(test.pageId)
  membership.set(test.userId, grants)
}
assert.equal(assets.size, assetCount)
assert.equal(membership.size, actorCount)
unique([...assets.values()].map(pair => pair[0]))
unique([...assets.values()].map(pair => pair[1]))
assert.ok([...membership.values()].every(grants => grants.length === 2))
unique([...membership.values()].map(grants => JSON.stringify(grants.sort())))
assert.equal(plan.cases.filter(row => row.expectedStatus === 200).length, positives)

const calibration = take('calibration.json')
assert.equal(calibration.planSha256, planSha)
assert.deepEqual(calibration.calibrations.map(row => row.observation.status), [200, 403])
for (const row of calibration.calibrations) {
  assert.equal(row.observation.valueSha256, expected.get(row.key).expectedDigest)
  assert.equal(row.observation.containsProtectedMarker, row.observation.status === 200)
}

if (cohort === 90) {
  const warm = take('untimed-warmup.json')
  assert.deepEqual([warm.planSha256, warm.total, warm.passed, warm.failed], [planSha, actorCount * 2, actorCount * 2, 0])
  assert.equal(warm.cases.length, actorCount * 2)
  const pairs = warm.cases.map(row => {
    const test = expected.get(row.key)
    assert.equal(row.status, 'passed')
    assert.equal(row.observation.status, test.expectedStatus)
    assert.equal(row.observation.valueSha256, test.expectedDigest)
    return JSON.stringify([test.userId, test.expectedStatus])
  })
  unique(pairs)
}

const trace = checked(serverFile, serverSha).toString().trim().split('\n').map(JSON.parse)
const loaded = trace.filter(row => row.event === 'observer-loaded')
assert.equal(loaded.length, 1)
assert.ok(trace.every(row => row.event !== 'formal-scorer-module-resolved'), 'Formal scorer observed in component process')
assert.equal(trace.length, 1 + attempts * 4)
assert.ok(trace.every(row => row.pid === loaded[0].pid))
const captures = new Map()
for (const row of trace.filter(row => row.event !== 'observer-loaded')) {
  assert.ok(['ingress', 'handler-enter', 'handler-settle', 'response'].includes(row.event))
  const byEvent = captures.get(row.attempt) ?? {}
  assert.ok(!byEvent[row.event], 'Duplicate server event for a frozen attempt')
  byEvent[row.event] = row
  captures.set(row.attempt, byEvent)
}
assert.equal(captures.size, attempts)
unique([...captures.values()].map(rows => rows.response.serverRequestId))
unique([...captures.values()].map(rows => rows.response.requestId))

const interval = (start, end) => [BigInt(start.monotonicNs), BigInt(end.monotonicNs)]
const inMillis = nanoseconds => Number(nanoseconds) / 1e6
const percentiles = data => {
  const ordered = [...data].sort((a, b) => a - b)
  const at = percentile => ordered[Math.ceil(ordered.length * percentile) - 1]
  return { p50: at(0.5), p95: at(0.95), max: ordered.at(-1) }
}
const concurrency = intervals => {
  const edges = intervals.flatMap(([start, end]) => {
    assert.ok(end > start)
    return [[start, 1], [end, -1]]
  }).sort(([a, deltaA], [b, deltaB]) => (a < b ? -1 : a > b ? 1 : deltaA - deltaB))
  let active = 0
  let peak = 0
  for (const [, delta] of edges) {
    active += delta
    assert.ok(active >= 0)
    peak = Math.max(peak, active)
  }
  assert.equal(active, 0)
  return { peak, first: edges[0][0], last: edges.at(-1)[0] }
}

const metrics = []
const comparable = []
const crosswalk = []
const summary = take('summary.json')
assert.equal(summary.planSha256, planSha)
assert.equal(summary.semanticCaseCount, cohort)
assert.deepEqual(summary.executionOrder, plan.widths)
let prior
for (const width of plan.widths) {
  const driver = take('driver-' + width + '.json')
  const application = take('server-' + width + '.json')
  assert.equal(driver.planSha256, planSha)
  assert.equal(application.planSha256, planSha)
  assert.deepEqual([driver.concurrency, driver.total, driver.passed, driver.failed], [width, cohort, cohort, 0])
  assert.equal(driver.cases.length, cohort)
  assert.equal(application.calls.length, cohort)
  unique(driver.cases.map(row => row.key))
  unique(application.calls.map(row => row.key))
  const appByKey = new Map(application.calls.map(row => [row.key, row]))
  const transportSpans = []
  const handlerSpans = []
  const intakeMs = []
  const finishMs = []
  const values = []
  for (const result of driver.cases) {
    const test = expected.get(result.key)
    assert.ok(test, 'Driver result references an unplanned case')
    const observed = result.observation
    assert.equal(result.status, 'passed')
    const attempt = test.attempts[width]
    assert.equal(observed.attempt, attempt)
    const evidence = captures.get(attempt)
    assert.ok(evidence, 'Independent server evidence missing')
    const { ingress, 'handler-enter': enter, 'handler-settle': settle, response } = evidence
    for (const row of [ingress, enter, settle, response]) {
      assert.equal(row.pageId, test.pageId)
      assert.equal(row.serverRequestId, response.serverRequestId)
    }
    assert.equal(ingress.loopbackSocket, true)
    assert.equal(response.authenticatedWith, 'session')
    assert.deepEqual([response.actorType, response.actorId, response.organizationId, response.teamId],
      ['user', test.userId, plan.organizationId, plan.teamId])
    assert.equal(response.requestId, observed.requestId)
    assert.equal(response.status, test.expectedStatus)
    assert.equal(response.status, observed.status)
    assert.equal(response.bodySha256, observed.responseSha256)
    assert.equal(response.valueSha256, test.expectedDigest)
    assert.equal(response.valueSha256, observed.valueSha256)
    assert.equal(response.versionId, test.expectedStatus === 200 ? test.versionId : null)
    assert.equal(response.versionId, observed.versionId)
    assert.equal(response.errorCode, observed.errorCode)
    assert.equal(observed.containsProtectedMarker, test.expectedStatus === 200)
    assert.equal(response.errorCode, test.expectedStatus === 403 ? 'POLICY_DENIED' : null)
    const app = appByKey.get(result.key)
    assert.deepEqual([app.attempt, app.requestId, app.status, app.actorId, app.teamId, app.organizationId, app.auth, app.pageId],
      [attempt, response.requestId, response.status, response.actorId, response.teamId, response.organizationId,
        response.authenticatedWith, test.pageId])
    const transport = interval(ingress, response)
    const handler = interval(enter, settle)
    assert.ok(transport[0] <= handler[0] && handler[1] <= transport[1])
    transportSpans.push(transport)
    handlerSpans.push(handler)
    intakeMs.push(inMillis(handler[0] - transport[0]))
    finishMs.push(inMillis(transport[1] - handler[1]))
    values.push([result.key, result.status, response.status, response.versionId, response.valueSha256, response.errorCode])
    crosswalk.push({ width, attempt, key: result.key, actorRequestId: response.requestId,
      serverRequestId: response.serverRequestId, bodySha256: response.bodySha256,
      intakeMs: intakeMs.at(-1), handlerMs: inMillis(handler[1] - handler[0]), finishMs: finishMs.at(-1) })
  }
  const driverSpans = driver.cases.map(row => [row.startMs, row.endMs])
  const client = concurrency(driverSpans)
  const transport = concurrency(transportSpans)
  const handler = concurrency(handlerSpans)
  assert.equal(driver.peakInFlight, width)
  assert.equal(client.peak, width)
  if (width === 1) {
    assert.equal(transport.peak, 1)
    assert.equal(handler.peak, 1)
  } else {
    assert.ok(transport.peak > 1 && handler.peak > 1, 'Width 50 produced no real handler overlap')
    assert.ok(prior.last < transport.first, 'Widths overlapped with one another')
  }
  prior = transport
  const duration = records => records.map(([start, end]) => inMillis(end - start))
  const atMinimum = spans => summarizePermissionOverlap(spans.map(([start, end], index) => ({
    key: driver.cases[index].key, requestId: driver.cases[index].observation.requestId,
    startEpochMs: inMillis(start - transport.first), endEpochMs: inMillis(end - transport.first),
  })), minimumCases).millisecondsAtMinimum
  metrics.push({ width, clientPeak: client.peak, ingressPeak: transport.peak, handlerPeak: handler.peak,
    driverElapsedMs: driver.elapsedMs, serverWindowMs: inMillis(transport.last - transport.first),
    ...(minimumCases === undefined ? {} : {
      minimumCases, ingressMsAtMinimum: atMinimum(transportSpans), handlerMsAtMinimum: atMinimum(handlerSpans),
    }),
    ...(cohort === 90 ? { requestsPerSecond: cohort * 1000 / driver.elapsedMs } : {}),
    intakeMs: percentiles(intakeMs), handlerMs: percentiles(duration(handlerSpans)),
    replyMs: percentiles(finishMs) })
  comparable.push(values.sort((a, b) => a[0].localeCompare(b[0])))
}
for (const width of comparable.slice(1)) assert.deepEqual(comparable[0], width)

const batch = execFileSync('git', ['show', fixtureRevision + ':scripts/agent-permissions/run-permission-batch.mjs'])
const report = { evidenceClass: 'component-only', fixtureRevision, batchSourceSha256: sha(batch), indexSha, serverSha, planSha,
  plannedCases: cohort, actualAttempts: attempts, positivesPerWidth: positives, denialsPerWidth: cohort - positives,
  identicalOutcomes: true, ...(cohort === 90 ? { handlerTargetReached: metrics.some(item => item.handlerPeak >= 50) } : {}),
  formalScorerModuleObserved: false, metrics, crosswalk }
const bytes = JSON.stringify(report, null, 2) + '\n'
writeFileSync(output, bytes, { flag: 'wx', mode: 0o600 })
console.log(JSON.stringify({ outputSha256: sha(bytes), evidenceClass: report.evidenceClass, metrics }))
if (minimumCases !== undefined && !metrics.some(row => row.handlerMsAtMinimum > 0)) process.exitCode = 1
