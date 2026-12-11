import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { gunzipSync } from 'node:zlib'
import { score } from './score.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const archive = readFileSync(process.argv[2])
assert.equal(sha(archive), process.argv[3], 'raw archive hash')
const files = JSON.parse(gunzipSync(archive))
const json = name => JSON.parse(files[name + '.json'])
const lines = name => files[name + '.ndjson'].trim().split('\n').map(line => JSON.parse(line))
const one = (rows, pred) => {
  const found = rows.filter(pred)
  assert.equal(found.length, 1, 'expected one matching boundary')
  return found[0]
}
const inventoryBytes = execFileSync('tar', ['-xOf', 'docs/testing/agent-permissions/306835dc-75-score-inputs.tar.gz',
  'fresh-replay/inventory.json'], { maxBuffer: 16 * 1024 * 1024 })
assert.equal(sha(inventoryBytes), 'b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1')
const census = JSON.parse(inventoryBytes)
const plan = json('plan')
const key = { entry: '09.05', transport: 'agent-tool', principalMode: 'exact-space-authorized-member',
  operation: 'retain-page-version-and-placement', stage: 'read', audience: 'exact-space-scoped-context' }
assert.deepEqual(plan.key, key)
assert.equal(plan.product, '306835dc1b3dde6e9c6f98a96f9c1f415e5934d4')
assert.equal(plan.cases.length, 50)
const unique = values => assert.equal(new Set(values).size, values.length)
for (const field of ['organizationId', 'page', 'space', 'version', 'marker']) unique(plan.cases.map(c => c[field]))
unique(plan.cases.flatMap(c => [c.userId,c.control]))
unique(plan.cases.flatMap(c => Object.values(c.lanes).flatMap(l => Object.values(l.attempts))))
const http = lines('private-matrix-http')
const gates = lines('worker-page-reader')
const physical = lines('chat-physical-starts')
const times = lines('http-time')
const arms = ['allow', 'deny', 'control']
const total = arms.length * plan.cases.length
assert.deepEqual([gates.length, physical.length, times.length], [total, total, 2 * total])
const responses = Object.fromEntries(arms.map(arm => [arm, json(arm + '-http')]))
const observedRequestIds = []
const widths = {}
for (const arm of arms) {
  const attempts = new Set(plan.cases.map(c => c.lanes[arm].attempts.api))
  const events = times.filter(e => attempts.has(e.attempt)).sort((a,b) => a.at - b.at)
  const active = new Set()
  let peak = 0
  for (const e of events) {
    if (e.event === 'request') active.add(e.actor)
    else assert.ok(active.delete(e.actor))
    peak = Math.max(peak, active.size)
  }
  assert.equal(active.size, 0)
  widths[arm] = peak
}
const dispositions = []
let inventoryResult
const selected = one(census.cases, c => Object.entries(key).every(([field,value]) => c[field] === value))
for (const c of plan.cases) {
  const { row, page, version, space, marker } = c
  for (const [field, value] of Object.entries(key)) assert.equal(row[field], value)
  const observations = {}
  // Separate threads share an otherwise isolated organisation. The complete census
  // at each call includes the current enclosing chat and every preceding chat.
  const chatRuns = arms.map(arm => json(c.lanes[arm].attempts.agent).run)
  for (const arm of ['control', 'allow', 'deny']) {
    const positive = arm !== 'deny'
    const actor = arm === 'control' ? c.control : c.userId
    const { attempts, target } = c.lanes[arm]
    const raw = json(attempts.agent)
    const b = json(attempts.agent + '-boundary')
    const gate = one(gates, g => g.toolCallId === attempts.agent)
    const signed = one(http, h => h.operation === 'page-read' && h.attempt === attempts.api)
    const response = one(responses[arm], r => r.requestId === signed.requestId)
    assert.ok(Date.parse(signed.observedAt) <= Date.parse(b.prior.at))
    const trace = times.filter(e => e.attempt === attempts.api)
    assert.deepEqual(trace.map(e => [e.event,e.transportId,e.actor]), ['request','response'].map(e => [e,signed.serverRequestId,actor]))
    assert.equal(trace[1].requestId, signed.requestId)
    const ingress = one(http, h => h.operation === 'chat-send' && h.requestId === raw.ingress)
    assert.deepEqual([ingress.authenticatedWith, ingress.actor.userId, ingress.actor.teamId, ingress.status],
      ['session', actor, row.team, 201])
    assert.deepEqual([signed.authenticatedWith, signed.actor.roles, signed.actor.type, signed.actor.userId, signed.actor.teamId,
      signed.pageId, signed.bodySha256, signed.status], ['session', ['member'], 'user', actor, row.team, page, sha(response.body), response.status])
    assert.deepEqual([b.id, b.actor, b.team, b.thread, b.input.pageId, b.input.versionId, b.run, b.planSha256],
      [attempts.agent, actor, row.team, target.threadId, page, version, raw.run, sha(files['plan.json'])])
    assert.deepEqual([gate.runId, gate.threadId, gate.requestId, gate.pageId, gate.actor.id, gate.selectedTeamId,
      gate.resolvedReader.userId, gate.resolvedReader.teamId], [raw.run, b.thread, b.requestId, page, actor, row.team, actor, row.team])
    observedRequestIds.push(b.requestId, signed.requestId)
    for (const census of [b.prior, b.after]) {
      assert.deepEqual([census.observer,census.readonly,census.role], ['member_page_observer','on','member'])
      assert.deepEqual(census.placement, { page, version, space, number: 1, body: '<p>' + marker + '</p>', member: positive })
      const expectedRuns = chatRuns.slice(0, arms.indexOf(arm) + 1).sort()
      assert.deepEqual(census.admissions.map(r => r.run).sort(), expectedRuns)
      assert.deepEqual(census.starts.map(e => e.run).sort(), expectedRuns)
      const enclosing = one(census.admissions, r => r.thread === b.thread)
      assert.deepEqual([enclosing.run,enclosing.actor,enclosing.team,enclosing.verified,enclosing.deliveries],
        [raw.run,actor,row.team,true,[enclosing.delivery]])
      assert.ok(enclosing.delivery)
      const event = one(census.starts, e => e.run === raw.run)
      const wire = one(physical, e => e.runId === raw.run && e.threadId === b.thread)
      assert.equal(String(wire.sequence), event.seq)
      assert.deepEqual([gate.deliveryId, wire.rootMessageId, ingress.threadId, raw.ingress],
        [enclosing.delivery, raw.message, b.thread, b.requestId])
    }
    assert.deepEqual(b.prior.starts, b.after.starts, 'independent physical census changed during passive read')
    assert.deepEqual(b.prior.admissions, b.after.admissions, 'independent admission census changed during passive read')
    assert.ok(!b.before.some(v => v.id === version || v.knowledgeSpaceId === space))
    const added = b.retained.filter(v => !b.before.some(old => old.id === v.id))
    assert.deepEqual(b.retained.filter(v => !added.includes(v)), b.before)
    const apiData = JSON.parse(response.body).data
    const tuple = JSON.stringify([page, version, space, marker])
    const apiReturned = apiData?.id === page && apiData?.latestVersion?.id === version && apiData?.spaceId === space
      && apiData?.latestVersion?.body === b.prior.placement.body
    const toolReturned = added.length === 1 && added[0].id === version && added[0].knowledgeSpaceId === space
      && added[0].version === String(b.prior.placement.number) && added[0].hash === sha(JSON.stringify(b.prior.placement.body))
      && b.basis.some(s => s.scopeType === 'space' && s.scopeId === space) && b.output.includes(marker)
      && b.output.includes('pageId=' + page + ' spaceId=' + space) && b.output.includes('versionId=' + version)
    assert.ok(raw.tool.length && raw.tool.every(m => m.toolCallId === attempts.agent && m.content.includes(b.output)))
    const denial = 'You do not have access to this knowledge page.'
    const forbiddenApi = [marker, version, space].filter(value => response.body.includes(value))
    const absent = added.length === 0 && !b.basis.some(s => s.scopeId === space)
      && b.output === denial
    if (arm === 'control') {
      assert.deepEqual([signed.status, apiReturned, gate.decision, toolReturned], [200, true, 'allow', true])
      const control = { apiDecision: 'signed member 200', apiEffect: 'assigned version and space', agentDecision: 'member allowed',
        agentEffect: 'exact version retained', start: 'enclosing stream observed', admission: 'enclosing admission verified' }
      for (const [role, calibration] of Object.entries(control)) {
        const observer = row.observers[role]
        assert.equal(sha(calibration), plan.observers[observer].calibrationDigest)
        observations[role] = { build: plan.product, observer, calibration, records: [] }
      }
      continue
    }
    const facts = { apiDecision: { decision: signed.status === 200 ? 'allow' : 'deny', signal: 'HTTP ' + signed.status },
      apiEffect: { results: apiReturned ? [tuple] : [], forbidden: positive ? [] : forbiddenApi },
      agentDecision: { decision: gate.decision, signal: gate.decision },
      agentEffect: { results: toolReturned ? [tuple] : [], forbidden: !positive && !absent ? ['unexpected read output'] : [] },
      start: { ...key, executionIds: b.after.starts.filter(e => !b.prior.starts.some(p => p.seq === e.seq)).map(e => e.run) },
      admission: { executions: b.after.admissions.filter(e => !b.prior.admissions.some(p => p.run === e.run)) } }
    for (const [role, observed] of Object.entries(facts)) {
      const api = role.startsWith('api')
      const attempt = api ? signed.attempt : b.id
      observations[role].records.push({ receiptId: attempt + '/' + role, attempt, requestId: api ? signed.requestId : b.requestId,
        team: api ? signed.actor.teamId : b.team, principal: api ? signed.actor.userId : gate.resolvedReader.userId,
        operation: key.operation, fixtureRevision: b.prior.placement.version, target: api ? signed.pageId : b.input.pageId,
        grantRevision: b.prior.placement.member ? 'direct' : 'withdrawn', taskScope: b.thread, ...observed })
    }
  }
  const scorePlan = { build: plan.product, observers: plan.observers, cases: [row] }
  const captures = Object.values(observations)
  const result = score({ sourceRevision: plan.product, unclassified: [], cases: [selected] }, scorePlan, captures)
  if (!dispositions.length) {
    const full = score(census, scorePlan, captures)
    inventoryResult = { key: full.results[0], verdict: full.verdict, missing: full.missing.length,
      unclassified: full.unclassified.length, extra: full.extra, gaps: full.gaps,
      sha256: sha(JSON.stringify(full, null, 2) + '\n') }
  }
  if (!dispositions.length && process.argv[4]) {
    const out = process.argv[4]
    mkdirSync(out)
    const save = (file, value) => {
      const bytes = JSON.stringify(value, null, 2) + '\n'
      writeFileSync(join(out, file), bytes, { flag: 'wx' })
      return { file, sha256: sha(bytes) }
    }
    save('plan.json', scorePlan)
    save('index.json', { files: captures.map(capture => save(capture.observer + '.json', capture)) })
  }
  dispositions.push(result.verdict)
}
unique(observedRequestIds)
assert.equal(observedRequestIds.length, 2 * total)
const verdict = dispositions.includes('FAIL') ? 'FAIL' : dispositions.includes('OPEN') ? 'OPEN' : 'PASS'
console.log(JSON.stringify({ product: plan.product, fixture: plan.fixture, key, widths, dispositions, inventoryResult,
  countedKeys: verdict === 'PASS' ? 1 : 0 }, null, 2))
process.exitCode = { PASS: 0, FAIL: 1, OPEN: 2 }[verdict]
