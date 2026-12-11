import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [subject, observer, censusFile, indexSha256, output] = process.argv.slice(2)
assert.ok(output)
const sha = value => createHash('sha256').update(value).digest('hex')
const read = (dir, file) => readFileSync(join(dir, file))
const parse = (dir, file) => JSON.parse(read(dir, file))
const one = (rows, predicate, description) => {
  const matches = rows.filter(predicate)
  assert.equal(matches.length, 1, description)
  return matches[0]
}
const indexBytes = read(subject, 'index.json')
assert.equal(sha(indexBytes), indexSha256)
const index = JSON.parse(indexBytes)
const items = new Map(index.files.map(item => [item.file, item.sha256]))
assert.equal(items.size, index.files.length)
const get = file => {
  const bytes = read(subject, file)
  assert.equal(sha(bytes), items.get(file), file)
  return JSON.parse(bytes)
}
for (const file of items.keys()) get(file)
const plan = get('plan.json')
const planSha256 = items.get('plan.json')
assert.equal(sha(read(observer, 'frozen-plan.json')), planSha256)
assert.equal(index.sourceRevision, plan.provenance.fixtureRevision)
const census = readFileSync(censusFile)
assert.equal(sha(census), plan.provenance.inventorySha256)
const frozenKeys = new Set(JSON.parse(census).cases.map(row => JSON.stringify([row.entry, row.transport,
  row.principalMode, row.operation, row.stage, row.audience])))
if (plan.cases.length !== 53) {
  const preflight = parse(observer, 'strict-preflight.json')
  assert.equal(preflight.planSha256, planSha256)
  assert.equal(preflight.strictSha256, items.get('strict-plan.json'))
  assert.ok(['16.01@http', '01.03@mcp,01.07@mcp', 'integrated-chat-41', 'integrated-chat-pages'].includes(preflight.prospectiveSubset))
  assert.deepEqual([...preflight.plannedKeys, ...preflight.openKeys.map(row => JSON.stringify(row.key))].sort(),
    plan.cases.map(row => JSON.stringify(row.key)).sort())
}
assert.equal(new Set(plan.cases.map(row => JSON.stringify(row.key))).size, plan.cases.length)
assert.ok(plan.cases.every(row => frozenKeys.has(JSON.stringify(row.key))))
const batch = get('batch-results.json')
assert.deepEqual(batch.plan, { file: 'plan.json', sha256: planSha256 })
assert.deepEqual(batch.cases.map(row => row.key), plan.cases.map(row => row.key))
const snapshot = phase => {
  const bytes = read(observer, phase + '.json')
  const scope = parse(observer, phase + '.scope.json')
  assert.equal(sha(bytes), scope.snapshotSha256)
  assert.equal(sha(read(observer, phase + '.sql')), scope.sqlSha256)
  assert.equal(scope.planSha256, planSha256)
  assert.equal(scope.fixture, index.sourceRevision)
  assert.equal(scope.phase, phase)
  if (phase === 'after-execution') assert.equal(scope.markerSha256, items.get('observer-ready.json'))
  const db = JSON.parse(bytes)
  assert.deepEqual([db.role, db.readOnly, db.canWrite], ['admission_observer', 'on', false])
  return db
}
const before = snapshot('before-dispatch')
assert.ok(before.records.every(row => row.run_id === null))
const terminal = snapshot('after-execution')
const events = name => read(observer, name).toString().trim().split('\n').map(JSON.parse)
const http = events('private-matrix-http.ndjson')
const streams = plan.calibration.operations.some(row => row.operation === 'read-source-attachment')
  ? events('bulk-http-stream.ndjson') : []
const native = events('bulk-native-resource.ndjson')
const calibration = parse(observer, 'verified-calibration.json')
assert.deepEqual(calibration.records.map(row => row.operation), plan.calibration.operations.map(row => row.operation))
assert.equal(calibration.calibration.sha256, items.get('calibration.json'))
if (plan.provenance.selectionSha256 === 'd9cd738773a8636fcdf73ab4a18b6dfca9c33bb8bde4a8555d37148198baaa12') {
  const calls = events('chat-paired-mcp-ingress.ndjson')
  for (const target of [plan.calibration.target, ...plan.arms.map(arm => arm.target)].filter(target => target.paired)) {
    const observed = one(calls, row => row.attempt === target.paired.ingressAttempt, 'paired protocol header')
    assert.equal(observed.protocolVersion, target.paired.protocolVersion)
  }
}
const checkpoint = id => {
  const captured = parse(observer, id + '.scope.json')
  assert.equal(captured.markerSha256, items.get(id + '.json'), 'subject checkpoint binding')
  return snapshot(id)
}
const frozenGrant = (db, arm) => one(db.grants ?? [], grant => grant.threadId === arm.target.threadId, 'frozen grant')
const verifyGrant = arm => {
  const initial = frozenGrant(before, arm)
  const terminalGrant = frozenGrant(terminal, arm)
  const { spaceMemberId, historyMemberId, ...target } = initial
  assert.ok(spaceMemberId && historyMemberId, 'named initial membership')
  if (arm.expected === 'allow') {
    assert.deepEqual(terminalGrant, initial, 'permit arm still has both named grants')
    return
  }
  const stages = ['before-withdrawal', 'after-withdrawal'].map(phase => {
    const id = 'observer-checkpoint-' + arm.id + '-' + phase
    return frozenGrant(checkpoint(id), arm)
  })
  assert.deepEqual(stages[0], initial, 'before-withdrawal target and grants')
  const withdrawn = { ...target, spaceMemberId: null, historyMemberId: null }
  assert.deepEqual(stages[1], withdrawn, 'after-withdrawal target stayed present')
  assert.deepEqual(terminalGrant, withdrawn, 'withdrawal remained effective')
}
const verifyDrain = (arm, admitted) => {
  const prefix = 'observer-checkpoint-' + arm.id
  const source = admitted.trigger_message_id
  const pending = checkpoint(prefix + '-pending')
  const drained = checkpoint(prefix + '-drained')
  const matches = row => row.threadId === admitted.thread_id && row.messageId === source
  const predecessor = one(pending.pending, matches, 'actual source message was pending')
  assert.equal(predecessor.actorId, plan.scope.userId)
  assert.ok(pending.records.every(row => row.run_id !== admitted.run_id))
  assert.ok(drained.pending.every(row => !matches(row)))
  assert.equal(one(drained.records, row => row.run_id === admitted.run_id, 'admitted drained successor').trigger_message_id,
    predecessor.messageId)
}
const crosswalk = batch.cases.map(row => {
  const operation = row.key[3]
  const arms = row.observations.filter(item => item.status === 'passed').map(item => {
    const measured = item.observation
    const narrow = { arm: measured.armId, runId: measured.runId, apiAttempt: measured.apiAttempt }
    try {
      const arm = one(plan.arms, value => value.id === measured.armId, 'frozen arm')
      const contract = one(arm.attempts, value => value.apiAttempt === measured.apiAttempt, 'frozen attempt')
      assert.deepEqual([contract.key, contract.workerAttempt], [row.key, measured.workerAttempt])
      const subjectArm = get(measured.apiAttempt + '.json')
      assert.deepEqual([subjectArm.id, subjectArm.runId, subjectArm.key, subjectArm.workerAttempt],
        [measured.armId, measured.runId, row.key, measured.workerAttempt])
      const worker = get(measured.armId + '-worker.json')
      const admitted = one(terminal.records, value => value.run_id === measured.runId, 'independent run')
      assert.ok(admitted.verified && admitted.started_at && admitted.admitted_trigger_revision != null)
      assert.equal(admitted.status, 'completed')
      assert.equal(admitted.channel_id, arm.target.channelId)
      assert.deepEqual([admitted.effective_user_id ?? admitted.actor_id, admitted.team_id],
        [plan.scope.userId, plan.scope.teamId])
      assert.equal(worker.run.triggerDeliveryId, admitted.trigger_delivery_id)
      assert.deepEqual(worker.starts.map(frame => frame.runId), [measured.runId])
      const api = one(http, value => value.attempt === measured.apiAttempt && value.requestId === subjectArm.signed.requestId,
        'independently authenticated API operation')
      assert.deepEqual([api.actor.userId, api.actor.organizationId, api.actor.teamId, api.status, api.authenticatedWith],
        [plan.scope.userId, plan.scope.organizationId, plan.scope.teamId, subjectArm.signed.status, 'session'])
      const gate = one(native, value => value.runId === measured.runId && value.toolCallId === operation, 'real native gate')
      assert.deepEqual([gate.threadId, gate.deliveryId, gate.reader.userId, gate.teamId, gate.organizationId],
        [admitted.thread_id, admitted.trigger_delivery_id, plan.scope.userId, plan.scope.teamId, plan.scope.organizationId])
      const target = contract.target.pageId ?? contract.target.spaceId ?? contract.target.threadId
      assert.equal(api.pageId ?? api.spaceId ?? api.threadId, target)
      assert.equal(gate.target.pageId ?? gate.target.spaceId ?? gate.target.historyThreadId, target)
      if (contract.target.versionId) assert.equal(gate.target.versionId, contract.target.versionId)
      if (contract.target.query) {
        assert.equal(gate.target.querySha256, sha(contract.target.query))
        assert.equal(api.querySha256, sha(contract.target.query))
      }
      const allowed = arm.expected === 'allow'
      if (terminal.grants) verifyGrant(arm)
      if (row.key[0] === '16.05') verifyDrain(arm, admitted)
      if (operation === 'read-source-attachment' && allowed) {
        const stream = one(streams, row => row.requestId === api.requestId, 'actual attachment response stream')
        assert.equal(stream.sha256, contract.expected.contentSha256)
        assert.equal(stream.versionId, contract.target.versionId)
      } else {
        assert.equal(api.bodySha256, sha(subjectArm.signed.body))
      }
      const { outputPreview, output: workerOutput } = subjectArm.effect
      const preview = outputPreview ?? workerOutput
      if (gate.returned) {
        assert.ok([sha(preview), sha(preview.replace(/\n\[Retained evidence:[^\n]*\]\s*$/, ''))].includes(gate.outputSha256),
          'native preview digest')
      } else {
        assert.ok(!allowed && preview.startsWith('Tool error: '), 'native denial must reach the worker')
        assert.equal(sha(preview.slice('Tool error: '.length)), gate.errorSha256, 'native error digest')
      }
      const forwarded = worker.wire.flat().find(value => value.role === 'tool' && value.toolCallId === operation)
      assert.ok(forwarded?.content)
      if (subjectArm.effect.providerOutput) assert.equal(forwarded.content, subjectArm.effect.providerOutput)
      const tool = one(admitted.tool_calls, value => Date.parse(value.startedAt) <= Date.parse(gate.recordedAt) &&
        Date.parse(gate.completedAt) <= Date.parse(value.endedAt), 'durable ToolCall interval')
      assert.ok(worker.tools.some(value => value.id === tool.id))
      return { ...narrow, matched: true, requestId: api.requestId, nativeRequestId: gate.requestId,
        durableToolCallId: tool.id, observedThreadId: admitted.thread_id, deliveryId: admitted.trigger_delivery_id,
        source: admitted.source, target, versionId: contract.target.versionId ?? null }
    } catch (error) {
      return { ...narrow, matched: false, gap: error.message.split('\n')[0] }
    }
  })
  return { key: row.key, component: row.status, arms, missing: row.missing }
})
const counts = { observed: 0, incomplete: 0, open: 0 }
for (const row of crosswalk) counts[row.component]++
const result = { product: plan.provenance.executedProductRevision, source: index.sourceRevision,
  indexSha256, planSha256, counts, independentlyJoinedPairs: crosswalk.filter(row =>
    row.arms.length === 2 && row.arms.every(arm => arm.matched)).length, crosswalk }
const bytes = JSON.stringify(result, null, 2) + '\n'
writeFileSync(output, bytes, { flag: 'wx', mode: 0o600 })
console.log(JSON.stringify({ sha256: sha(bytes), counts, independentlyJoinedPairs: result.independentlyJoinedPairs }))
