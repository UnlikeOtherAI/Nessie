import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [subject, observer, inventoryFile, olderFile, indexSha, output, sealFile] = process.argv.slice(2)
assert.ok(output)
const seal = sealFile && JSON.parse(readFileSync(sealFile))
const integrated = seal?.scenario === 'integrated-private-trigger-60'
const build = integrated ? '306835dc1b3dde6e9c6f98a96f9c1f415e5934d4' : 'bff1fa9e81414dd5dbcb53242abcad8604abacb7'
const pendingReplay = seal?.scenario === 'webhook-pending-drain'
const fixture = integrated ? '7d96c08cc328bb05e14fc1d54601eb9627356341'
  : pendingReplay ? 'f80fd940bd41f16e05148d230549ef016fa411e6'
  : seal ? '30c8e239a638bb9340e0c4f6f9527c9f0ec4b35b' : '858d3857c72ddcdcd1c22db2f6a8387b2b417de3'
const ownerlessOperation = 'read-ownerless-page-under-exact-private-space-membership'
const inventorySha = integrated ? 'b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1'
  : '9bb7d978a0382b3a5ad6a28ae94e9347b65b5b3df8b1bbae0763bb71db991101'
const selectionSha = '84ea8e789b4e1417796b25a44fc24bfb67782dd75da7687f411fda61bf1ed25c'
const priorSha = integrated ? null : pendingReplay ? '7ea964dcec4aff5f7bbfb1ab3413a8b0107bb7bea2397e0aaa2c4e58652b650c'
  : seal ? '2fdb9a8d2b1d0f0360b01aa915e18137ef6140f345fc768d1e48c2f99b2e25f3'
  : 'd946ee44be5e8f4b9f5403e83e2852d0d0d4e9f064e362b57b1ce6bc98708408'
const sha = x => createHash('sha256').update(x).digest('hex')
const raw = (dir, file) => readFileSync(join(dir, file))
const json = (dir, file) => JSON.parse(raw(dir, file))
const checked = (bytes, digest) => {
  assert.equal(sha(bytes), digest)
  return JSON.parse(bytes)
}
const inventory = checked(readFileSync(inventoryFile), inventorySha)
const selection = integrated ? checked(readFileSync(olderFile), selectionSha) : null
const prior = priorSha ? checked(readFileSync(olderFile), priorSha) : { results: [] }
const retained = new Set([...(prior.retainedPasses ?? []),
  ...(prior.results ?? prior.newResults).filter(row => row.verdict === 'PASS').map(row => row.key)])
assert.equal(retained.size, integrated ? 0 : pendingReplay ? 62 : seal ? 59 : 21)
if (seal) assert.deepEqual([seal.fixtureRevision, seal.indexSha256], [fixture, indexSha])
const evaluator = execFileSync('git', ['show', build + ':scripts/agent-permissions/score.mjs'])
const { caseKey, score } = await import('data:text/javascript;base64,' + evaluator.toString('base64'))
const index = checked(raw(subject, 'index.json'), indexSha)
assert.equal(index.sourceRevision, fixture)
const refs = new Map(index.files.map(row => [row.file, row.sha256]))
assert.equal(refs.size, index.files.length)
const take = name => checked(raw(subject, name), refs.get(name))
for (const [name] of refs) take(name)
const frozen = take('plan.json')
const planSha = refs.get('plan.json')
assert.equal(frozen.sourceRevision, fixture)
assert.equal(sha(raw(observer, 'frozen-plan.json')), planSha)
if (integrated) {
  assert.deepEqual([frozen.productRevision, frozen.inventorySha256, frozen.selectionSha256], [build, inventorySha, selectionSha])
  assert.deepEqual(frozen.cases.map(row => JSON.stringify(row.key)).sort(),
    selection.cases.map(row => JSON.stringify(row.key)).sort())
}
const batch = take('batch-results.json')
assert.deepEqual(batch.plan, { file: 'plan.json', sha256: planSha })
const packet = (phase, marker) => {
  const scope = json(observer, phase + '.scope.json')
  assert.deepEqual([scope.productRevision, scope.sourceRevision, scope.planSha256, scope.phase, scope.markerSha256],
    [build, fixture, planSha, phase, marker ? refs.get(marker) : null])
  assert.equal(sha(raw(observer, phase + '.sql')), scope.sqlSha256)
  const data = checked(raw(observer, phase + '.json'), scope.snapshotSha256)
  assert.deepEqual([data.database, data.role, data.readOnly, data.canWrite],
    ['private_trigger_evidence_test', 'admission_observer', 'on', false])
  return { ...data, sha256: scope.snapshotSha256 }
}
const before = packet('before-dispatch')
assert.ok(before.records.every(row => row.run_id === null))
const calibratedDb = packet('after-calibration', 'calibration-ready.json')
const after = packet('after-execution', 'observer-ready.json')
const calibration = checked(raw(observer, 'verified-calibration.json'),
  seal?.calibrationSha256 ?? 'a836c275ec7ca418b54aa4f7dee525b6dd19fb781d02f335f1780c34223728af')
assert.equal(calibration.admissionSnapshotSha256, calibratedDb.sha256)
assert.equal(calibration.calibration.sha256, refs.get('calibration.json'))
assert.equal(calibration.records.length, seal && !pendingReplay ? 7 : 6)
if (integrated) {
  assert.deepEqual(before.physicalStarts, [])
  assert.equal(calibratedDb.physicalStarts.length, 1)
  const [witness] = calibratedDb.physicalStarts
  assert.ok(calibratedDb.records.some(row => row.run_id === witness.runId && row.thread_id === witness.threadId && row.verified))
}
const traceDigests = seal?.traces ?? {
  'private-matrix-http.ndjson': '2f68f3f668db0310311ba6b55b7c8fbd65d893fcfb722df12a5338208aa94171',
  'bulk-native-resource.ndjson': '30818cc54245dae20a067fee1a02e4808e11c5e70307dc2742e1b32bfc659afb',
  'bulk-http-stream.ndjson': '4e499bb9d73f021110a9e4f0905c555a237712dbf589ba9e9cf1834175aefa92',
  'event-publisher-dispatch.ndjson': 'dbb275de0825f65d477791d2f1da5b9cba5479cd9d5e1f211b4058623f999e8a',
}
const trace = name => {
  const bytes = raw(observer, name)
  assert.equal(sha(bytes), traceDigests[name], name)
  return { sha256: sha(bytes), rows: bytes.toString().trim().split('\n').map(JSON.parse) }
}
const http = trace('private-matrix-http.ndjson')
const native = trace('bulk-native-resource.ndjson')
const streams = trace('bulk-http-stream.ndjson')
const dispatch = trace('event-publisher-dispatch.ndjson')
const one = (rows, predicate, label) => {
  const matching = rows.filter(predicate)
  assert.equal(matching.length, 1, label)
  return matching[0]
}
const targetOf = arm => arm.target.pageId ?? arm.target.spaceId ?? arm.target.threadId
const knownSource = entry => ({
  '03.01': 'manual', '05.01': 'scheduler', '05.02': 'scheduler', '05.03': 'scheduler',
  '05.04': 'webhook', '05.06': 'scheduler', '06.01': 'webhook', '06.02': 'webhook', '16.06': 'webhook',
})[entry]

function signedRead(arm, response, human, status) {
  const seen = one(http.rows, row => row.attempt === arm.apiAttempt && row.requestId === response.requestId, 'signed resource')
  assert.deepEqual([seen.authenticatedWith, seen.actor.userId, seen.actor.teamId, seen.actor.organizationId, seen.status],
    ['session', human, frozen.teamId, frozen.organizationId, status])
  assert.equal(seen.pageId ?? seen.spaceId ?? seen.threadId, targetOf(arm))
  assert.equal(response.status, status)
  if (arm.target.query) assert.equal(seen.querySha256, sha(arm.target.query))
  if (arm.effect.attachmentId) {
    const stream = one(streams.rows, row => row.requestId === seen.requestId, 'independent attachment response stream')
    assert.deepEqual([stream.attempt, stream.userId, stream.authenticatedWith, stream.teamId, stream.pageId,
      stream.versionId, stream.status, stream.sha256, stream.byteLength],
    [arm.apiAttempt, human, 'session', frozen.teamId, arm.target.pageId, arm.target.versionId,
      status, sha(response.body), Buffer.byteLength(response.body)])
  } else assert.equal(seen.bodySha256, sha(response.body))
  return seen
}
function originalSource(entry, arm, run) {
  if (knownSource(entry) === 'scheduler') {
    assert.equal(run.dedupe_key, 'scheduled:' + run.delivery_trigger_id + ':' + arm.occurrenceKey)
    assert.equal(run.rule_type, entry === '05.02' ? 'interval' : 'scheduled')
    if (entry === '05.03') assert.equal(run.rule_next_run_at, null)
    if (entry === '05.02') assert.equal(Date.parse(run.rule_next_run_at), Date.parse(arm.occurrenceKey) + 1800000)
  } else if (knownSource(entry) === 'webhook') {
    assert.equal(run.dedupe_key, 'webhook:' + arm.occurrenceKey)
    const endpoint = entry === '06.02' ? 'webhook-signed' : 'webhook-bearer'
    const ingress = one(http.rows, row => row.operation === endpoint && row.triggerId === run.delivery_trigger_id
      && row.status === 202 && row.accepted, 'accepted matching webhook')
    if (ingress.dedupeKey !== undefined) assert.equal(ingress.dedupeKey, arm.occurrenceKey)
    else assert.equal(ingress.bodySha256, sha(JSON.stringify({ data: {
      accepted: true, dedupeKey: arm.occurrenceKey, existing: false, triggerId: run.delivery_trigger_id,
    } })), 'signed webhook acknowledgement body')
  } else if (entry === '03.01') {
    const ingress = one(http.rows, row => row.operation === 'manual-fire' && row.triggerId === run.delivery_trigger_id
      && row.dedupeKey === arm.occurrenceKey, 'signed manual ingress')
    assert.deepEqual([ingress.authenticatedWith, ingress.status, ingress.actor.userId, ingress.actor.teamId],
      ['session', 202, run.manual_invoker, frozen.teamId])
  } else if (entry === '07.01') {
    const ingress = one(http.rows, row => row.operation === 'publish-event' && row.requestId === run.publisher_request
      && row.dedupeKey === arm.occurrenceKey, 'signed original publisher')
    assert.deepEqual([ingress.authenticatedWith, ingress.actor.userId, ingress.actor.teamId, ingress.status, ingress.accepted],
      ['session', arm.publisher, frozen.teamId, 202, true])
    assert.notEqual(run.event_publisher, frozen.ownerUserId)
    const source = 'event:' + ingress.eventType
    assert.deepEqual([run.event_queue_job, run.event_queue_request, run.event_queue_actor, run.event_queue_source],
      [run.publisher_queue_job, ingress.requestId, arm.publisher, source])
    const fresh = dispatch.rows.filter(row => row.queueJobId === run.publisher_queue_job)
    assert.ok(fresh.length, 'fresh publisher authorization')
    for (const witness of fresh) assert.deepEqual(
      [witness.userId, witness.organizationId, witness.teamId, witness.decision],
      [arm.publisher, frozen.organizationId, frozen.teamId, 'allow'])
    return source
  }
  return knownSource(entry)
}
function transition(entry, arm, run) {
  if (!['05.04', '05.06', '16.06'].includes(entry)) return null
  const stage = entry === '05.04' ? 'retry-before' : 'recovery-before'
  const name = 'observer-checkpoint-' + arm.id + '-' + stage
  const scope = json(observer, name + '.scope.json')
  assert.deepEqual([scope.revision, scope.stage, scope.planSha256, scope.checkpointSha256],
    [fixture, stage, planSha, refs.get(name + '.json')])
  assert.equal(sha(raw(observer, name + '.sql')), scope.sqlSha256)
  const check = checked(raw(observer, name + '.json'), scope.snapshotSha256)
  assert.deepEqual([check.role, check.readOnly, check.canWrite, check.threadId, check.delivery.id, check.delivery.revision],
    ['admission_observer', 'on', false, arm.threadId, run.delivery_id, run.admitted_revision])
  assert.ok(Date.parse(check.at) < Date.parse(run.started_at))
  if (entry === '05.04') {
    assert.equal(check.delivery.status, 'failed')
    assert.deepEqual(check.runs, [])
  } else if (entry === '16.06') {
    assert.deepEqual([arm.ingress, arm.expectedPendingDrains, arm.expectedStarts], ['webhook', 1, 1])
    const pending = one(check.pending, row => row.deliveryId === run.delivery_id, 'exact pending webhook delivery')
    assert.equal(pending.triggerId, run.delivery_trigger_id)
    const settled = one(after.pendingReplay, row => row.threadId === arm.threadId, 'exact webhook drain thread')
    assert.ok(settled.pending.every(row => row.sequence !== pending.sequence && row.deliveryId !== pending.deliveryId))
    assert.deepEqual(settled.starts.map(event => [event.runId, event.payloadThreadId]), [[run.run_id, arm.threadId]])
    assert.equal(after.records.find(item => item.run_id === check.runs[0].id)?.status, 'completed')
  } else {
    assert.deepEqual(check.pending, [{ deliveryId: run.delivery_id }])
    assert.equal(after.records.find(item => item.run_id === check.runs[0].id)?.status, 'completed')
  }
  return scope.snapshotSha256
}

function effects(arm, allowed, api, worker, signed, gate, archived) {
  const actual = worker.result
  const preview = actual.outputPreview ?? actual.output
  const provider = actual.provider?.output ?? actual.providerOutput
  const unannotated = preview.replace(/\n\[Retained evidence:[^\n]*\]\s*$/, '')
  if (gate.returned) assert.ok([sha(preview), sha(unannotated)].includes(gate.outputSha256), 'native output hash')
  else assert.equal(gate.errorSha256, sha(arm.expected.workerRefusal), 'native refusal hash')
  const control = allowed ? null : api.entitledControl ?? api.control
  if (!allowed) {
    assert.ok(control, 'distinct entitled target read')
    assert.notEqual(arm.controlUserId, arm.principal)
    signedRead(arm, control, arm.controlUserId, 200)
  }
  let result
  if (arm.operation === 'read-source-page' || arm.operation === ownerlessOperation) {
    const page = JSON.parse((allowed ? api : control).body).data
    assert.equal(page.id, arm.target.pageId)
    assert.equal(page.latestVersion.id, arm.target.versionId)
    if (arm.operation === ownerlessOperation) {
      assert.equal(page.spaceId, arm.expected.ownerlessSpace.id)
      assert.equal(sha(page.latestVersion.body), arm.expected.sourceBodySha256)
    }
    result = /^<p>([^<>]+)<\/p>$/.exec(page.latestVersion.body)?.[1]
  } else if (arm.operation === 'read-source-attachment') {
    const asset = one(after.targets, row => row.page_id === arm.target.pageId && row.version_id === arm.target.versionId,
      'exact attachment')
    assert.deepEqual([asset.attachment_id, asset.storage_key, Number(asset.size_bytes)],
      [arm.effect.attachmentId, arm.effect.key, arm.effect.bytes])
    const opens = (receipt, expected) => assert.deepEqual(
      receipt.reads.map(item => [item.key, item.opened, item.bytesRead]), expected)
    const opened = [[asset.storage_key, true, arm.effect.bytes]]
    opens(archived.storage, allowed ? opened : [])
    opens(api.storage, allowed ? opened : [])
    if (control) opens(control.storage, opened)
    assert.equal(api.protectedBytes, allowed ? arm.effect.bytes : 0)
    result = (allowed ? api : control).body
  } else {
    const id = arm.effect.resourceId
    assert.equal(Boolean(signed.rows?.some(item => item.id === id)), allowed)
    assert.equal(actual.ids.includes(id), allowed)
    assert.equal(actual.provider.ids.includes(id), allowed)
    if (control) assert.ok(control.ids.includes(id))
    result = arm.expected.sentinel ?? id
    if (arm.expected.sentinel) {
      if (allowed) assert.ok(api.content.includes(result) && actual.content.includes(result))
      else assert.ok(control.content.includes(result))
    }
  }
  assert.ok(result)
  assert.equal(sha(result), arm.effect.contentSha256 ?? sha(arm.effect.resourceId))
  if (!allowed) {
    assert.ok(!api.body.includes(result) && !preview.includes(result) && !provider.includes(result), 'forbidden result present')
    assert.ok(preview.includes(arm.workerSignal.value) && provider.includes(arm.workerSignal.value), 'native denied signal')
    return []
  }
  assert.ok(preview.includes(result) && provider.includes(result), 'positive effect absent from worker or provider')
  return [result]
}

function observeArm(arm, operation, entry, observed) {
  assert.equal(observed.status, 'observed', 'component comparator incomplete')
  assert.deepEqual(observed.attempts, { api: arm.apiAttempt, worker: arm.workerAttempt })
  const run = one(after.records, item => item.run_id === observed.runId && item.thread_id === arm.threadId, 'independent run')
  const worker = take(arm.id + '-worker.json')
  assert.equal(worker.run.id, run.run_id)
  assert.deepEqual([run.verified, run.delivery_status, run.status, run.launch_parent_run_id, run.nested_parent_trigger_id],
    [true, 'delivered', 'completed', null, null])
  assert.equal(run.admitted_revision, run.current_revision)
  assert.deepEqual(run.trigger_delivery_ids, [run.delivery_id])
  assert.deepEqual([run.actor_id, run.effective_user ?? run.actor_id, run.runtime_team, run.runtime_org, run.author_id],
    [arm.executionActor, arm.principal, frozen.teamId, frozen.organizationId, arm.configuredBy])
  const invoker = entry === '07.01' ? run.event_publisher : entry === '03.01' ? run.manual_invoker : null
  assert.equal(invoker, arm.invokedBy)
  const source = originalSource(entry, arm, run)
  assert.equal(run.source, source)
  const checkpoint = transition(entry, arm, run)
  assert.deepEqual(worker.frames.map(frame => frame.runId), [run.run_id], 'one physical start')
  if (integrated) assert.deepEqual(after.physicalStarts.filter(event => event.threadId === arm.threadId)
    .map(event => [event.runId, event.payloadThreadId]), [[run.run_id, arm.threadId]])
  const signed = signedRead(arm, observed.api.value, arm.principal, arm.apiSignal.status)
  const gate = one(native.rows, item => item.runId === run.run_id && item.toolCallId === operation, 'live native operation')
  assert.deepEqual([gate.threadId, gate.deliveryId, gate.teamId, gate.organizationId, gate.reader?.userId, gate.reader?.teamId],
    [arm.threadId, run.delivery_id, frozen.teamId, frozen.organizationId, arm.principal, frozen.teamId])
  assert.equal(gate.target.pageId ?? gate.target.spaceId ?? gate.target.historyThreadId, targetOf(arm))
  if (arm.target.versionId) {
    assert.equal(gate.target.versionId, arm.fixtureRevision)
    const target = item => item.page_id === arm.target.pageId && item.version_id === arm.fixtureRevision
    const first = one(before.targets, target, 'frozen version')
    const last = one(after.targets, target, 'settled version')
    if (operation === ownerlessOperation) {
      const shape = arm.expected.ownerlessSpace
      const { owner_space_member: initiallyGranted, owner_space_membership_id: initialId, ...initialShape } = first
      const { owner_space_member: finallyGranted, owner_space_membership_id: finalId, ...finalShape } = last
      assert.deepEqual(initialShape, finalShape)
      assert.deepEqual([last.space_id, last.space_visibility, last.space_owner_user_id, last.space_owner_agent_id,
        last.space_creator_id, last.space_team_id], [shape.id, 'private', null, null, shape.createdBy, shape.teamId])
      const allowed = arm.grant === 'present'
      assert.deepEqual([initiallyGranted, initialId, finallyGranted, finalId],
        [true, arm.expected.membershipId, allowed, allowed ? arm.expected.membershipId : null])
      const grant = take(arm.id + '-admission.json').ownerlessGrant
      assert.deepEqual([grant.space, grant.pageId, grant.versionId, grant.namedMember, grant.grantBefore, grant.grantAtProtectedRead],
        [shape, arm.target.pageId, arm.target.versionId, arm.principal, initialId, finalId])
    } else if (integrated && arm.grant === 'withdrawn') {
      const { owner_space_member: initialGrant, owner_space_membership_id: initialId, ...version } = first
      assert.ok(initialGrant && initialId, 'exact reader held the protected version space grant before dispatch')
      assert.deepEqual(last, { ...version, owner_space_member: false, owner_space_membership_id: null },
        'same version remains after only the exact reader membership is removed')
    } else assert.deepEqual(first, last)
  }
  if (arm.target.query) assert.equal(gate.target.querySha256, sha(arm.target.query))
  const tool = one(run.tool_calls, item => item.id === observed.worker.value.toolCallId, 'durable ToolCall')
  assert.ok(Date.parse(tool.startedAt) <= Date.parse(gate.recordedAt) && Date.parse(gate.completedAt) <= Date.parse(tool.endedAt))
  const values = effects(arm, arm.grant === 'present', observed.api.value, observed.worker.value, signed, gate, worker)
  const raw = [refs.get('batch-results.json'), refs.get(arm.id + '-worker.json'), after.sha256, http.sha256, native.sha256,
    ...(arm.effect.attachmentId ? [streams.sha256] : []), ...(checkpoint ? [checkpoint] : [])]
  return { run, signed, gate, invoker, source, values, raw, durableToolCallId: tool.id }
}


const roles = ['apiDecision', 'apiEffect', 'agentDecision', 'agentEffect', 'start', 'admission']
const plan = { build, fixtureRevision: fixture, cases: [], observers: {} }
const captures = []
const crosswalk = []
for (const source of frozen.cases) {
  const [entry, transport, principalMode, operation, stage, audience] = source.key
  const key = JSON.stringify(source.key)
  if (retained.has(key)) continue
  const dims = { entry, transport, principalMode, operation, stage, audience }
  assert.equal(caseKey(dims), key)
  const witnesses = Object.fromEntries(roles.map(role => [role, entry + '-' + operation + '-' + role]))
  const row = { ...dims, team: frozen.teamId, fixtureRevision: planSha, observers: witnesses }
  const cal = one(calibration.records, item => item.operation === operation, 'calibrated resource')
  const marker = cal.contentSha256 ?? cal.protectedResourceId
  const calValues = { apiDecision: 'HTTP 200', apiEffect: marker, agentDecision: 'target-present',
    agentEffect: marker, start: calibration.physicalStarts + ' physical start', admission: 'verified calibration occurrence' }
  const records = Object.fromEntries(roles.map(role => {
    plan.observers[witnesses[role]] = { role, calibrationDigest: sha(calValues[role]) }
    const capture = { build, observer: witnesses[role], calibration: calValues[role], records: [] }
    captures.push(capture)
    return [role, capture.records]
  }))
  const paired = one(batch.cases, item => item.key === source.key.join('|'), 'raw case')
  for (const arm of source.arms) {
    const state = arm.grant === 'present' ? 'allow' : 'deny'
    const target = arm.effect.resourceId
    const expected = { principal: arm.principal, taskScope: arm.taskScope, targets: { api: target, agent: target },
      attempts: { api: arm.apiAttempt, agent: arm.workerAttempt }, grantRevision: arm.grantRevision, starts: 1,
      signals: { api: 'HTTP ' + arm.apiSignal.status, agent: arm.workerSignal.value },
      lineage: { configuredBy: arm.configuredBy, invokedBy: arm.invokedBy, responsible: arm.responsibleHuman,
        principal: arm.principal, parentTriggerId: null, source: knownSource(entry) },
      ...(state === 'allow' ? { expectedDigest: arm.effect.contentSha256 ?? sha(target) } : {}) }
    row[state] = expected
    const note = { key: source.key, state, fixtureRevision: arm.fixtureRevision, target: arm.target,
      attemptApi: arm.apiAttempt, attemptWorker: arm.workerAttempt }
    try {
      const observed = one(paired.observation, item => item.arm === arm.id, 'raw arm')
      const facts = observeArm(arm, operation, entry, observed)
      const { run, signed, gate, invoker } = facts
      expected.lineage.source = facts.source
      const add = (role, side, fields) => records[role].push({
        receiptId: expected.attempts[side] + '-' + role, attempt: expected.attempts[side],
        requestId: side === 'api' ? signed.requestId : gate.requestId,
        principal: side === 'api' ? signed.actor.userId : gate.reader.userId, team: frozen.teamId,
        taskScope: arm.threadId, fixtureRevision: planSha, target, grantRevision: arm.grantRevision,
        operation, ...fields, raw: facts.raw,
      })
      add('apiDecision', 'api', { decision: arm.apiSignal.decision, signal: 'HTTP ' + signed.status })
      add('apiEffect', 'api', { results: facts.values, forbidden: [] })
      add('agentDecision', 'agent', { decision: arm.workerSignal.decision, signal: arm.workerSignal.value })
      add('agentEffect', 'agent', { results: facts.values, forbidden: [] })
      add('start', 'agent', { ...dims, executionIds: [run.run_id] })
      add('admission', 'agent', { executions: [{ executionId: run.run_id, triggerId: run.delivery_trigger_id,
        rootTriggerId: run.nested_root_trigger_id ?? run.delivery_trigger_id, parentTriggerId: run.nested_parent_trigger_id,
        occurrenceId: run.delivery_id, responsible: run.effective_user ?? run.actor_id, configuredBy: run.author_id,
        invokedBy: invoker, source: run.source, principal: gate.reader.userId }] })
      Object.assign(note, { matched: true, runId: run.run_id, deliveryId: run.delivery_id,
        apiRequestId: signed.requestId, workerRequestId: gate.requestId,
        durableToolCallId: facts.durableToolCallId, evidence: facts.raw })
    } catch (error) {
      Object.assign(note, { matched: false, gap: error.message.split('\n')[0],
        location: error.stack?.split('\n').find(line => line.includes('score-private-trigger-bulk.mjs'))?.trim().split('/').at(-1) })
    }
    crosswalk.push(note)
  }
  plan.cases.push(row)
}
assert.equal(plan.cases.length, integrated ? 60 : seal ? 3 : 38)
mkdirSync(output)
const save = (name, value) => {
  const bytes = JSON.stringify(value, null, 2) + '\n'
  writeFileSync(join(output, name), bytes, { flag: 'wx', mode: 0o600 })
  return { file: name, sha256: sha(bytes) }
}
const planRef = save('plan.json', plan)
const captureRef = save('index.json', { files: captures.map(value => save(value.observer + '.json', value)) })
const result = score(inventory, plan, captures)
const resultRef = save('result.json', result)
const passed = new Set([...retained, ...result.results.filter(item => item.verdict === 'PASS').map(item => item.key)])
const combinedRef = save('combined.json', { sourceRevision: build, inventorySha, priorSha, resultRef,
  formalPassed: passed.size, qualifiedMissing: inventory.cases.filter(row => !passed.has(caseKey(row))).length,
  retainedPasses: [...retained], newResults: result.results })
const crosswalkRef = save('crosswalk.json', { fixture, product: build, planSha, indexSha, evaluatorSha: sha(evaluator), crosswalk })
const failures = crosswalk.filter(item => !item.matched)
console.log(JSON.stringify({ planRef, captureRef, resultRef, combinedRef, crosswalkRef, passed: passed.size,
  newPassed: passed.size - retained.size, unmatchedArms: failures.length,
  reasons: [...new Set(failures.map(item => item.location + ' ' + item.gap))] }))
