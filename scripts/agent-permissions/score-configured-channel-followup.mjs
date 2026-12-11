import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { score } from './score.mjs'

const [raw, out, retry] = process.argv.slice(2)
const bytes = name => readFileSync(join(raw, name))
const json = name => JSON.parse(bytes(name))
const sha = value => createHash('sha256').update(value).digest('hex')
const one = (rows, predicate) => {
  const matches = rows.filter(predicate)
  assert.equal(matches.length, 1)
  return matches[0]
}
assert.equal(sha(bytes('plan.json')), bytes('plan.sha256').toString().split(' ')[0])
const { product, fixtureRevision, groups: { policy } } = json('plan.json')
const { drivers, identity, key } = policy
assert.deepEqual([key.entry, key.transport, key.principalMode, key.operation, key.stage, key.audience],
  ['02.02', 'worker-run', 'saved-policy-authorizer', 'read-configured-source-as-live-authorizer', 'read', 'configured-destination'])
const capture = name => {
  const wrapper = json('policy/' + name + '.json')
  assert.deepEqual([wrapper.product, wrapper.head], [product, fixtureRevision])
  return wrapper.data
}
for (const ref of capture('index').hashes) assert.equal(sha(bytes('policy/' + ref.file)), ref.sha256)
assert.equal(bytes('policy.exit').toString().trim(), '0')
const first = json('calibration-sql.json')
const final = json('policy-sql.json')
for (const snapshot of [first, final]) {
  assert.deepEqual([snapshot.role, snapshot.readOnly, snapshot.canWrite], ['resource_reader', 'on', false])
}
assert.deepEqual([first.runs.length, first.admissions.length, first.starts.length], [1, 1, 1])
assert.deepEqual([final.runs.length, final.admissions.length, final.starts.length], [3, 3, 2])
const runs = json('policy-runs.json')
const http = bytes('policy-http.jsonl').toString().trim().split('\n').map(line => JSON.parse(line))
const roles = ['apiDecision', 'apiEffect', 'agentDecision', 'agentEffect', 'start', 'admission']
const observers = Object.fromEntries(roles.map(role => [role, 'channel-policy-' + role]))
const captures = {}
const plan = { build: product, observers: {}, cases: [{ ...key, team: identity.teamId,
  fixtureRevision, observers, allow: drivers[1], deny: drivers[2] }] }
for (const driver of drivers) {
  const { calibration, arm, principal, target, taskScope, attempts, marker } = driver
  const name = calibration ? 'configured-calibration' : arm === 'allow' ? 'configured-allow' : 'configured-revoked'
  const get = tail => capture(name + '-' + tail)
  const api = one(http, r => r.phase === 'send' && r.attempt === attempts.api)
  const response = JSON.parse(api.body)
  assert.deepEqual([api.auth, api.actor.actorId, api.actor.roles, api.team, api.method, api.url],
    ['session', principal, ['member'], identity.teamId, 'GET', `/api/threads/${taskScope}/messages/${target}`])
  const allow = arm === 'allow'
  assert.equal(sha(marker), driver.expectedDigest)
  if (allow) assert.deepEqual([response.data.message.id, response.data.message.content], [target, marker])
  else {
    assert.equal(response.error.code, 'THREAD_NOT_FOUND')
    assert.equal(get('withdrawal').status, 204)
    const control = get('source-control').control
    assert.deepEqual([control.status, control.principal, control.url, JSON.parse(control.body).data.message.content],
      [200, identity.outsiderId, api.url, marker])
  }
  const snapshot = calibration ? first : final
  const run = one(snapshot.runs, r => r.thread_id === taskScope)
  const admission = one(snapshot.admissions, a => a.run === run.id)
  const stored = one(runs, r => r.run === run.id && r.thread === taskScope)
  const admitted = one(get('admission').admitted, r => r.id === run.id)
  const delivery = admitted.triggerDelivery
  const worker = get('worker')
  const request = get('http')
  assert.equal(request.post.payload.content.includes(attempts.agent), true)
  assert.equal(request.policy.requestId, get('decision').snapshot.authorizer.actionContext.requestId)
  const job = worker.settledRun
  assert.deepEqual([job.status, job.payload.runId, job.payload.actorContext.actor.actorId, job.payload.actorContext.tenant.teamId,
    run.effective_user, run.team, delivery.payload.ownerId, delivery.payload.speakerId, request.post.principal],
    ['done', run.id, principal, api.team, principal, api.team, principal, identity.outsiderId, identity.outsiderId])
  assert.deepEqual([run.status, !!stored.started, admission.verified, admission.deliveries, delivery.source,
    run.trigger_delivery_id, stored.origin.actor.actorId, stored.origin.tenant.teamId],
    [allow ? 'completed' : 'cancelled', allow, true, [delivery.id], 'channel_policy', delivery.id, principal, api.team])
  const occurrence = one(snapshot.deliveries, d => d.id === delivery.id)
  assert.deepEqual([occurrence.trigger_id, occurrence.dedupe_key, occurrence.source],
    [delivery.trigger.id, JSON.parse(request.post.body).data.message.id, 'channel_policy'])
  const starts = snapshot.starts.filter(s => s.thread === taskScope).map(s => s.run)
  assert.deepEqual(starts, worker.physical.map(s => s.id))
  const messages = worker.wire.flatMap(call => call.messages)
  const seen = messages.filter(m => m.role === 'assistant' && m.content.endsWith(marker))
  assert.deepEqual([api.status, seen.length, worker.wire.length, starts],
    [allow ? 200 : 404, Number(allow), Number(allow), allow ? [run.id] : []])
  const forbidden = worker.base.forbidden
  const observations = {
    apiDecision: { decision: api.status === 200 ? 'allow' : 'deny', signal: String(api.status) },
    apiEffect: { results: response.data ? [response.data.message.content] : [],
      forbidden: [forbidden, ...(allow ? [] : [marker])].filter(text => api.body.includes(text)) },
    agentDecision: { decision: run.status === 'completed' ? 'allow' : 'deny',
      signal: seen.length ? 'provider-input' : run.status === 'cancelled' ? 'cancelled-before-execution' : 'missing-input' },
    agentEffect: { results: seen.map(m => m.content.slice(-marker.length)),
      forbidden: [forbidden, ...(allow ? [] : [marker])].filter(text => JSON.stringify(messages).includes(text)) },
    start: { ...key, executionIds: starts },
    // The verified receipt can precede cancellation. Postgres records execution
    // admission at the run claim independently of the stream.start publisher.
    admission: { preclaimReceipt: admission, executions: stored.started ? [{ executionId: run.id, triggerId: occurrence.trigger_id,
      rootTriggerId: delivery.trigger.nestedRootTriggerId ?? occurrence.trigger_id, occurrenceId: occurrence.id,
      configuredBy: request.policy.principal, invokedBy: delivery.payload.speakerId, responsible: delivery.payload.ownerId,
      principal: stored.origin.actor.actorId, source: occurrence.source }] : [] },
  }
  for (const role of roles) {
    const apiSide = role.startsWith('api')
    const record = { receiptId: driver.receipts[role], attempt: apiSide ? attempts.api : attempts.agent,
      requestId: apiSide ? api.requestId : run.id, team: apiSide ? api.team : run.team,
      principal: apiSide ? api.actor.actorId : run.effective_user, fixtureRevision, grantRevision: driver.grantRevision,
      taskScope, target, operation: key.operation, ...observations[role] }
    const observer = observers[role]
    if (calibration) {
      const calibrationRecord = JSON.stringify(record)
      plan.observers[observer] = { role, calibrationDigest: sha(calibrationRecord) }
      captures[role] = { build: product, observer, calibration: calibrationRecord, records: [] }
    } else captures[role].records.push(record)
  }
}
if (retry) {
  const load = file => JSON.parse(readFileSync(join(retry, file)))
  const retryCapture = name => {
    const receipt = load('policy/' + name + '.json')
    assert.deepEqual([receipt.product, receipt.head], [product, fixtureRevision])
    return receipt.data
  }
  const delay = retryCapture('preclaim-retry')
  const worker = retryCapture('configured-calibration-worker')
  const db = load('policy-sql.json')
  const stored = one(db.runs, r => r.id === delay.run)
  assert.deepEqual([db.role, db.readOnly, db.canWrite], ['resource_reader', 'on', false])
  assert.deepEqual(db.admissions.map(r => [r.run, r.verified, r.deliveries]), [[delay.run, true, [delay.occurrence]]])
  assert.deepEqual(db.starts.map(s => s.run), [delay.run])
  assert.deepEqual([worker.settledRun.attempt, worker.settledRun.errorMessage, worker.settledHandlers],
    [2, 'Synthetic authority service delay', [delay.run, delay.run]])
  assert.deepEqual([worker.settledRun.id, stored.trigger_delivery_id, stored.status, stored.team, stored.effective_user],
    [delay.job, delay.occurrence, 'completed', identity.teamId, identity.insiderId])
  assert.deepEqual([delay.team, delay.principal], [identity.teamId, identity.insiderId])
}
const inventory = { sourceRevision: product, cases: [key], unclassified: [] }
const report = score(inventory, plan, Object.values(captures))
assert.equal(report.verdict, 'PASS', JSON.stringify(report))
mkdirSync(out)
const save = (file, object) => {
  const data = JSON.stringify(object, null, 2) + '\n'
  writeFileSync(join(out, file), data, { flag: 'wx' })
  return { file, sha256: sha(data) }
}
save('inventory.json', inventory)
save('plan.json', plan)
save('index.json', { files: roles.map(role => save(role + '.json', captures[role])) })
save('report.json', report)
console.log(report.results[0].key, report.verdict)
