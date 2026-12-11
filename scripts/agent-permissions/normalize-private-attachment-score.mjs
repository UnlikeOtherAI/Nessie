import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mapEventPublisherAdmission } from './event-publisher-admission.mjs'

const [directory, manifestHash, output] = process.argv.slice(2)
assert.ok(directory && manifestHash && output)
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const manifestBytes = readFileSync(join(directory, 'manifest.json'))
assert.equal(digest(manifestBytes), manifestHash)
const manifest = JSON.parse(manifestBytes)
const pinned = (file, hash = manifest[file]) => {
  assert.match(file, /^[a-z0-9.-]+$/)
  assert.match(hash, /^[a-f0-9]{64}$/)
  const bytes = readFileSync(join(directory, file))
  assert.equal(digest(bytes), hash, 'Raw hash differs for ' + file)
  return bytes
}
const index = JSON.parse(pinned('index.json'))
const indexed = new Map(index.files.map(ref => [ref.file, { ref, data: JSON.parse(pinned(ref.file, ref.sha256)) }]))
assert.equal(indexed.size, index.files.length)
const { data: plan, ref: planRef } = indexed.get('plan.json')
const scope = JSON.parse(pinned('attachment-admission.scope.json'))
assert.equal(scope.productRevision, 'f686ed5ddea0d02221f4595f5551c07ff3d58832')
assert.equal(plan.sourceRevision, scope.overlayRevision)
assert.equal(index.sourceRevision, scope.overlayRevision)
assert.equal(planRef.sha256, scope.planSha256)
assert.equal(indexed.get('observer-ready.json').ref.sha256, scope.readinessSha256)
assert.equal(digest(pinned('attachment-admission.sql')), scope.sqlSha256)
const snapshot = pinned('attachment-admission.json')
assert.equal(digest(snapshot), scope.captureSha256)
const db = JSON.parse(snapshot)
assert.equal(db.role, 'admission_observer')
assert.equal(db.readOnly, 'on')
assert.equal(db.canWriteRuns, false)
assert.equal(db.records.length, 7)
const lines = file => pinned(file).toString('utf8').trim().split('\n').map(line => JSON.parse(line))
const http = lines('attachment-http-actor.ndjson')
const gate = lines('worker-page-reader.ndjson')
const freshPublisher = manifest['event-publisher-dispatch.ndjson'] ? lines('event-publisher-dispatch.ndjson') : []
const build = scope.productRevision
const roles = ['apiDecision', 'apiEffect', 'agentDecision', 'agentEffect', 'start', 'admission']
const witnesses = Object.fromEntries(roles.map(role => [role, 'attachment-' + role]))
const captures = Object.fromEntries(roles.map(role => [role, { observer: witnesses[role], build, records: [] }]))
const cases = new Map()
const crosswalk = []
let allowedBytes
let calibration

function one(rows, predicate, label) {
  const found = rows.filter(predicate)
  assert.equal(found.length, 1, label)
  return found[0]
}

function signedDownload(request, userId, row) {
  const actor = one(http, witness => witness.operation === 'download-version' && witness.requestId === request.requestId,
    'Missing independently signed exact-version GET')
  assert.equal(actor.authenticatedWith, 'session')
  assert.equal(actor.actor.type, 'user')
  assert.equal(actor.actor.userId, userId)
  assert.equal(actor.actor.teamId, row.teamId)
  assert.equal(actor.actor.organizationId, db.target.organizationId)
  assert.equal(actor.pageId, row.target)
  assert.equal(actor.versionId, row.fixtureRevision)
  assert.equal(actor.status, request.status)
  return actor
}

function storage(sample, count, byteLength) {
  assert.equal(sample.reads.length, count)
  for (const read of sample.reads) {
    assert.equal(read.key, db.target.storageKey)
    assert.equal(read.opened, true)
    assert.equal(read.bytesRead, byteLength)
  }
}

for (const row of plan.rows) {
  const state = row.state
  const retained = state === 'revoke-after-read'
  const allowed = state !== 'deny'
  const dimensions = Object.fromEntries(['entry', 'transport', 'principalMode', 'operation', 'stage', 'audience']
    .map(key => [key, row[key]]))
  assert.equal(dimensions.operation, 'read-source-attachment')
  const prefix = row.entry + '-' + state + '-'
  const take = name => {
    const { ref, data } = indexed.get(prefix + name + '.json')
    assert.deepEqual(data.plan, planRef)
    assert.deepEqual(data.attempts, row.attempts)
    return { ref, ...data }
  }
  assert.equal(db.target.pageId, row.target)
  assert.equal(db.target.versionId, row.fixtureRevision)
  assert.equal(db.target.attachmentId, row.attachmentId)
  assert.equal(db.target.byteLength, row.sourceByteLength)

  const api = take('api')
  const actor = signedDownload(api.request, row.owner, row)
  assert.equal(actor.status, row.expectedApiStatus)
  assert.equal(api.request.protectedBytes, allowed ? row.sourceByteLength : 0)
  storage(api.request.storage, allowed ? 1 : 0, row.sourceByteLength)
  if (allowed) {
    assert.equal(digest(api.request.body), row.expectedContentSha256)
    assert.equal(api.request.receivedSha256, row.expectedContentSha256)
    assert.equal(Buffer.byteLength(api.request.body), row.sourceByteLength)
    allowedBytes ??= api.request.body
    assert.equal(api.request.body, allowedBytes)
  } else {
    assert.equal(api.request.body.includes(allowedBytes), false)
    const control = api.request.entitledControl
    assert.notEqual(row.stillEntitledReader, row.owner)
    assert.equal(signedDownload(control, row.stillEntitledReader, row).status, 200)
    assert.equal(control.body, allowedBytes)
    assert.equal(control.receivedSha256, digest(allowedBytes))
    storage(control.storage, 1, row.sourceByteLength)
  }

  const admission = take('admission')
  const run = one(db.records, record => record.threadId === row.threadId, 'Frozen thread must have exactly one run')
  assert.equal(run.verified, true)
  assert.equal(run.principal, row.owner)
  assert.equal(run.privateTriggerOwnerId, row.owner)
  assert.equal(run.configuredBy, row.owner)
  assert.equal(run.organizationId, actor.actor.organizationId)
  assert.equal(run.teamId, row.teamId)
  assert.equal(run.admittedRevision, run.currentRevision)
  assert.deepEqual(run.contributingDeliveries, [run.deliveryId])
  assert.equal(run.deliveryId, admission.delivery.id)
  assert.equal(run.triggerId, admission.trigger.id)
  assert.equal(run.runId, admission.admitted[0].id)
  assert.equal(Boolean(admission.currentGrant), allowed)

  const start = take('starts')
  assert.equal(start.starts.length, row.expectedPhysicalStarts)
  assert.equal(start.starts[0].threadId, row.threadId)
  assert.equal(start.starts[0].executionId, run.runId)
  assert.ok(start.claims.length >= 1)
  if (!retained) assert.equal(start.claims.length, 1)
  for (const claim of start.claims) {
    assert.equal(claim.queueJobId, start.queueJob.id)
    assert.equal(claim.runId, run.runId)
  }
  assert.equal(start.queueJob.status, 'done')
  assert.equal(start.status, retained ? 'failed' : 'completed')
  assert.equal(run.status, start.status)
  const tools = take('worker-decision')
  assert.equal(tools.runId, run.runId)
  const call = one(tools.tools, item => {
    if (item.toolName !== 'kb_page_read') return false
    const input = JSON.parse(item.inputSummary)
    return input.pageId === row.target && input.versionId === row.fixtureRevision
  }, 'Missing exact target version ToolCall')
  const reader = one(gate, item => item.kind === 'worker-native-page-gate.v1' && item.runId === run.runId
    && item.threadId === row.threadId && item.pageId === row.target && item.toolCallId === 'private-page',
  'Missing native page gate observation')
  assert.equal(reader.resolvedReader.userId, row.owner)
  assert.equal(reader.resolvedReader.teamId, row.teamId)
  assert.equal(reader.selectedTeamId, row.teamId)
  assert.equal(reader.organizationId, run.organizationId)
  if (reader.deliveryId !== null) assert.equal(reader.deliveryId, run.deliveryId)
  assert.equal(reader.decision, allowed ? 'allow' : 'deny')
  assert.ok(Date.parse(call.startedAt) <= Date.parse(reader.observedAt) &&
    Date.parse(reader.observedAt) <= Date.parse(call.endedAt))

  const source = take('worker-storage')
  assert.equal(source.workerStorage.runId, run.runId)
  storage(source.workerStorage, allowed ? 1 : 0, row.sourceByteLength)
  const effect = take('worker-effect')
  assert.equal(effect.runId, run.runId)
  const wire = effect.wire.flatMap(frame => frame.messages)
  const target = wire.filter(message => message.role === 'tool' && message.toolCallId === reader.toolCallId)
  let workerBytes
  if (allowed) {
    const dataOffset = call.outputPreview.indexOf('\n\n')
    assert.ok(dataOffset >= 0)
    workerBytes = call.outputPreview.slice(dataOffset + 2)
    assert.equal(digest(workerBytes), row.expectedContentSha256, 'Worker bytes differ from the exact frozen source')
  } else assert.equal(call.outputPreview, row.expectedWorkerSignal)
  if (retained) {
    assert.equal(effect.withdrawal.toolCallId, call.id)
    assert.equal(target.length, 0)
  } else {
    assert.equal(target.length, 1)
    assert.ok(target[0].content.includes(allowed ? workerBytes : row.expectedWorkerSignal))
  }
  if (!allowed || retained) assert.equal(JSON.stringify(wire).includes(allowedBytes), false)

  const shared = JSON.parse(api.shared.body).data.latestVersion.body
  const sharedMarker = /^<p>([^<>]+)<\/p>$/.exec(shared)[1]
  assert.equal(digest(sharedMarker), plan.calibration.expectedSha256)
  assert.ok(wire.some(message => message.role === 'tool' && message.toolCallId === 'public-page'
    && message.content.includes(sharedMarker)))
  calibration ??= { apiDecision: String(actor.status), apiEffect: digest(allowedBytes),
    agentDecision: reader.decision, agentEffect: digest(workerBytes), start: String(start.starts.length),
    admission: String(run.verified) }
  crosswalk.push({ dimensions, state, attempts: row.attempts, taskScope: row.threadId, requestId: actor.requestId,
    runId: run.runId, triggerId: run.triggerId, deliveryId: run.deliveryId, fixtureRevision: row.fixtureRevision,
    durableToolCallId: call.id, nativeToolCallId: reader.toolCallId, sourceSha256: allowed ? digest(workerBytes) : null,
    protectedStorageReads: source.workerStorage.reads.length, protectedProviderResults: target.length,
    queueClaims: start.claims.length, physicalStarts: start.starts.length })
  if (retained) continue

  let actualLineage
  let expectedInvoker = null
  if (row.entry === '07.01') {
    const publisher = run.eventPublisher
    const original = publisher && http.find(item => item.operation === 'publish-event' && item.requestId === publisher.requestId)
    const freshness = publisher && freshPublisher.find(item => item.queueJobId === publisher.queueJobId)
    expectedInvoker = row.stillEntitledReader
    if (original) {
      assert.equal(original.actor.userId, expectedInvoker)
      assert.notEqual(original.actor.userId, row.owner)
    }
    actualLineage = mapEventPublisherAdmission({
      run: { ...run, admissionVerified: run.verified, effectiveUserId: run.principal,
        originOrganizationId: run.organizationId, originTeamId: run.teamId,
        deliverySource: run.source, triggerConfiguredBy: run.configuredBy },
      signedPublish: original && { ...original, ...original.actor, actorType: original.actor.type },
      dispatch: run.eventDispatch, freshPublisherScope: freshness,
      freshReaderScope: { runId: run.runId, deliveryId: run.deliveryId, userId: reader.resolvedReader.userId,
        teamId: reader.selectedTeamId, organizationId: reader.organizationId, decision: reader.decision },
    })
  } else {
    assert.equal(run.source, row.entry === '05.01' ? 'scheduler' : 'webhook')
    actualLineage = { executionId: run.runId, triggerId: run.triggerId, occurrenceId: run.deliveryId,
      rootTriggerId: run.nestedRootTriggerId ?? run.triggerId, parentTriggerId: run.nestedParentTriggerId,
      responsible: run.principal, configuredBy: run.configuredBy, invokedBy: null, source: run.source,
      principal: run.principal }
  }
  const expected = { taskScope: row.threadId, principal: row.owner, starts: row.expectedPhysicalStarts,
    attempts: { api: row.attempts.api, agent: row.attempts.worker }, targets: { api: row.target, agent: row.target },
    grantRevision: row.grantRevision, signals: { api: 'HTTP ' + row.expectedApiStatus, agent: row.expectedWorkerSignal },
    lineage: { responsible: row.owner, configuredBy: row.owner, invokedBy: expectedInvoker, source: run.source,
      principal: row.owner, parentTriggerId: null },
    ...(allowed ? { expectedDigest: row.expectedContentSha256 } : {}) }
  const key = JSON.stringify(Object.values(dimensions))
  if (!cases.has(key)) cases.set(key, { ...dimensions, team: row.teamId, fixtureRevision: row.fixtureRevision,
    observers: witnesses })
  cases.get(key)[state] = expected
  const append = (role, side, facts, raw) => {
    const attempt = expected.attempts[side]
    captures[role].records.push({ receiptId: attempt + '-' + role, attempt,
      requestId: side === 'api' ? actor.requestId : reader.requestId,
      team: row.teamId, principal: row.owner, operation: row.operation, target: row.target,
      taskScope: row.threadId, fixtureRevision: row.fixtureRevision, grantRevision: row.grantRevision, raw, ...facts })
  }
  append('apiDecision', 'api', { decision: state, signal: expected.signals.api }, api.ref)
  append('apiEffect', 'api', { results: allowed ? [api.request.body] : [], forbidden: [] }, api.ref)
  append('agentDecision', 'agent', { decision: reader.decision, signal: expected.signals.agent }, tools.ref)
  append('agentEffect', 'agent', { results: allowed ? [workerBytes] : [], forbidden: [] }, effect.ref)
  append('start', 'agent', { ...dimensions, executionIds: [start.starts[0].executionId] }, start.ref)
  if (actualLineage) append('admission', 'agent', { executions: [actualLineage] },
    { ...admission.ref, snapshotSha256: scope.captureSha256 })
}

assert.equal(cases.size, 3)
mkdirSync(output)
const save = (file, value) => {
  const bytes = JSON.stringify(value, null, 2) + '\n'
  writeFileSync(join(output, file), bytes, { flag: 'wx', mode: 0o600 })
  return { file, sha256: digest(bytes) }
}
const files = roles.map(role => save(role + '.json', { ...captures[role], calibration: calibration[role] }))
console.log(JSON.stringify({
  plan: save('plan.json', { build, testOverlay: scope.overlayRevision, rawPlan: planRef, cases: [...cases.values()],
    observers: Object.fromEntries(roles.map(role => [witnesses[role], { role, calibrationDigest: digest(calibration[role]) }])) }),
  index: save('index.json', { files }),
  crosswalk: save('crosswalk.json', { scope, manifestHash, arms: crosswalk }),
}))
