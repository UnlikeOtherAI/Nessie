import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [subject, observer, output] = process.argv.slice(2)
assert.ok(output)
const sha = data => createHash('sha256').update(data).digest('hex')
const read = (dir, file) => readFileSync(join(dir, file))
const json = (dir, file) => JSON.parse(read(dir, file))
const ndjson = (file) => read(observer, file).toString().trim().split('\n').map(JSON.parse)
const ready = json(subject, 'calibration-ready.json')
const frozen = read(observer, 'frozen-plan.json')
assert.equal(sha(frozen), ready.plan.sha256)
const plan = JSON.parse(frozen)
const raw = read(subject, 'calibration.json')
assert.equal(sha(raw), ready.calibration.sha256)
const receipt = JSON.parse(raw)
assert.deepEqual(receipt.plan, ready.plan)
const snapshotBytes = read(observer, 'after-calibration.json')
const scope = json(observer, 'after-calibration.scope.json')
assert.equal(sha(snapshotBytes), scope.snapshotSha256)
assert.equal(scope.planSha256, ready.plan.sha256)
assert.equal(scope.markerSha256, sha(read(subject, 'calibration-ready.json')))
const snapshot = JSON.parse(snapshotBytes)
assert.deepEqual([snapshot.role, snapshot.readOnly, snapshot.canWrite], ['admission_observer', 'on', false])
const admitted = snapshot.records.find(run => run.run_id === receipt.runId)
assert.ok(admitted?.verified && admitted.started_at && admitted.status === 'completed')
assert.equal(admitted.thread_id, plan.calibration.threadId)
assert.equal(admitted.delivery_status, 'delivered')
assert.equal(admitted.dedupe_key, 'webhook:' + plan.calibration.occurrenceKey)
assert.deepEqual(admitted.trigger_delivery_ids, [admitted.delivery_id])
const worker = json(subject, 'calibration-allow-worker.json')
assert.equal(worker.run.id, admitted.run_id)
assert.equal(worker.frames.length, plan.calibration.expectedStarts)
assert.equal(worker.frames[0].runId, admitted.run_id)

const http = ndjson('private-matrix-http.ndjson')
const streams = ndjson('bulk-http-stream.ndjson')
const native = ndjson('bulk-native-resource.ndjson')
const distinct = (rows, predicate, label) => {
  const matches = rows.filter(predicate)
  assert.equal(matches.length, 1, label)
  return matches[0]
}
const records = []
const expectedNames = ['read-source-page', 'read-source-attachment', 'list-entitled-items', 'search-entitled-items',
  'read-preview', 'read-conversation']
const ownerlessOperation = 'read-ownerless-page-under-exact-private-space-membership'
if (plan.cases.some(row => row.key[3] === ownerlessOperation)) expectedNames.push(ownerlessOperation)
assert.deepEqual(receipt.operations.map(row => row.operation).sort(), [...expectedNames].sort())
for (const expected of plan.calibration.operations) {
  const seen = distinct(receipt.operations, row => row.operation === expected.operation, 'calibration operation')
  const { api, worker: result, ...observedContract } = seen
  assert.deepEqual(observedContract, expected)
  const signed = distinct(http, row => row.attempt === expected.apiAttempt && row.requestId === api.requestId,
    'independent signed calibration request')
  assert.deepEqual([signed.authenticatedWith, signed.actor.userId, signed.actor.teamId, signed.actor.organizationId, signed.status],
    ['session', plan.ownerUserId, plan.teamId, plan.organizationId, expected.apiSignal.status])
  const { target, effect } = expected
  const resource = target.pageId ?? target.spaceId ?? target.threadId
  assert.equal(signed.pageId ?? signed.spaceId ?? signed.threadId, resource)
  const gate = distinct(native, row => row.runId === admitted.run_id && row.toolCallId === expected.operation,
    'independent native calibration result')
  assert.deepEqual([gate.returned, gate.threadId, gate.deliveryId, gate.reader.userId, gate.reader.teamId],
    [true, plan.calibration.threadId, admitted.delivery_id, plan.ownerUserId, plan.teamId])
  assert.equal(gate.target.pageId ?? gate.target.spaceId ?? gate.target.historyThreadId, resource)
  if (target.versionId) assert.equal(gate.target.versionId, target.versionId)
  if (target.query) {
    assert.equal(gate.target.querySha256, sha(target.query))
    assert.equal(signed.querySha256, sha(target.query))
  }
  const tool = distinct(admitted.tool_calls, row => row.id === result.toolCallId, 'stored calibration ToolCall')
  assert.ok(Date.parse(tool.startedAt) <= Date.parse(gate.recordedAt) && Date.parse(gate.completedAt) <= Date.parse(tool.endedAt))
  const projection = result.result
  const originalToolText = projection.outputPreview ?? projection.output
  const textBeforeAnnotation = originalToolText.replace(/\n\[Retained evidence:[^\n]*\]\s*$/, '')
  assert.ok([sha(originalToolText), sha(textBeforeAnnotation)].includes(gate.outputSha256),
    'Native output digest differs from the durable projection')
  if (expected.operation === 'read-source-attachment') {
    const stream = distinct(streams, row => row.requestId === signed.requestId, 'independent version stream')
    assert.deepEqual([stream.status, stream.versionId, stream.sha256, stream.byteLength],
      [200, target.versionId, effect.contentSha256, effect.bytes])
    assert.equal(sha(api.body), stream.sha256)
  } else {
    assert.equal(signed.bodySha256, sha(api.body))
    if (expected.operation === 'read-source-page' || expected.operation === ownerlessOperation) {
      if (expected.operation === ownerlessOperation) {
        const shape = distinct(snapshot.targets, row => row.page_id === target.pageId && row.version_id === target.versionId,
          'independent ownerless calibration shape')
        assert.deepEqual([shape.space_visibility, shape.space_owner_user_id, shape.owner_space_member], ['private', null, true])
        assert.equal(shape.space_owner_agent_id, null)
        assert.equal(shape.space_team_id, plan.teamId)
        const space = expected.expected.ownerlessSpace
        assert.equal(shape.space_id, target.spaceId ?? space.id)
        if (space.createdBy) assert.equal(shape.space_creator_id, space.createdBy)
        assert.equal(shape.owner_space_membership_id, expected.expected.membershipId)
      }
      const version = JSON.parse(api.body).data.latestVersion
      assert.equal(version.id, target.versionId)
      const content = /^<p>([^<>]+)<\/p>$/.exec(version.body)?.[1]
      assert.equal(sha(content), effect.contentSha256)
      assert.ok(projection.providerOutput.includes(content))
    } else {
      assert.ok(signed.rows.some(row => row.id === effect.resourceId))
      assert.ok(projection.ids.includes(effect.resourceId))
      assert.ok(projection.provider.ids.includes(effect.resourceId))
      if (expected.expected.sentinel) {
        assert.equal(sha(expected.expected.sentinel), effect.contentSha256)
        assert.ok(api.content.includes(expected.expected.sentinel))
        assert.ok(projection.content.includes(expected.expected.sentinel))
        assert.ok(projection.provider.content.includes(expected.expected.sentinel))
      }
    }
  }
  records.push({ operation: expected.operation, apiAttempt: expected.apiAttempt, workerAttempt: expected.workerAttempt,
    signedRequestId: signed.requestId, nativeRequestId: gate.requestId, durableToolCallId: tool.id,
    protectedResourceId: effect.resourceId, contentSha256: effect.contentSha256 })
}
const packet = { fixtureRevision: plan.sourceRevision, plan: ready.plan, calibration: ready.calibration,
  admissionSnapshotSha256: scope.snapshotSha256, runId: admitted.run_id, deliveryId: admitted.delivery_id,
  physicalStarts: worker.frames.length, records }
const result = JSON.stringify(packet, null, 2) + '\n'
writeFileSync(output, result, { flag: 'wx', mode: 0o600 })
console.log(JSON.stringify({ calibrationSha256: sha(raw), independentCalibrationSha256: sha(result) }))
