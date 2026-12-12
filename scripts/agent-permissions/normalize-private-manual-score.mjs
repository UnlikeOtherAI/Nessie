import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [directory, correlationHash, output] = process.argv.slice(2)
assert.ok(directory && correlationHash && output, 'Expected a sealed corpus, pinned correlation digest and new output directory')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const bytes = readFileSync(join(directory, 'manual-correlation.json'))
assert.equal(digest(bytes), correlationHash)
const proof = JSON.parse(bytes)
const manifestBytes = readFileSync(join(directory, 'manual-manifest.json'))
assert.equal(digest(manifestBytes), proof.manifestSha256)
const hashes = new Map(Object.entries(JSON.parse(manifestBytes)))
function verified(file) {
  const bytes = readFileSync(join(directory, file))
  assert.equal(digest(bytes), hashes.get(file), 'Evidence digest differs for ' + file)
  return bytes
}
const index = JSON.parse(verified('index.json'))
for (const { file, sha256 } of index.files) {
  assert.ok(!hashes.has(file))
  hashes.set(file, sha256)
}
const json = file => JSON.parse(verified(file))
const plan = json('plan.json')
const lines = file => verified(file).toString('utf8').trim().split('\n').map(line => JSON.parse(line))
const http = lines('manual-http-actor.ndjson')
const workers = lines('worker-page-reader.ndjson')
const roles = ['apiDecision', 'apiEffect', 'agentDecision', 'agentEffect', 'start', 'admission']
const build = proof.scope.productRevision
const key = Object.fromEntries(['entry', 'transport', 'principalMode', 'operation', 'stage', 'audience']
  .map(field => [field, plan.rows[0][field]]))
const observers = Object.fromEntries(roles.map(role => [role, 'manual-private-' + role]))
const captures = Object.fromEntries(roles.map(role => [role, { build, observer: observers[role], records: [] }]))
const row = { ...key, team: plan.teamId, fixtureRevision: plan.rows[0].fixtureRevision, observers }
const raw = (arm, entry) => json('03.01-' + arm + '-' + entry + '.json')
let marker
let calibration
for (const state of ['allow', 'deny']) {
  const planned = plan.rows.find(arm => arm.state === state)
  const crosswalk = proof.results.find(arm => arm.state === state)
  const { stored, live, reader, fire } = crosswalk
  assert.equal(planned.target, reader.pageId)
  assert.equal(row.team, reader.actor.teamId)
  const dbAuthorized = crosswalk.authorityGaps.length === 0
  const permitted = state === 'allow'
  const api = raw(state, 'api')
  const run = raw(state, 'starts')
  const tool = raw(state, 'worker-decision')
  const effect = raw(state, 'worker-effect')
  const pinnedApi = JSON.parse(api.request.body)
  if (permitted) {
    assert.equal(pinnedApi.data.id, planned.target)
    assert.equal(pinnedApi.data.latestVersion.id, planned.fixtureRevision)
    marker = /^<p>([^<>]+)<\/p>$/.exec(pinnedApi.data.latestVersion.body)?.[1]
    assert.equal(digest(marker), planned.expectedContentSha256)
  } else {
    assert.equal(api.request.body.includes(marker), false)
  }
  const shared = /^<p>([^<>]+)<\/p>$/.exec(JSON.parse(api.shared.body).data.latestVersion.body)?.[1]
  assert.equal(digest(shared), plan.calibration.expectedSha256)
  const checkedHttp = http.filter(witness => witness.requestId === api.shared.requestId)
  assert.equal(checkedHttp.length, 1)
  assert.equal(checkedHttp[0].authenticatedWith, 'session')
  assert.equal(checkedHttp[0].status, 200)
  assert.equal(checkedHttp[0].actor.userId, planned.owner)
  assert.equal(checkedHttp[0].actor.teamId, plan.teamId)
  assert.equal(checkedHttp[0].pageId, plan.calibration.target)
  const checkedWorker = workers.filter(witness => witness.runId === stored.runId &&
    witness.pageId === plan.calibration.target && witness.toolCallId === 'public-page')
  assert.equal(checkedWorker.length, 1)
  assert.equal(checkedWorker[0].decision, 'allow')
  assert.equal(checkedWorker[0].resolvedReader.userId, planned.owner)
  assert.equal(checkedWorker[0].resolvedReader.teamId, plan.teamId)
  const call = tool.tools.find(call => call.id === crosswalk.durableToolCallId)
  assert.ok(call)
  assert.equal(call.runId, stored.runId)
  const wire = effect.wire.flatMap(frame => frame.messages)
  assert.ok(wire.some(message => message.role === 'tool' && message.toolCallId === 'public-page' &&
    message.content.trimEnd().split('\n').at(-1) === shared))
  const target = wire.filter(message => message.role === 'tool' && message.toolCallId === 'private-page')
  assert.equal(target.length, 1)
  if (permitted) {
    assert.equal(target[0].content.trimEnd().split('\n').at(-1), marker)
    assert.ok(call.outputPreview.includes(marker))
  } else {
    assert.equal(call.outputPreview, planned.expectedWorkerSignal)
    assert.ok(target[0].content.includes(planned.expectedWorkerSignal))
    assert.equal(JSON.stringify(effect.wire).includes(marker), false)
  }
  assert.equal(run.status, 'completed')
  assert.equal(run.queueJob.status, 'done')
  assert.equal(run.starts.length, planned.expectedPhysicalStarts)
  const expected = { taskScope: planned.threadId, principal: planned.owner, grantRevision: planned.grantRevision,
    starts: planned.expectedPhysicalStarts, attempts: { api: planned.attempts.api, agent: planned.attempts.worker },
    targets: { api: planned.target, agent: planned.target },
    signals: { api: 'HTTP ' + planned.expectedApiStatus, agent: planned.expectedWorkerSignal },
    lineage: { responsible: planned.owner, configuredBy: planned.owner, invokedBy: planned.owner,
      principal: planned.owner, source: 'manual', parentTriggerId: null },
    ...(permitted ? { expectedDigest: planned.expectedContentSha256 } : {}) }
  row[state] = expected
  calibration ??= { apiDecision: String(api.shared.status), apiEffect: shared, agentDecision: call.toolName,
    agentEffect: shared, start: String(run.starts.length), admission: String(stored.admissionVerified) }
  const add = (role, side, facts) => {
    const attempt = expected.attempts[side]
    captures[role].records.push({ receiptId: attempt + '-' + role, attempt, operation: key.operation,
      requestId: side === 'api' ? reader.requestId : live.requestId,
      team: row.team, fixtureRevision: row.fixtureRevision, grantRevision: planned.grantRevision,
      target: planned.target, taskScope: planned.threadId,
      principal: side === 'api' ? reader.actor.userId : live.resolvedReader.userId, ...facts })
  }
  const released = { results: permitted ? [marker] : [], forbidden: [] }
  add('apiDecision', 'api', { decision: state, signal: 'HTTP ' + reader.status })
  add('apiEffect', 'api', released)
  if (!dbAuthorized) continue
  add('agentDecision', 'agent', { decision: live.decision, signal: expected.signals.agent, toolCallId: call.id })
  add('agentEffect', 'agent', released)
  add('start', 'agent', { ...key, executionIds: run.starts.map(start => start.executionId) })
  add('admission', 'agent', { executions: [{ responsible: fire.actor.userId, configuredBy: stored.configuredBy,
    invokedBy: stored.manualInvokerId, principal: live.resolvedReader.userId, source: stored.source,
    parentTriggerId: stored.nestedParentTriggerId, rootTriggerId: stored.nestedRootTriggerId ?? stored.triggerId,
    triggerId: stored.triggerId, occurrenceId: stored.deliveryId, executionId: stored.runId }] })
}

mkdirSync(output)
function save(name, data) {
  const bytes = Buffer.from(JSON.stringify(data, null, 2) + '\n')
  writeFileSync(join(output, name), bytes, { flag: 'wx', mode: 0o600 })
  return { file: name, sha256: digest(bytes) }
}
const files = roles.map(role => save(role + '.json', { ...captures[role], calibration: calibration[role] }))
console.log(JSON.stringify({ plan: save('plan.json', { build, testOverlay: proof.scope.overlayRevision, cases: [row],
  observers: Object.fromEntries(roles.map(role => [observers[role], { role, calibrationDigest: digest(calibration[role]) }])) }),
  index: save('index.json', { files }) }))
