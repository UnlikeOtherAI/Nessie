import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [subject, observer, indexSha256, earlierAudit, output] = process.argv.slice(2)
assert.ok(output)
const sha = data => createHash('sha256').update(data).digest('hex')
const bytes = (dir, file) => readFileSync(join(dir, file))
const exact = (dir, file, expected) => {
  const raw = bytes(dir, file)
  assert.equal(sha(raw), expected, file)
  return JSON.parse(raw)
}
const index = exact(subject, 'index.json', indexSha256)
const refs = new Map(index.files.map(row => [row.file, row.sha256]))
assert.equal(refs.size, index.files.length)
const take = file => exact(subject, file, refs.get(file))
for (const name of refs.keys()) take(name)
const fixtureRevision = '8bcb9fe68c298c57e470a8413aa58b9de3223a3d'
assert.equal(index.sourceRevision, fixtureRevision)
const planRef = { file: 'plan.json', sha256: refs.get('plan.json') }
const plan = take('plan.json')
assert.equal(plan.sourceRevision, fixtureRevision)
exact(observer, 'frozen-plan.json', planRef.sha256)
const batch = take('batch-results.json')
assert.deepEqual(batch.plan, planRef)
assert.equal(batch.formalQualified, 0)
const prior = exact(earlierAudit, 'independent-audit.json', '40c534bfa626819c19df720457e8cfcab86ba975f9f469290fabd2c6e7afd1dc')
const retained = new Set(prior.keys.filter(row => row.formal === 'retained-earlier-pass').map(row => row.key.join('|')))

const snapshots = Object.fromEntries(['before-dispatch', 'after-execution'].map(phase => {
  const scope = JSON.parse(bytes(observer, phase + '.scope.json'))
  assert.deepEqual([scope.phase, scope.planSha256, scope.sourceRevision, scope.productRevision],
    [phase, planRef.sha256, fixtureRevision, prior.productRevision])
  assert.equal(sha(bytes(observer, phase + '.sql')), scope.sqlSha256)
  const packet = exact(observer, phase + '.json', scope.snapshotSha256)
  assert.deepEqual([packet.role, packet.readOnly, packet.canWrite], ['admission_observer', 'on', false])
  return [phase, { packet, scope }]
}))
assert.ok(snapshots['before-dispatch'].packet.records.every(row => row.run_id === null))
assert.ok(Date.parse(snapshots['after-execution'].packet.at) > Date.parse(snapshots['before-dispatch'].packet.at))
assert.equal(snapshots['after-execution'].scope.markerSha256, refs.get('observer-ready.json'))
const trace = file => {
  const raw = bytes(observer, file)
  return { sha256: sha(raw), records: raw.toString().trim().split('\n').map(JSON.parse) }
}
const http = trace('private-matrix-http.ndjson')
const native = trace('bulk-native-resource.ndjson')
const fresh = trace('event-publisher-dispatch.ndjson')
const terminal = snapshots['after-execution'].packet
const results = new Map(batch.cases.map(row => [row.key, row]))
assert.equal(results.size, 54)
const counters = {}
const items = plan.cases.map(row => {
  const key = row.key.join('|')
  const operation = row.key[3]
  const result = results.get(key)
  assert.ok(result?.observation.length === 2)
  const arms = row.arms.map(arm => {
    const observed = result.observation.find(item => item.arm === arm.id)
    assert.deepEqual(observed.attempts, { api: arm.apiAttempt, worker: arm.workerAttempt })
    const api = observed.api?.value
    const signed = api && http.records.find(record => record.attempt === arm.apiAttempt && record.requestId === api.requestId)
    const expectedTarget = arm.target.pageId ?? arm.target.spaceId ?? arm.target.threadId
    const apiBound = Boolean(signed?.authenticatedWith === 'session' && signed.status === api.status &&
      signed.actor?.userId === plan.ownerUserId && signed.actor.teamId === plan.teamId &&
      signed.actor.organizationId === plan.organizationId && (signed.pageId ?? signed.spaceId ?? signed.threadId) === expectedTarget)
    const exactApiBody = Boolean(apiBound && signed.bodySha256 && signed.bodySha256 === sha(api.body))
    const run = terminal.records.find(record => record.run_id === observed.runId && record.thread_id === arm.threadId)
    const admission = Boolean(run?.verified && run.delivery_id && run.current_revision === run.admitted_revision &&
      run.delivery_status === 'delivered' && run.trigger_delivery_ids.includes(run.delivery_id))
    const gate = native.records.find(record => record.runId === observed.runId && record.toolCallId === operation)
    const nativeTarget = gate?.target.pageId ?? gate?.target.spaceId ?? gate?.target.historyThreadId
    const nativeBound = Boolean(gate?.teamId === plan.teamId && gate.organizationId === plan.organizationId &&
      gate.threadId === arm.threadId && gate.deliveryId === run?.delivery_id && gate.reader?.userId === plan.ownerUserId &&
      nativeTarget === expectedTarget && (!arm.target.versionId || gate.target.versionId === arm.target.versionId) &&
      (!arm.target.query || gate.target.querySha256 === sha(arm.target.query)))
    const resultValue = observed.worker?.value
    const nativePreview = resultValue?.outputPreview ?? resultValue?.output
    const exactNativeEffect = Boolean(nativeBound && nativePreview &&
      (gate.returned ? gate.outputSha256 === sha(nativePreview)
        : arm.expected.workerRefusal && gate.errorSha256 === sha(arm.expected.workerRefusal)))
    return { arm: arm.id, apiAttempt: arm.apiAttempt, workerAttempt: arm.workerAttempt,
      componentObserved: observed.status === 'observed', runId: observed.runId, apiBound, exactApiBody,
      nativeBound, exactNativeEffect, admission }
  })
  const reused = retained.has(key)
  const all = field => arms.every(arm => arm[field])
  const summary = counters[operation] ?? { componentPairs: 0, joinedApiPairs: 0, joinedNativePairs: 0,
    exactApiBodyPairs: 0, exactNativeEffectPairs: 0, retainedFormal: 0 }
  summary.componentPairs += Number(all('componentObserved'))
  summary.joinedApiPairs += Number(all('apiBound'))
  summary.joinedNativePairs += Number(all('nativeBound'))
  summary.exactApiBodyPairs += Number(all('exactApiBody'))
  summary.exactNativeEffectPairs += Number(all('exactNativeEffect'))
  summary.retainedFormal += Number(reused)
  counters[operation] = summary
  const formalGaps = reused ? [] : ['No separate known calibration occurrence before protected attempts']
  if (!reused && ['05.04', '05.06'].includes(row.key[0])) formalGaps.push('No independent before-transition admission checkpoint')
  return { key: row.key, formal: reused ? 'retained-earlier-pass' : 'open', formalGaps, arms }
})
assert.equal(items.length, 54)
assert.equal(items.filter(item => item.formal === 'retained-earlier-pass').length, 16)
const report = { evidenceClass: 'component-only', productRevision: prior.productRevision, fixtureRevision, indexSha256,
  planSha256: planRef.sha256, batchSha256: refs.get('batch-results.json'),
  preDispatchSha256: snapshots['before-dispatch'].scope.snapshotSha256,
  finalSqlSha256: snapshots['after-execution'].scope.snapshotSha256,
  httpSha256: http.sha256, nativeSha256: native.sha256, freshPublisherSha256: fresh.sha256,
  indexedFiles: refs.size, componentObserved: batch.fullyObserved, overlap: batch.productOverlap,
  formalRetained: 16, formalAdded: 0, formallyOpen: 38, counters, items }
const raw = JSON.stringify(report, null, 2) + '\n'
writeFileSync(output, raw, { flag: 'wx', mode: 0o600 })
console.log(JSON.stringify({ reportSha256: sha(raw), componentObserved: batch.fullyObserved, counters }))
