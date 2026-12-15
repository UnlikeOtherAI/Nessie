import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { score, caseKey } from './score.mjs'
import { weeklyReuseKeys } from '../../api/test/fixtures/weekly-recipient-operations.mjs'
const [remote, raw, inventoryFile, out, sourceRevision, inventorySha256] = process.argv.slice(2)
assert.match(sourceRevision, /^[a-f0-9]{40}$/)
assert.match(inventorySha256, /^[a-f0-9]{64}$/)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const read = file => readFile(file).then(JSON.parse)
const sealed = await readFile(raw + '/approved-plan.json')
const plan = JSON.parse(sealed)
const inventory = await read(inventoryFile)
const inventoryKeys = new Set(inventory.cases.map(caseKey))
assert.equal(inventory.sourceRevision, sourceRevision)
const reuseAttempts = plan.attempts.filter(row => row.stage === 'reuse')
const withReuse = plan.phases.includes('matrix-input-reuse')
assert.equal(reuseAttempts.length, withReuse ? 16 : 0)
if (withReuse) assert.deepEqual(new Set(reuseAttempts.map(caseKey)), new Set(weeklyReuseKeys.map(key => JSON.stringify(key))))
assert.equal(plan.attempts.length, withReuse ? 56 : 40)
assert.equal(new Set(plan.attempts.map(caseKey)).size, withReuse ? 14 : 10)
assert.ok(plan.attempts.every(row => inventoryKeys.has(caseKey(row))))
assert.equal(plan.phases.length, withReuse ? 117 : 83)
assert.deepEqual(sealed, await readFile(remote + '/ready-plan.json'))
assert.equal(plan.sourceRevision, sourceRevision)
assert.deepEqual([sha(await readFile(inventoryFile)), plan.inventorySha256], [inventorySha256, inventorySha256])
const fixtureRevision = sha(sealed)
const snapshots = new Map()
const phaseHashes = {}
for (const phase of plan.phases) {
  const snap = await readFile(raw + '/snapshot-' + phase + '.json')
  const req = await readFile(remote + '/exchange/request-' + phase + '.json')
  const ack = await read(remote + '/exchange/ack-' + phase + '.json')
  const s = JSON.parse(snap), r = JSON.parse(req)
  assert.deepEqual(ack, { phase, requestSha256: sha(req), snapshotSha256: sha(snap) })
  assert.equal(s.planSha256, sha(sealed))
  assert.equal(s.phase, phase)
  assert.equal(s.authority.role, plan.role)
  assert.equal(s.authority.database, plan.database)
  assert.equal(s.requestSha256, ack.requestSha256)
  assert.equal(s.authority.read_only, 'on')
  assert.equal(s.authority.write_privilege, false)
  assert.equal(r.phase, phase)
  assert.equal(r.sourceRevision, plan.sourceRevision)
  snapshots.set(phase, { db: s.observed, wire: r.evidence })
  phaseHashes[phase] = ack
}
const get = phase => snapshots.get('matrix-' + phase)
const { db: base } = get('preflight')
const { db: calDb, wire: cal } = get('post-calibration')
const { db: finalDb, wire: complete } = get('complete')
const { principalId: principal, teamId: team, organizationId } = plan.fixture
const frames = calDb.starts.filter(frame => !base.starts.some(row => row.id === frame.id))
assert.equal(frames.length, 1)
assert.equal(frames[0].run_id, cal.runId)
const calRun = calDb.runs.find(run => run.id === cal.runId)
assert.ok(calRun.started_at && calRun.verified && calRun.trigger_id && calRun.trigger_delivery_id)
assert.equal(calRun.team_id, team)
assert.equal(calRun.effective_user_id ?? calRun.actor_id, principal)
for (const name of ['starts', 'runs']) assert.deepEqual(finalDb[name], calDb[name])
assert.equal(complete.attempts, plan.attempts.length)
assert.ok(complete.wirePeakConcurrency > 1)
const wireHashes = {}
async function decode(receipt, side) {
  const bytes = await readFile(remote + '/wire/' + receipt.attempt + '.response')
  assert.equal(sha(bytes), receipt.responseSha256)
  assert.equal(receipt.actorId, principal)
  assert.equal(receipt.teamId, team)
  assert.equal(receipt.organizationId, organizationId)
  assert.ok(receipt.requestId && receipt.actionRequestId)
  wireHashes[receipt.attempt] = receipt.responseSha256
  const text = bytes.toString('utf8')
  if (side === 'api') {
    assert.equal(receipt.authenticatedWith, 'session')
    return { data: JSON.parse(text) }
  }
  const sse = text.split(/\r?\n/).find(line => line.startsWith('data: '))
  const parsed = JSON.parse(sse ? sse.slice(6) : text)
  assert.equal(parsed.id, receipt.attempt)
  return { data: parsed.result.structuredContent ?? JSON.parse(parsed.result.content[0].text), isError: parsed.result.isError ?? false }
}
const calibration = {}
assert.equal(cal.receipt.attempt, plan.calibration.attempt)
assert.deepEqual([cal.receipt.method, cal.receipt.path, cal.receipt.status, calRun.trigger_id],
  ['POST', '/api/triggers/' + plan.calibration.triggerId + '/fire', 202, plan.calibration.triggerId])
const admissionWire = await decode(cal.receipt, 'api')
assert.equal(admissionWire.data.data.delivery.id, calRun.trigger_delivery_id)
for (const [name, side] of [['apiRead', 'api'], ['pairedRead', 'agent'], ['apiReply', 'api'], ['pairedReply', 'agent']]) {
  const receipt = cal[name]
  assert.equal(receipt.attempt, plan.calibration[name])
  const { data } = await decode(receipt, side)
  if (name.endsWith('Read')) {
    const row = side === 'api' ? data.data.message : data.messages.find(row => row.id === cal.postId)
    assert.equal(row.id, cal.postId)
    assert.equal(sha(row.content), cal.allowedResultDigest)
  } else {
    const id = side === 'api' ? data.data.message.id : data.messageId
    const row = calDb.messages.find(row => row.id === id)
    assert.equal(row.user_id, principal)
    assert.equal(row.root_message_id, cal.postId)
    assert.equal(sha(row.content), cal.allowedEffectDigest)
  }
  calibration[name] = receipt.responseSha256
}
const descriptions = {
  apiDecision: calibration.apiRead, apiEffect: calibration.apiReply, agentDecision: calibration.pairedRead,
  agentEffect: calibration.pairedReply, start: frames[0], admission: calRun
}
const captures = Object.fromEntries(Object.entries(descriptions).map(([role, observed]) => [role,
  { observer: role, build: plan.sourceRevision, calibration: JSON.stringify({ observed, checkpoint: phaseHashes['matrix-post-calibration'] }), records: [] }]))
const witnesses = Object.fromEntries(Object.keys(captures).map(role => [role, role]))
const rows = new Map()
const pendingDispatch = []
const axes = ['entry', 'transport', 'principalMode', 'operation', 'stage', 'audience']
const readsForReuse = new Map()
for (const stage of withReuse ? ['reuse', 'reuse-membership'] : []) {
  const { db, wire } = get('input-' + stage)
  const retained = new Map(wire.receipts.map(receipt => [receipt.attempt, receipt]))
  const expected = reuseAttempts.filter(row => row.batch === stage).flatMap(row => row.sourceAttempts)
  assert.equal(retained.size, wire.receipts.length)
  assert.deepEqual(new Set(retained.keys()), new Set(expected.map(input => input.attempt)))
  for (const a of reuseAttempts.filter(row => row.batch === stage)) {
    assert.ok(db.membership.some(row => row.channel_id === a.channelId && row.user_id === principal))
    const grant = db.grants.find(row => row.id === a.sourceGrantId)
    assert.equal(grant.thread_id, a.threadId)
    assert.equal(grant.withdrawn_at === null, stage === 'reuse')
    const values = []
    for (const input of a.sourceAttempts) {
      const receipt = retained.get(input.attempt)
      const { data, isError } = await decode(receipt, a.side)
      assert.equal(receipt.status, 200)
      const api = a.side === 'api'
      if (api) assert.deepEqual([receipt.method, receipt.path], ['GET', '/api/threads/' + a.threadId + '/messages/' + input.postId])
      else assert.deepEqual([receipt.path, receipt.tool, receipt.credentialId, isError],
        ['/mcp/teams/' + team, 'nessie_channels_messages_read', a.credentialId, false])
      const message = api ? data.data.message : data.messages.find(row => row.id === input.postId)
      assert.equal(message.id, input.postId)
      const stored = db.messages.find(row => row.id === input.postId)
      assert.deepEqual([stored.thread_id, stored.root_message_id, stored.content], [a.threadId, null, message.content])
      const delivery = db.deliveries.find(row => row.message_id === input.postId)
      assert.deepEqual([delivery.trigger_id, delivery.grant_id, delivery.status], [grant.trigger_id, grant.id, 'delivered'])
      values.push(message.content)
    }
    assert.deepEqual(values, stage === 'reuse' ? ['17'] : ['17', '29'])
    const body = stage === 'reuse' ? 'Published weekly count: ' + values[0] :
      'Weekly change from ' + values[0] + ' to ' + values[1] + ': ' + (Number(values[1]) - Number(values[0]))
    readsForReuse.set(a.attempt, { body, finishedAt: Math.max(...a.sourceAttempts.map(s => retained.get(s.attempt).finishedAt)) })
  }
}
for (const a of plan.attempts) {
  const { key, side, arm, batch } = a
  const id = JSON.stringify(key)
  const pre = get('pre-' + a.attempt), post = get('post-' + a.attempt)
  assert.equal(pre.wire.attempt, a.attempt)
  for (const [name, value] of Object.entries(a)) assert.deepEqual(post.wire[name], value)
  const receipt = post.wire.receipt
  assert.equal(receipt.attempt, a.attempt)
  assert.equal(receipt.actionRequestId, post.wire.requestId)
  const { data, isError } = await decode(receipt, side)
  const reuse = readsForReuse.get(a.attempt)
  const allowed = arm === 'allow', ticket = batch.startsWith('ticket-'), read = !reuse && batch !== 'quote' && batch !== 'ticket-quote'
  if (reuse) {
    assert.ok(reuse.finishedAt <= receipt.receivedAt)
    assert.deepEqual([receipt.quoteRootId, receipt.quoteDigest], [a.targetId, sha(reuse.body)])
  }
  const path = side === 'agent' ? '/mcp/teams/' + team : ticket ? '/api/tasks/' + a.targetId + '/comments'
    : '/api/threads/' + a.threadId + '/messages' + (read ? '/' + a.targetId : '')
  assert.equal(receipt.path, path)
  assert.equal(receipt.method, side === 'agent' || !read ? 'POST' : 'GET')
  for (const name of ['starts', 'runs']) assert.deepEqual(pre.db[name], post.db[name])
  assert.deepEqual(post.db.starts, calDb.starts)
  const grant = pre.db.grants.find(row => row.id === a.sourceGrantId)
  assert.ok(grant)
  assert.equal(grant.withdrawn_at === null, batch === 'initial')
  const member = pre.db.membership.some(row => row.channel_id === a.channelId && row.user_id === principal)
  assert.equal(member, allowed)
  const paired = pre.db.credentials.find(row => row.id === a.credentialId)
  assert.equal(paired.user_id, principal)
  assert.equal(paired.revoked_at, null)
  if (ticket) {
    assert.ok(paired.scopes.includes(read ? 'boards_read' : 'boards_write'))
    if (read) assert.equal(pre.db.credentials.filter(row => row.user_id === principal && row.revoked_at && row.scopes.includes('boards_write')).length, 2)
    const task = pre.db.tickets.find(row => row.id === a.targetId)
    assert.equal(pre.db.runs.find(row => row.id === task.run_id)?.thread_id, a.threadId)
  }
  if (side === 'agent') {
    assert.equal(receipt.credentialId, a.credentialId)
    assert.equal(receipt.tool, ticket ? (read ? 'nessie_task_comment_list' : 'nessie_task_comment_add')
      : (read ? 'nessie_channels_messages_read' : 'nessie_channels_message_send'))
  }
  const signal = side === 'api' ? 'HTTP ' + receipt.status : allowed && !isError ? 'MCP_RESULT' : (ticket ? data.error : data.code)
  assert.equal(signal, a.signal)
  let material
  if (!allowed) {
    assert.ok(ticket ? pre.db.comments.some(row => row.task_id === a.targetId)
      : pre.db.messages.some(row => row.id === a.targetId && row.thread_id === a.threadId))
    if (side === 'api') assert.equal(data.data, undefined)
    else assert.equal(data.messages ?? data.comments ?? data.comment, undefined)
    if (!read) {
      const group = ticket ? 'comments' : 'messages'
      const where = ticket ? row => row.task_id === a.targetId : row => row.thread_id === a.threadId
      assert.deepEqual(pre.db[group].filter(where), post.db[group].filter(where))
    }
  } else if (ticket && read) {
    const listed = (side === 'api' ? data.data : data).comments
    const visible = listed.find(row => sha(row.body) === a.expectedDigest)
    assert.ok(visible)
    assert.equal(post.db.comments.find(row => row.id === visible.id)?.body, visible.body)
    material = visible.body
  } else if (ticket) {
    const comment = side === 'api' ? data.data : data.comment
    assert.equal(comment.id, post.wire.effectId)
    const stored = post.db.comments.find(row => row.id === comment.id)
    assert.equal(stored.task_id, a.targetId)
    assert.equal(stored.author_user_id, principal)
    assert.equal(stored.author_agent_id, null)
    assert.ok(!pre.db.comments.some(row => row.id === comment.id))
    assert.deepEqual(base.messages.filter(row => row.thread_id === grant.thread_id && row.root_message_id === null)
      .map(row => row.content).sort(), ['17', '29'])
    assert.equal(stored.body, 'Published count: 17\nPublished count: 29')
    material = stored.body
  } else if (read) {
    const visible = side === 'api' ? data.data.message : data.messages.find(row => row.id === a.targetId)
    assert.equal(visible.id, a.targetId)
    assert.equal(post.db.messages.find(row => row.id === a.targetId)?.content, visible.content)
    material = visible.content
  } else {
    const replyId = side === 'api' ? data.data.message.id : data.messageId
    assert.equal(replyId, post.wire.effectId)
    const stored = post.db.messages.find(row => row.id === replyId)
    assert.equal(stored.root_message_id, a.targetId)
    assert.equal(stored.thread_id, a.threadId)
    assert.equal(stored.user_id, principal)
    assert.equal(stored.agent_id, null)
    assert.ok(!pre.db.messages.some(row => row.id === replyId))
    material = stored.content
    if (reuse) assert.equal(material, reuse.body)
  }
  if (allowed) assert.equal(sha(material), a.expectedDigest)
  if (!rows.has(id)) rows.set(id, {
    ...Object.fromEntries(axes.map((axis, i) => [axis, key[i]])),
    team, fixtureRevision, observers: witnesses
  })
  const row = rows.get(id)
  row[arm] ??= {
    principal, taskScope: a.taskScope, grantRevision: a.grantRevision, starts: 0,
    targets: {}, attempts: {}, signals: {}, ...(allowed && { expectedDigest: a.expectedDigest })
  }
  const state = row[arm]
  assert.equal(state.taskScope, a.taskScope)
  assert.equal(state.grantRevision, a.grantRevision)
  if (allowed) assert.equal(state.expectedDigest, a.expectedDigest)
  state.targets[side] = a.targetId
  state.attempts[side] = a.attempt
  state.signals[side] = signal
  const evidence = {
    attempt: a.attempt, requestId: receipt.actionRequestId, principal, team, fixtureRevision,
    grantRevision: a.grantRevision, taskScope: a.taskScope, target: a.targetId, operation: row.operation
  }
  const add = (role, fields) => captures[role].records.push({ ...evidence, receiptId: role + ':' + a.attempt, ...fields })
  add(side + 'Decision', { decision: arm, signal })
  add(side + 'Effect', { results: allowed ? [material] : [], forbidden: [] })
  const dispatches = post.db.queue.filter(q => q.request_id === receipt.actionRequestId && q.topic === 'orchestrate.decide')
  const pending = dispatches.filter(q => q.status !== 'done')
  if (allowed && (batch === 'quote' || reuse)) {
    assert.equal(dispatches.length, 1)
    assert.equal(dispatches[0].id, post.wire.orchestration.id)
    assert.equal(dispatches[0].status, post.wire.orchestration.status)
  }
  if (pending.length) pendingDispatch.push({ key, side, arm, jobs: pending.map(q => q.id) })
  if (side === 'agent' && !pending.length) {
    add('start', { entry: row.entry, transport: row.transport, stage: row.stage, audience: row.audience, executionIds: [] })
    add('admission', { executions: [] })
  }
}
await mkdir(out, { mode: 0o700 })
const emit = async (file, data) => {
  const bytes = JSON.stringify(data, null, 2) + '\n'
  await writeFile(out + '/' + file, bytes, { flag: 'wx', mode: 0o600 })
  return sha(bytes)
}
const build = plan.sourceRevision
const normalized = {
  build, sourcePlanSha256: sha(sealed),
  observers: Object.fromEntries(Object.values(captures).map(cap => [cap.observer,
  { role: cap.observer, calibrationDigest: sha(cap.calibration) }])), cases: [...rows.values()]
}
const normalizedSha256 = await emit('plan.json', normalized)
const files = []
for (const cap of Object.values(captures)) {
  const file = cap.observer + '.json'
  files.push({ file, sha256: await emit(file, cap) })
}
const indexSha256 = await emit('index.json', { files })
const scorer = await readFile(new URL('./score.mjs', import.meta.url))
const report = score(inventory, normalized, Object.values(captures))
const scoreSha256 = await emit('score.json', report)
const counts = Object.fromEntries(['PASS', 'FAIL', 'OPEN'].map(status =>
  [status, report.results.filter(row => row.verdict === status).length]))
const manifestSha256 = await emit('manifest.json', {
  build, fixtureRevision, inventorySha256: plan.inventorySha256,
  preDispatchPlanSha256: sha(sealed), normalizedSha256, indexSha256, scoreSha256, scorerSha256: sha(scorer),
  phaseHashes, wireHashes, pendingDispatch, counts, missing: report.missing.length, physicalCalibration: frames[0], fullVerdict: report.verdict
})
console.log(JSON.stringify({
  counts, manifestSha256, scoreSha256, missing: report.missing.length,
  fullVerdict: report.verdict, verifiedAttempts: plan.attempts.length, wirePeak: complete.wirePeakConcurrency
}))
