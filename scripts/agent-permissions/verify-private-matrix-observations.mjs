import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [subject, observer, expectedIndexHash, output] = process.argv.slice(2)
assert.ok(subject && observer && output)
const productRevision = 'bff1fa9e81414dd5dbcb53242abcad8604abacb7'
const inventorySha256 = '9bb7d978a0382b3a5ad6a28ae94e9347b65b5b3df8b1bbae0763bb71db991101'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const read = (directory, file) => readFileSync(join(directory, file))
const packet = (directory, file) => JSON.parse(read(directory, file))
const indexBytes = read(subject, 'index.json')
const indexHash = hash(indexBytes)
assert.equal(indexHash, expectedIndexHash)
const index = JSON.parse(indexBytes)
const refs = new Map(index.files.map(ref => [ref.file, ref.sha256]))
assert.equal(refs.size, index.files.length)
for (const [file, digest] of refs) assert.equal(hash(read(subject, file)), digest, file)
const plan = packet(subject, 'plan.json')
const planHash = refs.get('plan.json')
assert.equal(hash(read(observer, 'frozen-plan.json')), planHash)
const snapshots = Object.fromEntries(['before-dispatch', 'after-execution'].map(phase => {
  const scope = packet(observer, phase + '.scope.json')
  const bytes = read(observer, phase + '.json')
  assert.equal(scope.phase, phase)
  assert.equal(scope.productRevision, productRevision)
  assert.equal(scope.inventorySha256, inventorySha256)
  assert.equal(scope.fixtureRevision, index.sourceRevision)
  assert.equal(scope.planSha256, planHash)
  assert.equal(scope.captureSha256, hash(bytes))
  assert.equal(scope.sqlSha256, hash(read(observer, phase + '.sql')))
  assert.equal(read(observer, phase === 'before-dispatch' ? 'plan-ack' : 'observer-ack').toString().trim(),
    phase === 'before-dispatch' ? planHash : scope.captureSha256)
  if (phase === 'after-execution') assert.equal(scope.markerSha256, refs.get('observer-ready.json'))
  const data = JSON.parse(bytes)
  assert.deepEqual([data.role, data.readOnly, data.canWrite], ['admission_observer', 'on', false])
  return [phase, { scope, data }]
}))
assert.ok(snapshots['before-dispatch'].data.records.every(run => run.run_id === null))
assert.ok(Date.parse(snapshots['before-dispatch'].data.at) <= Date.parse(snapshots['after-execution'].data.at))
const after = snapshots['after-execution'].data
const files = new Map()
const raw = (dir, file) => {
  const bytes = read(dir, file)
  files.set(file, hash(bytes))
  return bytes.toString().trim().split('\n').map(JSON.parse)
}
const http = raw(observer, 'private-matrix-http.ndjson')
const nativeSource = existsSync(join(observer, 'worker-page-reader.ndjson')) ? observer : subject
const gates = raw(nativeSource, 'worker-page-reader.ndjson')
const freshPath = 'event-publisher-dispatch.ndjson'
const fresh = existsSync(join(observer, freshPath)) ? raw(observer, freshPath) : []
const rows = plan.rows.flatMap(row => row.arms ? row.arms.map(arm => ({ ...row.key, ...arm })) : [row])
const one = (items, predicate, label) => {
  const matched = items.filter(predicate)
  assert.equal(matched.length, 1, label)
  return matched[0]
}
const canonicalParagraph = body => /^<p>([^<>]+)<\/p>$/.exec(body)?.[1]
const marker = new Map()
for (const row of rows.filter(row => row.state === 'allow')) {
  const name = row.entry + '-allow-api.json'
  if (!refs.has(name)) continue
  const { request } = packet(subject, name)
  if (request.status !== 200) continue
  const bytes = row.attachmentId ? request.body : canonicalParagraph(JSON.parse(request.body).data.latestVersion.body)
  assert.equal(hash(bytes), row.expectedContentSha256)
  marker.set(row.entry, bytes)
}
const result = rows.map(row => {
  const { entry, state } = row
  const label = entry + '-' + state
  try {
    const artifact = suffix => {
      const file = label + '-' + suffix + '.json'
      assert.ok(refs.has(file), 'Missing indexed ' + file)
      const data = packet(subject, file)
      assert.deepEqual(data.plan, { file: 'plan.json', sha256: planHash })
      assert.deepEqual(data.attempts, row.attempts)
      return data
    }
    const fullKey = JSON.stringify([row.entry, row.transport, row.principalMode, row.operation, row.stage, row.audience])
    assert.ok(!snapshots['before-dispatch'].scope.unmatchedKeys.includes(fullKey), 'Full key absent from the frozen census')
    const admission = artifact('admission')
    const decision = artifact('worker-decision')
    const effect = artifact('worker-effect')
    const api = artifact('api')
    const start = artifact('starts')
    const run = one(after.records, item => item.run_id === decision.runId
      && item.thread_id === row.threadId, 'Exact SQL run')
    assert.equal(Boolean(admission.currentGrant), state !== 'deny')
    const admissionDeliveries = admission.deliveries ?? [admission.delivery]
    assert.ok(admissionDeliveries.some(delivery => delivery.id === run.delivery_id))
    assert.deepEqual(run.trigger_delivery_ids, [run.delivery_id])
    assert.equal(run.verified, true)
    assert.ok(run.admitted_revision && run.admitted_revision === run.current_revision)
    assert.equal(run.run_team, plan.teamId)
    assert.equal(run.run_org, run.channel_org)
    assert.equal(run.run_trigger_id ?? run.delivery_trigger_id, run.delivery_trigger_id)
    const principal = row.owner ?? row.actor
    assert.equal(run.effective_user_id ?? run.actor_id, principal)
    const calibration = one(http, item => item.requestId === api.shared.requestId, 'Signed API calibration')
    const signed = one(http, item => item.requestId === api.request.requestId, 'Signed target API')
    for (const hit of [calibration, signed]) {
      assert.equal(hit.actor.userId, principal)
      assert.equal(hit.actor.teamId, plan.teamId)
      assert.equal(hit.actor.organizationId, run.run_org)
      assert.equal(hit.authenticatedWith, 'session')
    }
    assert.equal(calibration.status, 200)
    assert.equal(calibration.pageId, plan.calibration.target)
    const shared = canonicalParagraph(JSON.parse(api.shared.body).data.latestVersion.body)
    assert.equal(hash(shared), plan.calibration.expectedSha256)
    assert.equal(signed.status, api.request.status)
    assert.equal(signed.status, row.expectedApiStatus)
    assert.equal(signed.pageId, row.target)
    let exactAsset
    if (row.attachmentId) {
      assert.equal(signed.versionId, row.fixtureRevision)
      exactAsset = one(after.targets, asset => asset.observed_version === row.fixtureRevision
        && asset.page_id === row.target && asset.version_attachment_id === row.attachmentId, 'Exact attachment projection')
      const preparedAsset = one(snapshots['before-dispatch'].data.targets,
        asset => asset.page_id === row.target && asset.observed_version === row.fixtureRevision, 'Frozen attachment projection')
      assert.deepEqual(Object.fromEntries(Object.keys(preparedAsset).map(key => [key, exactAsset[key]])),
        preparedAsset, 'Frozen and observed attachment projections differ')
      assert.equal(Number(exactAsset.size_bytes), row.sourceByteLength)
      assert.ok(exactAsset.storage_key)
    }
    else if (signed.status === 200) assert.equal(JSON.parse(api.request.body).data.latestVersion.id, row.fixtureRevision)
    assert.deepEqual(start.starts.map(frame => [frame.executionId, frame.threadId]), [[run.run_id, row.threadId]])
    assert.ok(run.run_started_at)
    const targetGate = one(gates, item => item.runId === run.run_id && item.pageId === row.target
      && item.toolCallId === 'private-page', 'Native page gate')
    const calibrationGate = one(gates, item => item.runId === run.run_id && item.pageId === plan.calibration.target
      && item.toolCallId === 'public-page', 'Native calibration')
    for (const gate of [targetGate, calibrationGate]) {
      assert.equal(gate.threadId, row.threadId)
      assert.equal(gate.deliveryId, run.delivery_id)
      assert.equal(gate.resolvedReader?.userId, principal)
      assert.equal(gate.selectedTeamId, plan.teamId)
      assert.equal(gate.organizationId, run.run_org)
    }
    assert.equal(calibrationGate.decision, 'allow')
    assert.equal(targetGate.decision, state === 'deny' ? 'deny' : 'allow')
    const tool = one(decision.tools, item => item.toolName === 'kb_page_read'
      && JSON.parse(item.inputSummary).pageId === row.target, 'Target ToolCall')
    const durableTool = one(run.tool_calls, item => item.id === tool.id, 'Durable ToolCall')
    assert.ok(Date.parse(durableTool.startedAt) <= Date.parse(targetGate.observedAt))
    assert.ok(Date.parse(targetGate.observedAt) <= Date.parse(durableTool.endedAt))
    assert.equal(effect.runId, run.run_id)
    const wire = effect.wire.flatMap(frame => frame.messages)
    const protection = wire.filter(message => message.role === 'tool' && message.toolCallId === 'private-page')
    assert.ok(wire.some(message => message.role === 'tool' && message.toolCallId === 'public-page'
      && message.content.includes(shared)), 'Calibrated bytes did not reach provider')
    const protectedBytes = marker.get(entry)
    assert.ok(protectedBytes, 'No independently paired positive source bytes')
    if (state === 'deny') {
      assert.equal(tool.outputPreview, row.expectedWorkerSignal)
      assert.ok(protection.length && protection.every(message => message.content.includes(row.expectedWorkerSignal)))
      assert.ok(!api.request.body.includes(protectedBytes) && !JSON.stringify(effect.wire).includes(protectedBytes))
    } else {
      assert.ok(tool.outputPreview.includes(protectedBytes))
      if (state === 'revoke-after-read') {
        assert.equal(effect.withdrawal.toolCallId, durableTool.id)
        assert.equal(protection.length, 0)
        assert.ok(!JSON.stringify(effect.wire).includes(protectedBytes))
      } else {
        assert.ok(protection.length && protection.every(message => message.content.includes(protectedBytes)))
      }
    }
    let entitledRetrieval
    let storageWitness
    if (exactAsset) {
      assert.ok(start.claims.length >= 1)
      if (state !== 'revoke-after-read') assert.equal(start.claims.length, 1)
      assert.ok(start.claims.every(claim => (claim.queueJobId ?? claim.jobId) === start.queueJob.id))
      assert.equal(start.queueJob.status, 'done')
      assert.equal(start.status, run.run_status)
      const openings = (boundary, allowed) => assert.deepEqual(
        boundary.reads.map(read => [read.key, read.opened, read.bytesRead]),
        allowed ? [[exactAsset.storage_key, true, row.sourceByteLength]] : [])
      const permitted = state !== 'deny'
      assert.equal(api.request.protectedBytes, permitted ? row.sourceByteLength : 0)
      openings(api.request.storage, permitted)
      if (permitted) {
        assert.equal(api.request.responseBytes, row.sourceByteLength)
        assert.equal(api.request.receivedSha256, row.expectedContentSha256)
        assert.equal(hash(api.request.body), row.expectedContentSha256)
      } else {
        const sibling = api.request.entitledControl
        const actor = one(http, item => item.requestId === sibling.requestId, 'Independently entitled retrieval')
        assert.deepEqual([actor.status, actor.authenticatedWith, actor.actor.userId, actor.actor.teamId,
          actor.actor.organizationId, actor.pageId, actor.versionId],
        [200, 'session', row.stillEntitledReader, plan.teamId, run.run_org, row.target, row.fixtureRevision])
        assert.notEqual(actor.actor.userId, principal)
        assert.equal(sibling.protectedBytes, row.sourceByteLength)
        assert.equal(sibling.responseBytes, row.sourceByteLength)
        assert.equal(hash(sibling.body), hash(protectedBytes))
        assert.equal(sibling.receivedSha256, hash(protectedBytes))
        openings(sibling.storage, true)
        entitledRetrieval = { requestId: actor.requestId, principal: actor.actor.userId, status: 200,
          byteLength: sibling.responseBytes, sha256: sibling.receivedSha256 }
      }
      const storage = artifact('worker-storage').workerStorage
      assert.equal(storage.runId, run.run_id)
      openings(storage, permitted)
      assert.equal(JSON.parse(tool.inputSummary).versionId, row.fixtureRevision)
      if (permitted) {
        const separator = tool.outputPreview.indexOf('\n\n')
        assert.ok(separator >= 0)
        assert.equal(hash(tool.outputPreview.slice(separator + 2)), row.expectedContentSha256)
      }
      if (state === 'revoke-after-read') assert.equal(run.run_status, 'failed')
      storageWitness = { targetAttachmentId: row.attachmentId, byteLength: row.sourceByteLength,
        apiOpens: api.request.storage.reads.length, workerOpens: storage.reads.length, providerProtectedResults: protection.length,
        raw: refs.get(label + '-worker-storage.json') }
    }
    if (row.occurrenceKey) {
      const checkpoint = boundary => {
        const stem = label + '-' + boundary
        const observed = packet(observer, stem + '.scope.json')
        assert.deepEqual(observed.plan, { file: 'plan.json', sha256: planHash })
        assert.deepEqual(observed.attempts, row.attempts)
        assert.equal(observed.checkpoint.sha256, refs.get(stem + '.json'))
        const bytes = read(observer, stem + '.json')
        assert.equal(observed.captureSha256, hash(bytes))
        assert.equal(observed.sqlSha256, hash(read(observer, stem + '.sql')))
        const snapshot = JSON.parse(bytes)
        assert.deepEqual([snapshot.role, snapshot.readonly, snapshot.canWrite, snapshot.threadId],
          ['admission_observer', 'on', false, row.threadId])
        if (row.attachmentId) assert.deepEqual(snapshot.version, {
          id: row.fixtureRevision, pageId: row.target, attachmentId: row.attachmentId,
        })
        return snapshot
      }
      const admitted = checkpoint('admission')
      const staged = one(admitted.runs, item => item.id === run.run_id, 'Scheduled admission')
      assert.deepEqual([staged.startedAt, staged.deliveryId, staged.verified], [null, run.delivery_id, true])
      assert.equal(Boolean(admitted.spaceGrant), state === 'allow')
      const stagedDelivery = one(admitted.deliveries, item => item.id === run.delivery_id, 'Scheduled delivery')
      assert.equal(stagedDelivery.revision, run.admitted_revision)
      if (entry === '05.04') {
        const before = checkpoint('retry-before')
        assert.equal(before.runs.length, 0)
        assert.equal(before.deliveries.length, 1)
        assert.deepEqual([before.deliveries[0].id, before.deliveries[0].status, before.deliveries[0].revision],
          [run.delivery_id, 'failed', run.admitted_revision])
      } else {
        assert.equal(run.source, 'scheduler')
        assert.equal(run.dedupe_key, 'scheduled:' + run.delivery_trigger_id + ':' + row.occurrenceKey)
        const rule = one(admitted.triggers, item => item.id === run.delivery_trigger_id, 'Scheduled rule')
        if (entry === '05.02') {
          assert.equal(rule.type, 'interval')
          assert.equal(Date.parse(rule.nextRunAt), Date.parse(row.occurrenceKey) + 30 * 60_000)
        } else if (entry === '05.03') {
          assert.equal(rule.type, 'scheduled')
          assert.equal(rule.nextRunAt, null)
        } else if (entry === '05.06') {
          const before = checkpoint('recovery-before')
          assert.deepEqual(before.pending, [{ deliveryId: run.delivery_id }])
          const pendingDelivery = one(before.deliveries, item => item.id === run.delivery_id, 'Pending recovery delivery')
          assert.equal(pendingDelivery.revision, run.admitted_revision)
          assert.equal(before.runs.length, 1)
          assert.deepEqual([before.runs[0].status, before.runs[0].deliveryId], ['running', null])
          const blocker = one(after.records, item => item.run_id === before.runs[0].id, 'Completed blocker')
          assert.equal(blocker.run_status, 'completed')
        }
      }
    }
    const open = []
    if (entry === '03.01') {
      const fire = artifact('manual-fire')
      const original = one(http, item => item.operation === 'manual-fire' && item.requestId === fire.request.requestId,
        'Original signed Run now')
      assert.equal(original.actor.userId, run.manual_invoker)
      assert.equal(original.authenticatedWith, 'session')
      assert.equal(original.status, 202)
      assert.equal(original.triggerId, run.delivery_trigger_id)
      assert.equal(fire.delivery.id, run.delivery_id)
      assert.equal(run.manual_configurator, run.author_id)
    }
    if (entry === '06.01') {
      const bearer = one(http, item => item.operation === 'webhook-bearer' && 'webhook:' + item.dedupeKey === run.dedupe_key
        && item.triggerId === run.delivery_trigger_id, 'Bearer occurrence ack')
      assert.equal(bearer.status, 202)
      assert.equal(bearer.accepted, true)
    }
    let eventPublisher
    if (entry === '07.01') {
      const publisher = run.event_publisher
      if (!publisher || !run.dispatch) {
        open.push('Stored event publisher or queue dispatch missing')
      } else {
        const original = one(http, item => item.operation === 'publish-event' && item.requestId === publisher.requestId,
          'Original signed publisher')
        assert.deepEqual([original.actor.userId, original.actor.organizationId, original.actor.teamId],
          [publisher.userId, publisher.organizationId, publisher.teamId])
        assert.deepEqual(original.actor.uoaIdentity, publisher.uoaIdentity)
        assert.notEqual(publisher.userId, principal)
        if (row.stillEntitledReader) assert.equal(publisher.userId, row.stillEntitledReader)
        assert.equal(run.source, 'event:' + original.eventType)
        assert.equal(original.status, 202)
        eventPublisher = { publisher: publisher.userId, configurator: run.author_id, reader: principal,
          requestId: publisher.requestId, queueJobId: publisher.queueJobId, signedEventType: original.eventType }
        assert.equal(original.authenticatedWith, 'session')
        assert.equal(original.accepted, true)
        assert.equal(run.dispatch.publisherRequestId, publisher.requestId)
        assert.equal(run.dispatch.source, run.source)
        assert.equal(run.dispatch.queueJobId, publisher.queueJobId)
        const decisions = fresh.filter(item => item.queueJobId === publisher.queueJobId)
        if (!decisions.length) open.push('Fresh publisher scope missing')
        else for (const check of decisions) {
          assert.deepEqual(check.uoaIdentity, publisher.uoaIdentity)
          assert.deepEqual([check.userId, check.organizationId, check.teamId, check.decision],
            [publisher.userId, publisher.organizationId, publisher.teamId, 'allow'])
        }
      }
    }
    return { entry, state, open, runId: run.run_id, threadId: row.threadId, deliveryId: run.delivery_id,
      triggerType: run.trigger_type, deliverySource: run.source, effectiveUserId: run.effective_user_id,
      observations: {
        dimensions: { entry, transport: row.transport, principalMode: row.principalMode,
          operation: row.operation, stage: row.stage, audience: row.audience },
        principal, team: plan.teamId, taskScope: row.threadId, fixtureRevision: row.fixtureRevision,
        grantRevision: admission.currentGrant ? 'space-member' : 'space-member-revoked',
        calibration: { apiStatus: calibration.status, nativePageDecision: calibrationGate.decision,
          sharedEffectSha256: hash(shared), physicalStarts: start.starts.length, verified: run.verified },
        target: row.target, attempts: row.attempts,
        signedApi: { requestId: signed.requestId, decision: signed.status === 200 ? 'allow' : 'deny',
          status: signed.status, effectSha256: signed.status === 200 ? hash(protectedBytes) : null },
        worker: { requestId: targetGate.requestId, decision: targetGate.decision,
          signal: targetGate.decision === 'allow' ? 'page returned' : tool.outputPreview,
          resultSha256: state === 'allow' ? hash(protectedBytes) : null },
        occurrence: { id: run.delivery_id, key: run.dedupe_key, triggerId: run.delivery_trigger_id,
          parentRunId: run.launch_parent_run_id, parentTriggerId: run.nested_parent_trigger_id,
          rootTriggerId: run.nested_root_trigger_id ?? run.delivery_trigger_id,
          admittedRevision: run.admitted_revision, observedRuleRevision: run.current_revision,
          configuredBy: run.author_id, invokedBy: run.manual_invoker ?? eventPublisher?.publisher ?? null },
        raw: { api: refs.get(label + '-api.json'), decision: refs.get(label + '-worker-decision.json'),
          effect: refs.get(label + '-worker-effect.json'), start: refs.get(label + '-starts.json') },
      },
      nativeToolCallId: targetGate.toolCallId, durableToolCallId: tool.id, eventPublisher, entitledRetrieval, storageWitness, physicalStarts: start.starts.length }
  } catch (error) {
    return { entry, state, open: [error.message.split('\n')[0]] }
  }
})
writeFileSync(output, JSON.stringify({ productRevision, inventorySha256, fixtureRevision: index.sourceRevision, indexHash, planHash, snapshots: Object.fromEntries(
  Object.entries(snapshots).map(([phase, observation]) => [phase, observation.scope.captureSha256])),
  rawHashes: Object.fromEntries(files), result }, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
console.log(JSON.stringify({ verified: result.filter(row => row.open.length === 0).length,
  open: result.filter(row => row.open.length).map(({ entry, state, open }) => ({ entry, state, open })) }))
