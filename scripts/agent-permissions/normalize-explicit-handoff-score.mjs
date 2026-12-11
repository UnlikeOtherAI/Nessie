import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { caseKey, score } from './score.mjs'
import { explicitLaunchRevisions } from './explicit-launch-revisions.mjs'

const [raw, independent, inventoryFile, indexHash, readerHash, httpHash, snapshotHash, output, mode] = process.argv.slice(2)
assert.ok(output, 'Expected subject directory, observer directory, census, four raw digests and a new output directory')
assert.ok(mode === undefined || mode === '--explicit-pages')
const pages = mode === '--explicit-pages'
const { product, inventory: censusHash, fixture } = explicitLaunchRevisions()
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const checked = (file, expected) => {
  const bytes = readFileSync(file)
  assert.equal(sha(bytes), expected, file)
  return bytes
}
const json = (file, hash) => JSON.parse(checked(file, hash))
const lines = (file, hash) => checked(file, hash).toString().trim().split('\n').map(JSON.parse)
const inventory = json(inventoryFile, censusHash)
const subject = json(join(raw, 'index.json'), indexHash)
if (fixture) assert.equal(subject.revision, fixture)
const read = name => json(join(raw, name + '.json'), subject.files[name])
assert.equal(inventory.sourceRevision, product)
for (const name of Object.keys(subject.files)) read(name)
const frozen = read('plan-frozen')
const release = read('qualifying-release-record')
assert.equal(frozen.productRevision, product)
assert.equal(frozen.sourceRevision, subject.revision)
assert.equal(release.productRevision, product)
assert.equal(release.censusSha256, censusHash)
assert.equal(release.observerReady, true)
assert.deepEqual(release.plans, frozen.plans)
assert.deepEqual(read('observer-ready').plans, frozen.plans)

const http = lines(join(independent, 'http-actor.ndjson'), httpHash)
const readers = lines(join(raw, 'worker-page-reader.ndjson'), readerHash)
const scope = JSON.parse(readFileSync(join(independent, 'final-sql.scope.json')))
assert.equal(scope.productRevision, product)
assert.equal(scope.fixtureRevision, subject.revision)
assert.equal(scope.captureSha256, snapshotHash)
assert.equal(scope.markerSha256, subject.files['observer-ready'])
if (pages) {
  assert.deepEqual(scope.plans, frozen.plans)
  assert.equal(scope.frozenIndexSha256, subject.files['plan-frozen'])
} else assert.deepEqual([scope.designDigest, scope.mailboxDigest], Object.values(frozen.plans))
let calibrationSql
if (pages || fixture) {
  const calibrationScope = JSON.parse(readFileSync(join(independent, 'calibration-sql.scope.json')))
  assert.equal(calibrationScope.captureSha256, release.observerCalibrationSha256)
  assert.equal(calibrationScope.markerSha256, subject.files['calibration-ready'])
  if (pages) assert.deepEqual(calibrationScope.plans, frozen.plans)
  calibrationSql = json(join(independent, 'calibration-sql.json'), release.observerCalibrationSha256)
  assert.deepEqual([calibrationSql.database, calibrationSql.role, calibrationSql.readOnly, calibrationSql.canWrite],
    ['explicit_resource_evidence_test', 'admission_observer', 'on', false])
  if (fixture) {
    for (const [phase, captureScope] of [['final', scope], ['calibration', calibrationScope]]) {
      assert.equal(captureScope.phase, phase)
      assert.equal(captureScope.productRevision, product)
      assert.equal(captureScope.fixtureRevision, fixture)
      assert.equal(captureScope.inventorySha256, censusHash)
      checked(join(independent, phase + '-sql.sql'), captureScope.sqlSha256)
      if (pages) assert.equal(captureScope.frozenIndexSha256, subject.files['plan-frozen'])
      else assert.deepEqual([captureScope.designDigest, captureScope.mailboxDigest], Object.values(frozen.plans))
    }
  }
}
const sql = json(join(independent, 'final-sql.json'), snapshotHash)
assert.deepEqual([sql.database, sql.role, sql.readOnly, sql.canWrite],
  ['explicit_resource_evidence_test', 'admission_observer', 'on', false])

const plan = { build: product, fixtureRevision: subject.revision, cases: [], observers: {} }
const captures = []
const crosswalk = []
const one = (rows, predicate, label) => {
  const matched = rows.filter(predicate)
  assert.equal(matched.length, 1, label)
  return matched[0]
}
const toolOutput = (worker, id) => worker.requests.flatMap(request => request.messages)
  .find(message => message.role === 'tool' && message.toolCallId === id)?.content
const exactText = (value, line) => value?.split('\n').includes(line)
const markup = /^\s*<p>([^<>]+)<\/p>\s*$/
const protectedText = value => markup.exec(value ?? '')?.[1]
const httpRoute = '/api/knowledge-base/pages/:pageId'

const explicitRoutes = {
  '04.01': '/api/agents/:agentId/todos/:todoId/run',
  '04.05': '/api/integrations/products/:productSlug/project-handoff',
  '04.07': '/api/projects/:projectId/boards/:boardId/project-manager',
}
const normalizeCase = entry => {
  const arms = []
  const source = read(entry + '-plan')
  const [row] = source.cases
  assert.equal(source.productRevision, product)
  assert.equal(source.sourceRevision, subject.revision)
  assert.equal(subject.files[entry + '-plan'], frozen.plans[entry + '-plan.json'])
  one(inventory.cases, candidate => caseKey(candidate) === caseKey(row), 'frozen full key')
  assert.equal(row.team, source.teamId)
  const design = entry === '04.08'
  const ingressRoute = pages ? explicitRoutes[entry] : design ? '/api/designer/continue-in-chat' : '/api/mailbox'
  const rejected = source.observerScopes.find(scope => scope.state === 'rejected')
  const member = (record, expected) => {
    assert.equal(record.authenticatedWith, 'session')
    assert.deepEqual([record.actor.type, record.actor.id, record.actor.organizationId,
      record.actor.teamId, record.actor.uoaSubject], ['user', source.actor, source.organizationId, source.teamId, null])
    assert.equal(record.status, expected)
    if (fixture) assert.deepEqual(record.actor.roles, [entry === '04.09' ? 'admin' : 'member'])
  }
  const findIngress = (place, predicate) => one(http, record => record.route === ingressRoute
    && (pages || (design ? record.designOccurrences.includes(place.correlationId) : record.correlationId === place.correlationId))
    && predicate(record), 'signed occurrence')
  if (!pages) {
    const negative = read(entry + '-denied-start')
    assert.deepEqual(negative.before, negative.after)
    const rejection = findIngress(rejected, record => record.status === negative.denied.status
      && (!fixture || record.requestId === negative.denied.requestId))
    if (fixture) member(rejection, negative.denied.status)
    assert.ok(!sql.records.some(record => record.entry === entry && record.kickoff_occurrence_arms.includes('rejected')))
    if (!design) assert.ok(!sql.mail.some(record => record.arm === 'rejected' && record.id))
  }
  const group = Object.fromEntries(Object.entries(row.observers).map(([role, observer]) =>
    [role, { build: product, observer, records: [] }]))
  const shared = source.calibration.apiEffect
  let marker
  for (const state of ['calibration', 'allow', 'deny']) {
    const allowed = state !== 'deny'
    const calibration = state === 'calibration'
    const key = entry + '-' + state
    const place = one(source.observerScopes, item => item.state === state, 'frozen arm')
    assert.equal(place.channelId, row.taskScope)
    const { ingress, attempts, at } = read(key + '-ingress')
    assert.ok(source.at <= at)
    if (fixture && !calibration) assert.ok(Date.parse(calibrationSql.at) < Date.parse(at))
    const post = findIngress(place, record => record.requestId === ingress.requestId)
    member(post, pages ? (entry === '04.07' ? 200 : 202) : design ? 200 : 201)
    if (!pages && !design) assert.equal(post.threadId, place.threadId)
    const a = read(key + '-admission')
    const w = read(key + '-worker')
    const { api, grant } = read(key + '-resource-api')
    const target = calibration ? source.calibrationTarget : row[state].targets.api
    const version = JSON.parse(api.body).data?.latestVersion
    const get = one(http, record => record.route === httpRoute && record.requestId === api.requestId, 'signed page request')
    member(get, allowed ? 200 : 403)
    assert.equal(get.pageId, target)
    assert.equal(api.pageId, target)
    assert.equal(api.status, get.status)
    assert.equal(Boolean(grant), allowed)
    assert.equal(api.principal, source.actor)
    assert.equal(api.team, source.teamId)
    if (allowed && !calibration) {
      assert.equal(version.id, row.fixtureRevision)
      assert.equal(sha(version.body), source.sourceBytes)
      marker = protectedText(version.body)
      assert.equal(sha(marker), row.allow.expectedDigest)
    }
    const observed = one(sql.records, value => value.run_id === a.runId && value.entry === entry, 'independent run')
    const checkMailbox = (snapshot, observation) => {
      const mail = one(snapshot.mail, item => item.arm === state, 'correlated durable human mailbox')
      assert.deepEqual([mail.id, mail.actor_id, mail.actor_type, mail.creation_team_id, mail.organization_id,
        mail.thread_id, mail.correlation_id, mail.trigger_delivery_id, mail.originating_run_id, mail.status],
      [observation.delivery_subject_id, source.actor, 'user', source.teamId, source.organizationId,
        place.threadId, place.correlationId, observation.delivery_id, null, 'delivered'])
      if (fixture) assert.equal(mail.to_agent_id, observation.agent_id)
    }
    if (calibrationSql && calibration) {
      const earlier = one(calibrationSql.records, record => record.entry === entry && record.run_id === a.runId,
        'pre-release independently observed calibration')
      assert.deepEqual([earlier.delivery_id, earlier.verified], [a.delivery.id, true])
      if (entry === '04.09') {
        assert.equal(earlier.delivery_kind, 'mailbox_dispatch')
        assert.equal(earlier.delivery_subject_id, observed.delivery_subject_id)
        checkMailbox(calibrationSql, earlier)
      } else assert.equal(earlier.kickoff_id, a.kickoff.id)
    }
    const run = pages ? { ...observed, thread: observed.thread_id, channel: observed.channel_id,
      actor_type: observed.stored_actor_type, actor_id: observed.stored_actor_id, stored_org: observed.stored_org_id,
      stored_team: observed.stored_team_id, uoa_subject: observed.stored_uoa_subject, delivery_actor: observed.delivery_actor_id,
      delivery_org: observed.delivery_org_id, delivery_team: observed.delivery_team_id, delivery_subject: observed.delivery_uoa_subject,
      effective_user: observed.stored_effective_user_id, stored_request: observed.stored_request_id,
      delivery_status: a.delivery.status, admitted_revision: observed.launch_revision, run_started_at: observed.started_at,
      durable_tool_calls: observed.tool_calls } : observed
    assert.deepEqual([run.thread, run.channel, run.org, run.team], [place.threadId, place.channelId, source.organizationId, source.teamId])
    assert.deepEqual([run.actor_type, run.actor_id, run.stored_org, run.stored_team, run.uoa_subject],
      ['user', source.actor, source.organizationId, source.teamId, null])
    assert.deepEqual([run.delivery_actor, run.delivery_org, run.delivery_team, run.delivery_subject],
      [source.actor, source.organizationId, source.teamId, null])
    assert.ok(run.effective_user === null || run.effective_user === source.actor)
    assert.deepEqual([run.verified, run.source, run.delivery_status, run.launch_parent_run_id, run.nested_lineage],
      [true, 'explicit_human_start', 'delivered', null, null])
    assert.deepEqual(run.trigger_delivery_ids, [run.delivery_id])
    assert.equal(run.delivery_id, a.delivery.id)
    assert.equal(run.admitted_revision, a.delivery.launchRevision)
    // The initial snapshot used the nullable Run.triggerId. Confirm the
    // deterministic exact-product trigger identity from its observed dedupe key.
    const dedupe = run.dedupe_key
    const triggerId = [dedupe.slice(0, 8), dedupe.slice(8, 12), '8' + dedupe.slice(13, 16),
      'a' + dedupe.slice(17, 20), dedupe.slice(20, 32)].join('-')
    assert.equal(triggerId, a.delivery.triggerId)
    assert.deepEqual([a.trigger.id, a.trigger.nestedRootTriggerId, a.trigger.nestedParentTriggerId], [triggerId, null, null])
    if (pages) {
      assert.equal(run.trigger_id, triggerId)
      assert.equal(run.current_revision, run.admitted_revision)
      assert.deepEqual([run.trigger_message_id, run.kickoff_id], [a.kickoff.id, a.kickoff.id])
      const planned = one(sql.subjects, item => item.entry === entry && item.arm === state, 'frozen launch subject')
      assert.equal(planned.subject_id, place.subjectId)
      if (entry === '04.01') {
        assert.equal(run.delivery_kind, 'todo_run_now')
        assert.deepEqual([post.todoId, run.delivery_subject_id, planned.todo_id, post.channelId, post.agentId, planned.todo_team_id],
          [place.subjectId, place.subjectId, place.subjectId, place.channelId, run.agent_id, source.teamId])
      } else if (entry === '04.05') {
        assert.equal(run.delivery_kind, 'integration_handoff')
        assert.equal(run.delivery_subject_id, place.threadId)
        assert.equal(post.acceptedMessageId, run.kickoff_id)
        assert.equal(run.kickoff_user_id, source.actor)
      } else {
        assert.equal(run.delivery_kind, 'board_project_manager')
        assert.deepEqual([post.boardId, run.delivery_subject_id, run.kickoff_board_id, planned.board_id,
          post.projectId, run.kickoff_project_id, post.requestId],
        [place.subjectId, place.subjectId, place.subjectId, place.subjectId,
          planned.board_project_id, planned.board_project_id, run.board_request_id])
      }
    } else if (design) {
      assert.equal(run.delivery_kind, 'designer_draft')
      assert.equal(run.delivery_subject_id, place.threadId)
      assert.equal(run.delivery_channel, place.channelId)
      assert.equal(run.kickoff_id, a.kickoff.id)
      assert.equal(run.draft_requested_by, source.actor)
      assert.deepEqual(run.kickoff_occurrence_arms, [state])
    } else {
      assert.equal(run.delivery_kind, 'mailbox_dispatch')
      checkMailbox(sql, run)
    }
    assert.equal(w.runId, run.run_id)
    assert.equal(w.claims.length, 1)
    assert.equal(w.claims[0].queueJobId, w.finalState.id)
    assert.equal(w.claims[0].runId, run.run_id)
    assert.equal(w.streamStarts.length, 1)
    assert.deepEqual([w.streamStarts[0].runId, w.streamStarts[0].threadId], [run.run_id, place.threadId])
    assert.ok(run.run_started_at)
    const gate = one(readers, item => item.runId === run.run_id && item.pageId === target
      && item.toolCallId === 'target', 'native target gate')
    assert.deepEqual(gate, one(read(key + '-worker-reader').records,
      item => item.pageId === target && item.toolCallId === 'target', 'indexed native gate'))
    assert.deepEqual([gate.kind, gate.deliveryId, gate.threadId, gate.organizationId, gate.selectedTeamId],
      ['worker-native-page-gate.v1', run.delivery_id, place.threadId, source.organizationId, source.teamId])
    assert.deepEqual([gate.actor.type, gate.actor.id, gate.resolvedReader.userId, gate.resolvedReader.teamId,
      gate.resolvedReader.disclosureKind, gate.resolvedReader.disclosureUserId, gate.decision],
    ['user', source.actor, source.actor, source.teamId, 'user', source.actor, allowed ? 'allow' : 'deny'])
    assert.ok(gate.actor.effectiveUserId === null || gate.actor.effectiveUserId === source.actor)
    const call = one(w.tools, record => record.toolName === 'kb_page_read'
      && JSON.parse(record.inputSummary).pageId === target, 'target ToolCall')
    const durable = one(run.durable_tool_calls, record => record.id === call.id, 'independent ToolCall')
    assert.ok(Date.parse(durable.startedAt) <= Date.parse(gate.observedAt))
    assert.ok(Date.parse(gate.observedAt) <= Date.parse(durable.endedAt))
    const result = toolOutput(w, 'target')
    assert.equal(typeof result, 'string')
    const expectedText = calibration ? shared : marker
    assert.equal(exactText(call.outputPreview, expectedText), allowed)
    assert.equal(exactText(result, expectedText), allowed)
    if (allowed) assert.ok(result.includes(version.id))
    if (!allowed) {
      assert.equal(call.outputPreview, row.deny.signals.agent)
      assert.ok(result.includes(call.outputPreview))
      assert.ok(!api.body.includes(marker) && !JSON.stringify(w.requests).includes(marker))
    }
    arms.push({ entry, state, channelId: place.channelId, threadId: place.threadId,
      ingressRequestId: post.requestId, apiRequestId: get.requestId, storedRequestId: run.stored_request,
      nativeRequestId: gate.requestId, occurrenceCorrelation: place.correlationId, deliveryId: run.delivery_id,
      triggerId, durableToolCallId: call.id, nativeToolCallId: gate.toolCallId, runId: run.run_id,
      effectiveUserId: run.effective_user, rawApiStatus: get.status, nativeDecision: gate.decision,
      ...(fixture ? { signedOrganizationRoles: post.actor.roles, organizationId: post.actor.organizationId,
        teamId: post.actor.teamId, signedActorId: post.actor.id } : {}),
      physicalStarts: w.streamStarts.length, queueClaims: w.claims.length })
    if (calibration) {
      assert.equal(protectedText(version.body), shared)
      const values = { apiDecision: 'HTTP ' + get.status, apiEffect: shared, agentDecision: shared,
        agentEffect: shared, start: w.streamStarts.length + ' physical start', admission: '1 verified explicit occurrence' }
      for (const [role, value] of Object.entries(values)) {
        assert.equal(sha(value), source.observers[row.observers[role]].calibrationDigest)
        group[role].calibration = value
      }
      continue
    }
    assert.deepEqual(attempts, row[state].attempts)
    assert.equal(a.attempt, attempts.agent)
    assert.equal(w.attempt, attempts.agent)
    const append = (role, side, facts, rawInput) => group[role].records.push({
      receiptId: attempts[side] + '-' + role, attempt: attempts[side],
      requestId: side === 'api' ? get.requestId : gate.requestId, team: get.actor.teamId,
      principal: get.actor.id, operation: row.operation, taskScope: place.channelId,
      fixtureRevision: row.fixtureRevision, target, grantRevision: grant ? 'space-member' : 'space-member-revoked',
      ...facts, raw: rawInput,
    })
    const apiRaw = [httpHash, subject.files[key + '-resource-api']]
    const workerRaw = [readerHash, subject.files[key + '-worker']]
    append('apiDecision', 'api', { decision: state, signal: 'HTTP ' + get.status }, apiRaw)
    append('apiEffect', 'api', { results: allowed ? [marker] : [], forbidden: [] }, apiRaw)
    append('agentDecision', 'agent', { decision: gate.decision, signal: allowed ? 'page returned' : call.outputPreview }, workerRaw)
    append('agentEffect', 'agent', { results: allowed ? [marker] : [], forbidden: [] }, workerRaw)
    append('start', 'agent', { ...source.key, executionIds: w.streamStarts.map(event => event.runId) }, workerRaw)
    append('admission', 'agent', { executions: [{ executionId: run.run_id, triggerId,
      rootTriggerId: triggerId, parentTriggerId: null, occurrenceId: run.delivery_id, configuredBy: null,
      invokedBy: run.delivery_actor, responsible: run.delivery_actor, principal: gate.resolvedReader.userId,
      source: run.source }] }, [snapshotHash, subject.files[key + '-admission']])
  }
  plan.cases.push(row)
  Object.assign(plan.observers, source.observers)
  captures.push(...Object.values(group))
  crosswalk.push(...arms)
}

const unmatched = []
for (const entry of pages ? Object.keys(explicitRoutes) : ['04.08', '04.09']) {
  try {
    normalizeCase(entry)
  } catch (error) {
    if (!fixture || error.code !== 'ERR_ASSERTION') throw error
    unmatched.push({ entry, reason: error.message, check: error.stack.split('\n').find(line => line.includes('at normalizeCase')) })
  }
}
const result = score(inventory, plan, captures)
mkdirSync(output)
const save = (file, data) => {
  const bytes = JSON.stringify(data, null, 2) + '\n'
  writeFileSync(join(output, file), bytes, { flag: 'wx', mode: 0o600 })
  return { file, sha256: sha(bytes) }
}
const planRef = save('plan.json', { ...plan, rawPlans: frozen.plans })
const captureIndex = save('index.json', { files: captures.map(group => save(group.observer + '.json', group)) })
const crosswalkRef = save('crosswalk.json', { scope, indexHash, readerHash, httpHash, censusHash,
  ...(fixture ? { calibrationHash: release.observerCalibrationSha256 } : {}), arms: crosswalk })
if (unmatched.length) save('unmatched.json', unmatched)
const report = save('result.json', result)
console.log(JSON.stringify({ planRef, captureIndex, crosswalkRef, report, verdict: result.verdict,
  missing: result.missing.length, results: result.results, ...(unmatched.length ? { unmatched } : {}) }))
if (unmatched.length) process.exitCode = 2
