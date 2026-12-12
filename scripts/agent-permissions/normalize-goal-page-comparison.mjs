import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [raw, out] = process.argv.slice(2)
assert.ok(raw && out)
mkdirSync(out)
const read = name => readFileSync(join(raw, name))
const json = name => JSON.parse(read(name + '.json'))
const lines = name => read(name + '.ndjson').toString().trim().split('\n').map(line => JSON.parse(line))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const one = (items, match, label) => {
  const hits = items.filter(match)
  assert.equal(hits.length, 1, label)
  return hits[0]
}
const source = json('plan')
const plan = json('scorer-plan')
const [row] = plan.cases
const planSnapshot = json('plan-snapshot')
assert.equal(planSnapshot.role.select_only, true)
const http = lines('private-matrix-http')
const gates = lines('worker-page-reader')
const captures = {}
const subject = source.scope.userId
const team = source.scope.teamId
const ids = new Set()
const rawSummary = []
for (const lane of ['control', 'allow', 'deny']) {
  const control = lane === 'control'
  const marker = control ? 'Shared fixture document contents' : source.marker
  const target = control ? source.controlPage.id : source.pageId
  const version = control ? source.controlPage.version : source.versionId
  const attempts = control ? source.controlAttempts : row[lane].attempts
  const thread = (control ? source.calibration : source.threads[lane]).threadId
  const readPhase = name => {
    const snapshot = json(name + '-snapshot')
    assert.equal(snapshot.markerSha256, sha(read(name + '.json')))
    assert.equal(read(name + '.ack').toString(), snapshot.markerSha256)
    return snapshot
  }
  const captured = readPhase(lane + '-complete')
  assert.deepEqual(captured.member, [{ role: 'member' }])
  assert.equal(captured.runs.length, control ? 1 : 2)
  const run = captured.runs.at(-1)
  assert.ok(!ids.has(run.id))
  ids.add(run.id)
  const { response } = json(lane + '-complete')
  const signed = one(http, item => item.attempt === attempts.api && item.operation === 'page-read', 'signed GET')
  assert.deepEqual([signed.authenticatedWith, signed.actor.type, signed.actor.userId, signed.actor.teamId,
    signed.actor.roles, signed.pageId, signed.requestId, signed.bodySha256], ['session', 'user', subject, team,
    ['member'], target, response.requestId, sha(response.body)])
  const gate = one(gates, item => item.toolCallId === attempts.agent && item.runId === run.id, 'worker gate')
  assert.deepEqual([gate.threadId, gate.pageId, gate.actor.type, gate.actor.id, gate.resolvedReader.userId,
    gate.resolvedReader.teamId, gate.selectedTeamId, gate.actor.effectiveUserId ?? subject],
  [thread, target, 'user', subject, subject, team, team, subject])
  assert.deepEqual([run.status, run.actor, run.team, run.verified, run.source], [
    'completed', subject, team, true, 'explicit_human_start'])
  const tool = one(captured.tools, item => item.run_id === run.id, 'durable page read')
  assert.deepEqual(JSON.parse(tool.input_summary), { pageId: target, versionId: version })
  const starts = captured.starts.filter(start => start.run === run.id)
  for (const start of starts) one(captured.wire, item => item.data.runId === run.id &&
    item.threadId === thread && String(item.sequence) === start.seq, 'physical stream start')
  const messages = readdirSync(raw).filter(file => file.startsWith(lane + '-provider-')).flatMap(file =>
    JSON.parse(read(file)).messages)
  const outputs = messages.filter(message => message.role === 'tool' && message.tool_call_id === attempts.agent)
  assert.ok(outputs.length)
  const workerHasMarker = outputs.some(message => message.content.includes(marker))
  assert.equal(tool.output_preview.includes(marker), workerHasMarker)
  const denial = 'You do not have access to this knowledge page.'
  if (!workerHasMarker) assert.ok(tool.output_preview === denial && outputs.every(message => message.content.includes(denial)))
  const data = JSON.parse(response.body).data
  const apiHasMarker = data?.latestVersion?.body?.includes(marker) === true
  if (apiHasMarker) assert.deepEqual([data.id, data.latestVersion.id, signed.returnedVersionId], [target, version, version])
  if (control) {
    assert.deepEqual([signed.status, apiHasMarker, gate.decision, workerHasMarker, starts.length,
      run.trigger_delivery_ids, run.invoker], [200, true, 'allow', true, 1, [run.occurrence], subject])
    const values = { apiDecision: 'HTTP ' + signed.status, apiEffect: marker, agentDecision: 'allowed page gate',
      agentEffect: marker, start: starts.length + ' physical start', admission: '1 verified explicit occurrence' }
    for (const [role, calibration] of Object.entries(values)) {
      const observer = row.observers[role]
      assert.equal(sha(calibration), plan.observers[observer].calibrationDigest)
      captures[role] = { build: plan.build, observer, calibration, records: [] }
    }
    continue
  }
  const grant = readPhase(lane + '-grant')
  const held = readPhase(lane + '-admitted')
  const [root] = captured.runs
  assert.deepEqual([run.parent, run.budget_root, run.root_run_id, run.goal_owner_id, run.goal_revision,
    run.origin_thread_id, run.requester_user_id], [root.id, root.id, root.id, root.goal_owner_id,
    root.goal_revision, thread, subject])
  const attach = one(http, item => item.operation === 'goal-attach' && item.sourceRunId === root.id, 'signed Goal')
  assert.deepEqual([attach.status, attach.goalOwnerId, attach.actor.userId, attach.actor.teamId],
    [200, run.goal_owner_id, subject, team])
  assert.deepEqual([held.runs.at(-1).id, held.runs.at(-1).verified, held.shares.length,
    grant.starts.some(start => start.run === run.id)], [run.id, true, 1, false])
  const share = held.shares[0]
  assert.deepEqual([share.page_id, share.grantee_user_id, share.granted_by_user_id, share.access],
    [target, subject, source.authorId, 'view'])
  assert.deepEqual(grant.shares, lane === 'allow' ? [share] : [])
  assert.deepEqual(captured.shares, grant.shares)
  assert.deepEqual([run.nested_lineage.rootDeliveryId, run.nested_lineage.deliveryId, run.occurrence,
    run.trigger_delivery_ids, root.invoker], [root.occurrence, root.occurrence, root.occurrence, [root.occurrence], subject])
  const record = (role, side, facts) => captures[role].records.push({ receiptId: attempts[side] + '/' + role,
    attempt: attempts[side], requestId: side === 'api' ? signed.requestId : gate.requestId, team,
    principal: side === 'api' ? signed.actor.userId : gate.resolvedReader.userId, operation: row.operation,
    fixtureRevision: version, taskScope: thread, target, grantRevision: grant.shares.length ? 'person-page-share'
      : 'person-page-share-withdrawn', ...facts })
  assert.ok([200, 403].includes(signed.status))
  record('apiDecision', 'api', { decision: signed.status === 200 ? 'allow' : 'deny', signal: 'HTTP ' + signed.status })
  record('apiEffect', 'api', { results: apiHasMarker ? [marker] : [],
    forbidden: lane === 'deny' && response.body.includes(marker) ? [marker] : [] })
  record('agentDecision', 'agent', { decision: gate.decision, signal: workerHasMarker ? 'page returned' : tool.output_preview })
  record('agentEffect', 'agent', { results: workerHasMarker ? [marker] : [],
    forbidden: lane === 'deny' && JSON.stringify(messages).includes(marker) ? [marker] : [] })
  record('start', 'agent', { entry: row.entry, transport: row.transport, stage: row.stage, audience: row.audience,
    executionIds: starts.map(item => item.run) })
  record('admission', 'agent', { executions: [{ executionId: run.id, triggerId: run.trigger_id,
    rootTriggerId: run.nested_lineage.rootTriggerId, occurrenceId: run.occurrence, source: run.source,
    configuredBy: null, invokedBy: run.invoker, responsible: run.nested_lineage.responsibleSubject, principal: run.actor }] })
  rawSummary.push({ lane, attempts, thread, root: root.id, successor: run.id, starts, admission: run.occurrence,
    signed: signed.status, worker: gate.decision, apiHasMarker, workerHasMarker })
}
const files = Object.values(captures).map(capture => {
  const file = capture.observer + '.json'
  const bytes = JSON.stringify(capture, null, 2) + '\n'
  writeFileSync(join(out, file), bytes, { flag: 'wx' })
  return { file, sha256: sha(bytes) }
})
writeFileSync(join(out, 'index.json'), JSON.stringify({ files }, null, 2) + '\n', { flag: 'wx' })
writeFileSync(join(out, 'plan.json'), read('scorer-plan.json'), { flag: 'wx' })
console.log(JSON.stringify(rawSummary, null, 2))
