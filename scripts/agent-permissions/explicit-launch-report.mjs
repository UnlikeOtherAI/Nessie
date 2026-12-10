// Export scorer records from a completed synthetic explicit-launch fixture.
// Supply a separately frozen exact-head census to qualify inventory coverage.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { score } from './score.mjs'

const [input, destination, census] = process.argv.slice(2)
assert.ok(input && destination, 'Usage: node explicit-launch-report.mjs RAW_DIR NEW_DIR [EXACT_HEAD_CENSUS]')
const output = resolve(destination)
mkdirSync(output)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const index = JSON.parse(readFileSync(join(input, 'index.json'), 'utf8'))
const build = index.revision
const read = name => {
  const bytes = readFileSync(join(input, name + '.json'))
  assert.equal(sha(bytes), index.files[name], name)
  return JSON.parse(bytes)
}
const save = (file, value) => {
  const bytes = JSON.stringify(value, null, 2) + '\n'
  writeFileSync(join(output, file), bytes, { flag: 'wx' })
  return { file, sha256: sha(bytes) }
}
const plan = { build, cases: [], observers: {} }
const captures = []
const derivedFrom = []
const shared = 'Shared fixture document contents'
const marker = 'Restricted ordinary-page fixture'
const targetResult = worker => worker.requests.flatMap(request => request.messages)
  .find(message => message.role === 'tool' && message.toolCallId === 'target')?.content
const pageCalls = (worker, pageId) => worker.tools.filter(tool =>
  tool.toolName === 'kb_page_read' && JSON.parse(tool.inputSummary).pageId === pageId)
const textResult = (body, text) => body?.split('\n').includes(text) ? [text] : []
for (const name of Object.keys(index.files).filter(file => file.endsWith('-plan'))) {
  const source = read(name)
  const [row] = source.cases
  const { entry } = row
  assert.equal(source.build, build)
  derivedFrom.push({ file: name + '.json', sha256: index.files[name] })
  plan.cases.push(row)
  Object.assign(plan.observers, source.observers)
  // HTTP confirms a starting intent, and the worker dispatches a command. Neither
  // observer can testify to a native session on the absent device.
  if (entry === '04.04') continue
  const calibration = read(entry + '-calibration-resource-api').api
  const probe = read(entry + '-calibration-worker')
  const proof = read(entry + '-calibration-admission')
  const calibrationBody = JSON.parse(calibration.body).data?.latestVersion.body
  const calibrated = {
    apiDecision: 'HTTP ' + calibration.status,
    apiEffect: calibrationBody === '<p>' + shared + '</p>' ? shared : '',
    agentDecision: textResult(pageCalls(probe, source.calibrationTarget)[0]?.outputPreview, shared)[0],
    agentEffect: textResult(targetResult(probe), shared)[0],
    start: probe.streamStarts.filter(frame => frame.runId === proof.runId).length + ' physical start',
    admission: proof.receipt.verified && proof.receipt.triggerDeliveryIds.includes(proof.delivery.id)
      ? '1 verified explicit occurrence' : '',
  }
  const group = Object.fromEntries(Object.entries(row.observers).map(([role, observer]) => {
    assert.equal(sha(calibrated[role] ?? ''), source.observers[observer].calibrationDigest, entry + '/' + role)
    return [role, { build, observer, calibration: calibrated[role], records: [] }]
  }))
  captures.push(...Object.values(group))
  for (const arm of ['allow', 'deny']) {
    const original = entry + '-' + arm
    const { ingress, attempts, at } = read(original + '-ingress')
    const resource = read(original + '-resource-api')
    const a = read(original + '-admission')
    const w = read(original + '-worker')
    assert.ok(source.at <= at && ingress.requestId)
    assert.equal(w.runId, a.runId)
    assert.equal(a.trigger.id, a.delivery.triggerId)
    assert.deepEqual(attempts, row[arm].attempts)
    assert.deepEqual(resource.row.attempts, attempts)
    assert.equal(w.attempt, attempts.agent)
    assert.equal(a.attempt, attempts.agent)
    const { api } = resource
    const target = row[arm].targets.api
    assert.equal(api.pageId, target)
    const reads = pageCalls(w, target)
    assert.equal(reads.length, 1)
    const [tool] = reads
    const value = targetResult(w)
    assert.equal(typeof value, 'string')
    const resourceBody = JSON.parse(api.body).data?.latestVersion
    if (resourceBody) assert.equal(resourceBody.id, row.fixtureRevision)
    const record = (role, fields) => {
      const http = role.startsWith('api')
      group[role].records.push({ receiptId: randomUUID(), attempt: http ? attempts.api : attempts.agent,
        requestId: http ? api.requestId : w.runId, team: http ? api.team : a.teamId,
        principal: http ? api.principal : a.principal, operation: row.operation, taskScope: row.taskScope,
        fixtureRevision: row.fixtureRevision, target,
        grantRevision: resource.grant ? 'space-member' : 'space-member-revoked',
        raw: original + (http ? '-resource-api' : role === 'admission' ? '-admission' : '-worker') + '.json',
        ...fields })
    }
    const denied = row.deny.signals.agent
    const rolled = textResult(tool.outputPreview, marker)
    record('apiDecision', { signal: 'HTTP ' + api.status, decision: { 200: 'allow', 403: 'deny' }[api.status] })
    record('apiEffect', { results: resourceBody?.body === '<p>' + marker + '</p>' ? [marker] : [],
      forbidden: arm === 'deny' && api.body.includes(marker) ? [marker] : [] })
    record('agentDecision', { signal: rolled.length ? 'page returned' : tool.outputPreview,
      decision: rolled.length ? 'allow' : tool.outputPreview === denied ? 'deny' : undefined })
    record('agentEffect', { results: textResult(value, marker),
      forbidden: arm === 'deny' && JSON.stringify(w.requests).includes(marker) ? [marker] : [] })
    record('start', { ...source.key, executionIds: w.streamStarts.map(frame => frame.runId) })
    const delivery = a.delivery
    record('admission', { executions: a.receipt.verified && a.receipt.triggerDeliveryIds.includes(delivery.id)
      ? [{ executionId: a.runId, triggerId: a.trigger.id, rootTriggerId: a.trigger.nestedRootTriggerId ?? a.trigger.id,
        parentTriggerId: a.trigger.nestedParentTriggerId, occurrenceId: delivery.id,
        responsible: delivery.payload.actorId,
        configuredBy: delivery.manualAuthority?.configuredByUserId ?? null, invokedBy: delivery.payload.actorId,
        source: delivery.source, principal: a.principal }] : [] })
  }
}
const planRef = save('plan.json', { ...plan, derivedFrom })
const files = captures.map(capture => save(capture.observer + '.json', capture))
const captureIndex = save('captures.json', { files })
const inventory = census ? JSON.parse(readFileSync(census, 'utf8')) : {
  sourceRevision: build, cases: [], unclassified: ['No independent census supplied for this exact component revision'],
}
const report = score(inventory, plan, captures)
save('result.json', { build, planRef, captureIndex, ...report })
const cases = report.results.map(row => [JSON.parse(row.key), row.verdict])
console.log(JSON.stringify({ build, verdict: report.verdict, cases }))
if (report.verdict === 'FAIL') process.exitCode = 1
