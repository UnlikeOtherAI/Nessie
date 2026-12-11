import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [subject, observer, output] = process.argv.slice(2)
assert.ok(output)
const read = (dir, name) => readFileSync(join(dir, name))
const json = (dir, name) => JSON.parse(read(dir, name))
const sha = data => createHash('sha256').update(data).digest('hex')
const events = name => read(observer, name).toString().trim().split('\n').map(JSON.parse)
const ready = json(subject, 'calibration-ready.json')
const frozen = read(observer, 'frozen-plan.json')
const calibrationBytes = read(subject, 'calibration.json')
assert.equal(sha(frozen), ready.plan.sha256)
assert.equal(sha(calibrationBytes), ready.calibration.sha256)
const plan = JSON.parse(frozen)
const calibration = JSON.parse(calibrationBytes)
assert.deepEqual(calibration.plan, ready.plan)
const scope = json(observer, 'after-calibration.scope.json')
const sql = read(observer, 'after-calibration.json')
assert.equal(sha(sql), scope.snapshotSha256)
assert.equal(scope.planSha256, ready.plan.sha256)
assert.equal(scope.markerSha256, sha(read(subject, 'calibration-ready.json')))
const db = JSON.parse(sql)
assert.deepEqual([db.role, db.readOnly, db.canWrite], ['admission_observer', 'on', false])
const admitted = db.records.find(row => row.run_id === calibration.runId)
assert.ok(admitted?.verified && admitted.started_at && admitted.status === 'completed')
assert.equal(admitted.thread_id, plan.calibration.target.threadId)
const completed = json(subject, plan.calibration.id + '-worker.json')
assert.equal(completed.run.id, admitted.run_id)
assert.deepEqual(completed.starts.map(frame => frame.runId), [admitted.run_id])
let physicalStart
if (db.physicalStarts) {
  const trace = read(observer, 'chat-physical-starts.ndjson')
  const starts = trace.toString().trim().split('\n').map(JSON.parse)
  assert.equal(starts.length, 1)
  assert.equal(db.physicalStarts.length, 1)
  const [live] = starts
  const [stored] = db.physicalStarts
  assert.deepEqual([live.schema, live.event, live.runId, live.threadId, live.payloadThreadId, String(live.sequence)],
    ['nessie.chat-physical-start.v1', 'stream.start', stored.runId, stored.threadId, stored.payloadThreadId, stored.sequence])
  assert.deepEqual([stored.runId, stored.threadId, stored.payloadThreadId, Date.parse(stored.storedAt)],
    [admitted.run_id, admitted.thread_id, admitted.thread_id, Date.parse(live.storedAt)])
  physicalStart = { runId: live.runId, threadId: live.threadId, sequence: stored.sequence, traceSha256: sha(trace) }
}
const signedEvents = events('private-matrix-http.ndjson')
const streamEvents = plan.calibration.operations.some(row => row.operation === 'read-source-attachment')
  ? events('bulk-http-stream.ndjson') : []
const nativeEvents = events('bulk-native-resource.ndjson')
const one = (list, test, label) => {
  const matches = list.filter(test)
  assert.equal(matches.length, 1, label)
  return matches[0]
}
let pairedIngress
if (plan.calibration.transport === 'mcp') {
  const contract = plan.calibration.target.paired
  const trace = read(observer, 'chat-paired-mcp-ingress.ndjson')
  const witness = one(trace.toString().trim().split('\n').map(JSON.parse), row => row.attempt === contract.ingressAttempt,
    'actual paired positive control')
  assert.equal(witness.rpcId, witness.responseRpcId)
  if (contract.protocolVersion) assert.equal(witness.protocolVersion, contract.protocolVersion)
  assert.deepEqual([witness.transportStatus, witness.rpcAccepted, witness.requestedThreadId, witness.returnedMessageId,
    witness.sponsor.kind, witness.sponsor.userId, witness.sponsor.organizationId, witness.sponsor.teamId],
    [200, true, admitted.thread_id, admitted.trigger_message_id, 'user', contract.userId, contract.organizationId, contract.teamId])
  const credential = one(db.pairedCredentials, row => row.id === contract.credentialId, 'exact credential SQL')
  assert.deepEqual([witness.credential.id, witness.credential.userId, witness.credential.scopes, witness.credential.allTeams,
    admitted.trigger_message_user_id, admitted.ingress_actor_id, admitted.ingress_team_id, admitted.ingress_request_id],
  [contract.credentialId, contract.userId, contract.scopes, false, contract.userId, contract.userId, contract.teamId, witness.requestId])
  assert.ok(!credential.revokedAt && Date.parse(credential.expiresAt) > Date.parse(admitted.started_at))
  pairedIngress = { credentialId: credential.id, userId: credential.userId, teamId: credential.teamId,
    requestId: witness.requestId, messageId: admitted.trigger_message_id, traceSha256: sha(trace) }
}
const records = []
const required = new Set(plan.provenance.selectionSha256 === 'd9cd738773a8636fcdf73ab4a18b6dfca9c33bb8bde4a8555d37148198baaa12' ? ['read-source-page'] : ['read-source-page', 'read-source-attachment', 'list-entitled-items', 'search-entitled-items',
  'read-preview', 'read-conversation'])
for (const planned of plan.calibration.operations) {
  assert.ok(required.delete(planned.operation))
  const result = one(calibration.results, item => item.operation === planned.operation, 'calibration operation')
  const { api, worker, ...contract } = result
  assert.deepEqual(contract, planned)
  const signed = one(signedEvents, row => row.attempt === planned.apiAttempt && row.requestId === api.requestId,
    'actual signed calibration GET or POST')
  assert.deepEqual([signed.status, signed.authenticatedWith, signed.actor.userId, signed.actor.teamId, signed.actor.organizationId],
    [200, 'session', plan.scope.userId, plan.scope.teamId, plan.scope.organizationId])
  const expectedTarget = planned.target.pageId ?? planned.target.spaceId ?? planned.target.threadId
  assert.equal(signed.pageId ?? signed.spaceId ?? signed.threadId, expectedTarget)
  const gate = one(nativeEvents, row => row.runId === admitted.run_id && row.toolCallId === planned.operation,
    'actual native calibration gate')
  assert.deepEqual([gate.returned, gate.threadId, gate.deliveryId, gate.reader.userId, gate.reader.teamId],
    [true, admitted.thread_id, admitted.trigger_delivery_id, plan.scope.userId, plan.scope.teamId])
  assert.equal(gate.target.pageId ?? gate.target.spaceId ?? gate.target.historyThreadId, expectedTarget)
  if (planned.target.versionId) assert.equal(gate.target.versionId, planned.target.versionId)
  if (planned.target.query) {
    assert.equal(gate.target.querySha256, sha(planned.target.query))
    assert.equal(signed.querySha256, sha(planned.target.query))
  }
  const text = worker.outputPreview ?? worker.output
  assert.ok([sha(text), sha(text.replace(/\n\[Retained evidence:[^\n]*\]\s*$/, ''))].includes(gate.outputSha256))
  if (planned.operation === 'read-source-attachment') {
    const stream = one(streamEvents, row => row.requestId === signed.requestId, 'independent calibration attachment stream')
    assert.deepEqual([stream.status, stream.versionId, stream.sha256, stream.byteLength], [200, planned.target.versionId,
      planned.expected.contentSha256, Buffer.byteLength(api.body)])
    assert.equal(stream.sha256, sha(api.body))
  } else {
    assert.equal(signed.bodySha256, sha(api.body))
    if (planned.operation === 'read-source-page') {
      const version = JSON.parse(api.body).data.latestVersion
      assert.equal(version.id, planned.target.versionId)
      const content = /^<p>([^<>]+)<\/p>$/.exec(version.body)?.[1]
      assert.equal(sha(content), planned.expected.contentSha256)
      assert.ok(worker.providerOutput.includes(content))
    } else {
      const id = planned.expected.resourceId
      assert.ok(signed.rows.some(row => row.id === id))
      assert.ok(worker.ids.includes(id) && worker.provider.ids.includes(id))
      if (planned.expected.sentinel) {
        assert.ok(api.content.includes(planned.expected.sentinel))
        assert.ok(worker.content.includes(planned.expected.sentinel) && worker.provider.content.includes(planned.expected.sentinel))
      }
    }
  }
  records.push({ operation: planned.operation, attempt: planned.apiAttempt, requestId: signed.requestId,
    workerRequestId: gate.requestId, toolCallId: gate.toolCallId, protectedResourceId: planned.expected.resourceId })
}
assert.equal(required.size, 0)
const result = JSON.stringify({ plan: ready.plan, calibration: ready.calibration, snapshotSha256: scope.snapshotSha256,
  runId: admitted.run_id, starts: completed.starts.length, ...(physicalStart ? { physicalStart } : {}),
  ...(pairedIngress ? { pairedIngress } : {}), records }, null, 2) + '\n'
writeFileSync(output, result, { flag: 'wx', mode: 0o600 })
console.log(JSON.stringify({ calibrationSha256: sha(calibrationBytes), verificationSha256: sha(result) }))
