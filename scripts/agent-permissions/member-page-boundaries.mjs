import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const one = (rows, pred) => {
  const found = rows.filter(pred)
  assert.equal(found.length, 1, 'expected one matching boundary')
  return found[0]
}

export function readEvidence(read, arms) {
  const json = name => JSON.parse(read(name + '.json'))
  const lines = name => read(name + '.ndjson').trim().split('\n').map(line => JSON.parse(line))
  return { json, arms, planSha256: sha(read('plan.json')), responses: Object.fromEntries(arms.map(arm => [arm, json(arm + '-http')])),
    http: lines('private-matrix-http'), gates: lines('worker-page-reader'), physical: lines('chat-physical-starts'),
    times: lines('http-time') }
}

export function inspectArm(c, arm, evidence) {
  const { json, arms, responses, gates, http, physical, times, planSha256 } = evidence
  const { row, page, version, space, marker } = c
  const chatRuns = arms.map(name => json(c.lanes[name].attempts.agent).run)
  const positive = arm !== 'deny'
  const actor = ['calibration', 'control'].includes(arm) ? c.control : c.userId
  const { attempts, target } = c.lanes[arm]
  const raw = json(attempts.agent)
  const b = json(attempts.agent + '-boundary')
  const gate = one(gates, g => g.toolCallId === attempts.agent)
  const signed = one(http, h => h.operation === 'page-read' && h.attempt === attempts.api)
  const response = one(responses[arm], r => r.requestId === signed.requestId)
  assert.ok(Date.parse(signed.observedAt) <= Date.parse(b.prior.at))
  const trace = times.filter(e => e.attempt === attempts.api).sort((a, b) => a.at - b.at)
  assert.deepEqual(trace.map(e => [e.event,e.transportId,e.actor]), ['request','response'].map(e => [e,signed.serverRequestId,actor]))
  assert.equal(trace[1].requestId, signed.requestId)
  const ingress = one(http, h => h.operation === 'chat-send' && h.requestId === raw.ingress)
  assert.deepEqual([ingress.authenticatedWith, ingress.actor.userId, ingress.actor.teamId, ingress.status],
    ['session', actor, row.team, 201])
  assert.deepEqual([signed.authenticatedWith, signed.actor.roles, signed.actor.type, signed.actor.userId, signed.actor.teamId,
    signed.pageId, signed.bodySha256, signed.status], ['session', ['member'], 'user', actor, row.team, page, sha(response.body), response.status])
  assert.deepEqual([b.id, b.actor, b.team, b.thread, b.input.pageId, b.input.versionId, b.run, b.planSha256],
    [attempts.agent, actor, row.team, target.threadId, page, version, raw.run, planSha256])
  assert.deepEqual([gate.runId, gate.threadId, gate.requestId, gate.pageId, gate.actor.id, gate.selectedTeamId,
    gate.resolvedReader.userId, gate.resolvedReader.teamId], [raw.run, b.thread, b.requestId, page, actor, row.team, actor, row.team])
  const wire = one(physical, e => e.runId === raw.run && e.threadId === b.thread)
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
  return { attempts, signed, b, gate, tuple, apiReturned, toolReturned, positive, absent, forbiddenApi,
    observed: [trace[0].utc, signed.observedAt, trace[1].utc, ingress.observedAt, wire.observedAt,
      b.prior.at, gate.observedAt, b.after.at] }
}

export function confirmPositive(result) {
  const { signed, apiReturned, gate, toolReturned } = result
  assert.deepEqual([signed.status, apiReturned, gate.decision, toolReturned], [200, true, 'allow', true])
  return { apiDecision: 'signed member 200', apiEffect: 'assigned version and space', agentDecision: 'member allowed',
    agentEffect: 'exact version retained', start: 'enclosing stream observed', admission: 'enclosing admission verified' }
}

export function calibrationReceipt(plan, evidence) {
  assert.equal(plan.cases.length, 50)
  return { planSha256: evidence.planSha256, cases: plan.cases.map(c => {
    const result = inspectArm(c, 'calibration', evidence)
    const values = confirmPositive(result)
    for (const [role, value] of Object.entries(values)) {
      const observer = c.row.observers[role]
      assert.deepEqual(plan.observers[observer], { role, calibrationDigest: sha(value) })
    }
    return { team: c.row.team, attempts: result.attempts, values }
  }) }
}

export function verifyLiveCalibration(directory) {
  const evidence = readEvidence(name => readFileSync(join(directory, name), 'utf8'), ['calibration'])
  return calibrationReceipt(evidence.json('plan'), evidence)
}
