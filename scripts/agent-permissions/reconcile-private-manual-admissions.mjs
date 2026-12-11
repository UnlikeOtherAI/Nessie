import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const [manifestFile, manifestSha256, output] = process.argv.slice(2)
assert.ok(manifestFile && manifestSha256 && output, 'Expected capture manifest, pinned digest and new output')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const manifestBytes = readFileSync(manifestFile)
assert.equal(digest(manifestBytes), manifestSha256)
const manifest = JSON.parse(manifestBytes)
const directory = dirname(manifestFile)
function pinned(file, hash) {
  assert.match(file, /^[a-z0-9.-]+$/)
  assert.match(hash, /^[a-f0-9]{64}$/)
  const bytes = readFileSync(join(directory, file))
  assert.equal(digest(bytes), hash, 'Raw evidence digest differs for ' + file)
  return bytes
}
const raw = file => pinned(file, manifest[file])
const index = JSON.parse(raw('index.json'))
const records = new Map(index.files.map(({ file, sha256 }) => [file, JSON.parse(pinned(file, sha256))]))
assert.equal(records.size, index.files.length)
const plan = records.get('plan.json')
const scope = JSON.parse(raw('manual-admission.scope.json'))
assert.equal(scope.productRevision, '87a889cdaad8b63c84581e80f3c5d493c47640d0')
assert.equal(scope.overlayRevision, plan.sourceRevision)
assert.equal(scope.overlayRevision, index.sourceRevision)
assert.equal(scope.planSha256, index.files.find(ref => ref.file === 'plan.json').sha256)
assert.equal(scope.readinessSha256, index.files.find(ref => ref.file === 'observer-ready.json').sha256)
const dbBytes = raw('manual-admission.json')
assert.equal(scope.captureSha256, digest(dbBytes))
assert.equal(scope.sqlSha256, digest(raw('manual-admission.sql')))
const db = JSON.parse(dbBytes)
assert.equal(db.role, 'admission_observer')
assert.equal(db.readOnly, 'on')
assert.equal(db.canWriteRuns, false)
assert.deepEqual(plan.rows.map(row => row.state), ['allow', 'deny', 'revoke-after-read'])
const readLines = file => raw(file).toString('utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
const http = readLines('manual-http-actor.ndjson')
const gate = readLines('worker-page-reader.ndjson')

function only(rows, predicate, reason) {
  const matched = rows.filter(predicate)
  assert.equal(matched.length, 1, reason)
  return matched[0]
}
function signed(operation, requestId, row) {
  const seen = only(http, r => r.operation === operation && r.requestId === requestId, 'Missing independent HTTP actor')
  assert.equal(seen.authenticatedWith, 'session')
  assert.equal(seen.actor.type, 'user')
  assert.equal(seen.actor.userId, row.owner)
  assert.equal(seen.actor.teamId, row.teamId)
  return seen
}

const results = plan.rows.map(row => {
  assert.equal(row.entry, '03.01')
  assert.equal(row.kind, 'manual')
  assert.equal(row.principalMode, 'private-owner')
  const prefix = '03.01-' + row.state + '-'
  const load = section => {
    const value = records.get(prefix + section + '.json')
    assert.deepEqual(value.plan, { file: 'plan.json', sha256: scope.planSha256 })
    assert.deepEqual(value.attempts, row.attempts)
    return value
  }
  const fire = load('manual-fire')
  const page = load('api').request
  const caller = signed('manual-fire', fire.request.requestId, row)
  const reader = signed('page-read', page.requestId, row)
  assert.equal(caller.status, 202)
  assert.equal(caller.triggerId, fire.triggerId)
  assert.equal(caller.dedupeKey, row.attempts.worker)
  assert.equal(reader.pageId, row.target)
  assert.equal(reader.status, page.status)
  assert.equal(reader.status, row.expectedApiStatus)
  assert.equal(reader.actor.organizationId, caller.actor.organizationId)
  const stored = only(db.records, item => item.threadId === row.threadId && item.runId,
    'Missing independent run for the frozen thread')
  assert.equal(stored.deliveryId, fire.delivery.id)
  assert.equal(stored.triggerId, caller.triggerId)
  assert.equal(JSON.parse(fire.request.body).data.runId, stored.runId)
  assert.equal(stored.dedupeKey, fire.delivery.dedupeKey)
  assert.ok(stored.dedupeKey.endsWith(':' + caller.dedupeKey))
  assert.equal(stored.admissionVerified, true)
  assert.equal(stored.source, 'manual')
  // Run now fires the fixture’s private scheduled Trigger through a manual delivery.
  assert.equal(stored.triggerType, 'scheduled')
  assert.equal(stored.privateTriggerOwnerId, row.owner)
  assert.equal(stored.manualInvokerId, caller.actor.userId)
  assert.equal(stored.manualInvokerTeamId, caller.actor.teamId)
  assert.equal(stored.manualInvokerOrganizationId, caller.actor.organizationId)
  assert.equal(stored.manualInvokerSubject, caller.actor.uoaSubject)
  assert.equal(stored.storedTeamId, reader.actor.teamId)
  assert.equal(stored.storedOrganizationId, reader.actor.organizationId)
  assert.equal(stored.admittedRevision, stored.currentRevision)
  assert.deepEqual(stored.contributingDeliveries, [stored.deliveryId])

  const start = load('starts')
  assert.equal(start.starts.length, row.expectedPhysicalStarts)
  assert.equal(start.starts[0].executionId, stored.runId)
  assert.equal(start.starts[0].threadId, row.threadId)
  const tools = load('worker-decision')
  assert.equal(tools.runId, stored.runId)
  const call = only(tools.tools, tool => tool.toolName === 'kb_page_read' &&
    JSON.parse(tool.inputSummary).pageId === row.target, 'Missing native ToolCall')
  const live = only(gate, item => item.kind === 'worker-native-page-gate.v1' && item.runId === stored.runId &&
    item.threadId === row.threadId && item.pageId === row.target && item.toolCallId === 'private-page',
  'Missing unique native page-gate observation')
  const observedAt = Date.parse(live.observedAt)
  assert.ok(Date.parse(call.startedAt) <= observedAt && observedAt <= Date.parse(call.endedAt),
    'The native gate observation did not occur inside the matched durable ToolCall')
  const effect = load('worker-effect')
  assert.equal(effect.runId, stored.runId)
  const providerResults = effect.wire.flatMap(frame => frame.messages)
    .filter(message => message.role === 'tool' && message.toolCallId === live.toolCallId)
  if (row.state === 'revoke-after-read') {
    assert.equal(effect.withdrawal.toolCallId, call.id)
    assert.equal(providerResults.length, 0)
  } else assert.equal(providerResults.length, 1)
  assert.equal(live.organizationId, reader.actor.organizationId)
  assert.equal(live.selectedTeamId, reader.actor.teamId)
  if (live.deliveryId !== null) assert.equal(live.deliveryId, stored.deliveryId)
  const expectedDecision = row.state === 'deny' ? 'deny' : 'allow'
  assert.equal(live.decision, expectedDecision)
  const resolved = live.resolvedReader
  const authorityGaps = []
  if (resolved?.userId !== reader.actor.userId || resolved?.teamId !== reader.actor.teamId) {
    authorityGaps.push('The actual gate did not establish the REST reader in the exact selected team')
  }
  if (reader.actor.uoaSubject !== null && resolved?.verifiedReaderUoaSubject !== reader.actor.uoaSubject) {
    authorityGaps.push('The gate did not establish the same verified UOA subject')
  }
  if (row.state === 'revoke-after-read') {
    authorityGaps.push('The page GET does not compare provider reuse after the read')
  }
  return { state: row.state, attempts: row.attempts, pageId: row.target, fire: caller, reader, stored, live,
    durableToolCallId: call.id, providerResults: providerResults.length, authorityGaps }
})

writeFileSync(output, JSON.stringify({ scope, manifestSha256, results }, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
