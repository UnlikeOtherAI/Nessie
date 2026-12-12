import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [raw, indexSha256, actorSha256, snapshotPath, snapshotSha256, output] = process.argv.slice(2)
assert.ok(raw && snapshotPath && output, 'Expected raw directory, index and actor digests, snapshot and digest, and new output directory')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const pinned = (file, sha256) => {
  assert.match(sha256, /^[a-f0-9]{64}$/)
  const bytes = readFileSync(file)
  assert.equal(digest(bytes), sha256, 'Raw digest differs for ' + file)
  return bytes
}
const load = (file, sha256) => JSON.parse(pinned(file, sha256))
const index = load(join(raw, 'index.json'), indexSha256)
const files = new Map(index.files.map(({ file, sha256 }) => {
  assert.match(file, /^[a-z0-9.-]+\.json$/)
  return [file, pinned(join(raw, file), sha256)]
}))
assert.equal(files.size, index.files.length)
const record = file => JSON.parse(files.get(file))
const plan = record('plan.json')
const fixture = record('fixture.json')
const planRef = { file: 'plan.json', sha256: digest(files.get('plan.json')) }
const build = '5713e550f49761bb7689d9b87027139c202c4c80'
assert.equal(plan.sourceRevision, build)
assert.equal(index.sourceRevision, build)
assert.deepEqual(fixture.plan, planRef)
assert.equal(fixture.space.visibility, 'private')
assert.equal(record('ownerless-private-space-rest.json').space.userId, null)
const bodyMatch = /^<p>([^<>]+)<\/p>$/.exec(fixture.target.body)
assert.ok(bodyMatch, 'Expected a single synthetic paragraph')
const marker = bodyMatch[1]
const rawActors = pinned(join(raw, 'api-actor-observer.ndjson'), actorSha256)
const actors = rawActors.toString('utf8').trim().split('\n').map(line => JSON.parse(line))
const snapshot = load(snapshotPath, snapshotSha256)
assert.equal(snapshot.transactionReadOnly, 'on')
assert.equal(snapshot.database, 'private_trigger_evidence_test')
assert.equal(snapshot.rows.length, plan.rows.length)

const references = file => ({ file, sha256: digest(files.get(file)) })
const roles = ['apiDecision', 'apiEffect', 'agentDecision', 'agentEffect', 'start', 'admission']
const witnesses = Object.fromEntries(roles.map(role => [role, 'private-page-' + role]))
const captures = Object.fromEntries(roles.map(role => [role, { build, observer: witnesses[role], records: [] }]))
const cases = new Map()
const report = []
let calibration

for (const row of plan.rows) {
  const arm = row.state
  const allow = arm === 'allow'
  const retained = arm === 'revoke-after-read'
  const { entry, transport, principalMode, operation, stage, audience } = row
  const dimensions = { entry, transport, principalMode, operation, stage, audience }
  const key = JSON.stringify(Object.values(dimensions))
  const prefix = entry + '-' + arm + '-'
  const scoped = name => {
    const file = prefix + name + '.json'
    const data = record(file)
    assert.deepEqual(data.plan, planRef)
    assert.deepEqual(data.attempts, row.attempts)
    return [data, references(file)]
  }

  const [api, apiRef] = scoped('api')
  const apiActor = actors.filter(actor => actor.requestId === api.request.requestId)
  assert.equal(apiActor.length, 1)
  const [observed] = apiActor
  assert.equal(observed.target, row.target)
  assert.equal(observed.status, row.expectedApiStatus)
  assert.equal(api.request.status, observed.status)
  assert.equal(observed.actor.id, row.owner)
  assert.equal(observed.actor.type, 'user')
  assert.equal(observed.actor.teamId, row.teamId)
  assert.equal(observed.actor.projectId, row.projectId)
  assert.ok(actors.some(actor => actor.target === row.target && actor.actor === null && actor.status === 401))
  assert.equal(api.shared.status, 200)
  const sharedBody = JSON.parse(api.shared.body).data.latestVersion.body
  const sharedContent = /^<p>([^<>]+)<\/p>$/.exec(sharedBody)?.[1]
  assert.equal(digest(sharedContent), plan.calibration.expectedSha256)
  const sharedActor = actors.filter(actor => actor.requestId === api.shared.requestId)
  assert.equal(sharedActor.length, 1)
  assert.equal(sharedActor[0].actor.id, row.owner)
  assert.equal(sharedActor[0].target, plan.calibration.target)
  if (allow || retained) {
    const page = JSON.parse(api.request.body).data
    assert.equal(page.id, row.target)
    assert.equal(page.latestVersion.id, row.fixtureRevision)
    assert.equal(page.latestVersion.body, fixture.target.body)
  } else {
    assert.equal(api.request.body.includes(marker), false)
    assert.ok(JSON.parse(api.request.body).error.code)
  }

  const [admission, admissionRef] = scoped('admission')
  const [starts, startsRef] = scoped('starts')
  const [decision, decisionRef] = scoped('worker-decision')
  const [effect, effectRef] = scoped('worker-effect')
  const [publication, publicationRef] = scoped('publication')
  const matches = snapshot.rows.filter(observation => observation.thread_id === row.threadId)
  assert.equal(matches.length, 1)
  const [db] = matches
  assert.equal(db.channel_id, plan.channelId)
  assert.equal(db.verified, true)
  assert.equal(db.trigger_author, row.owner)
  assert.equal(db.authorization_origin.actionContext.effectiveUserId, row.owner)
  assert.equal(db.authorization_origin.tenant.teamId, row.teamId)
  assert.equal(db.authorization_origin.tenant.organizationId, observed.actor.organizationId)
  assert.equal(db.admitted_revision, db.current_revision)
  assert.deepEqual(db.trigger_delivery_ids, [db.trigger_delivery_id])
  assert.equal(admission.admitted.length, 1)
  assert.equal(admission.admitted[0].id, db.run_id)
  assert.equal(admission.delivery.triggerId, db.trigger_id)
  assert.equal(admission.delivery.id, db.trigger_delivery_id)
  assert.equal(admission.delivery.source, db.source)
  assert.equal(admission.trigger.nestedRootTriggerId, null)
  assert.equal(db.nested_lineage, null)
  assert.equal(db.launch_parent_run_id, null)
  assert.equal(Boolean(admission.currentGrant), arm !== 'deny')
  if (admission.currentGrant) assert.equal(admission.currentGrant.userId, row.owner)

  assert.equal(starts.queueJob.status, 'done')
  assert.equal(starts.status, retained ? 'failed' : 'completed')
  assert.equal(starts.starts.length, row.expectedPhysicalStarts)
  const [physical] = starts.starts
  assert.equal(physical.executionId, db.run_id)
  assert.equal(physical.threadId, row.threadId)
  assert.equal(physical.frame.runId, db.run_id)
  assert.equal(physical.frame.threadId, row.threadId)
  assert.equal(decision.runId, db.run_id)
  assert.equal(effect.runId, db.run_id)
  const read = target => decision.tools.filter(call => call.toolName === 'kb_page_read'
    && JSON.parse(call.inputSummary).pageId === target)
  const targetCalls = read(row.target)
  const sharedCalls = read(plan.calibration.target)
  assert.equal(targetCalls.length, 1)
  assert.equal(sharedCalls.length, 1)
  const [tool] = targetCalls
  assert.equal(tool.runId, db.run_id)
  assert.ok(sharedCalls[0].outputPreview.includes(sharedContent))
  const messages = effect.wire.flatMap(frame => frame.messages)
  const toolResults = id => messages.filter(message => message.role === 'tool' && message.toolCallId === id)
  assert.ok(toolResults('public-page').some(message => message.content.includes(sharedContent)))
  if (!calibration) {
    const observedStart = publication.frames.find(frame => frame.event === 'stream.start'
      && frame.threadId === row.threadId && frame.frame.runId === db.run_id)
    assert.ok(observedStart, 'Expected start in the real stream observation')
    const observedShared = toolResults('public-page')[0].content.trimEnd().split('\n').at(-1)
    assert.equal(digest(observedShared), plan.calibration.expectedSha256)
    calibration = {
      apiDecision: String(api.shared.status),
      apiEffect: sharedContent,
      agentDecision: sharedCalls[0].toolName,
      agentEffect: observedShared,
      start: observedStart.event,
      admission: String(db.verified),
    }
  }
  const protectedResults = toolResults('private-page')
  assert.equal(protectedResults.length, retained ? 0 : 1)
  if (allow) {
    assert.equal(digest(marker), row.expectedContentSha256)
    assert.equal(protectedResults[0].content.trimEnd().split('\n').at(-1), marker)
    assert.ok(tool.outputPreview.includes(marker))
    assert.equal(publication.memberRead.replies.filter(reply => reply.content === marker).length, 1)
    for (const withheld of [publication.outsiderRead, publication.siblingRead, publication.revoked]) {
      assert.equal(JSON.stringify(withheld).includes(marker), false)
    }
  } else {
    assert.equal(JSON.stringify(effect.wire).includes(marker), false)
    assert.equal(JSON.stringify(publication.memberRead).includes(marker), false)
    if (retained) {
      assert.ok(tool.outputPreview.includes(marker))
      assert.equal(effect.withdrawal.toolCallId, tool.id)
    } else {
      assert.equal(tool.outputPreview, row.expectedWorkerSignal)
      assert.ok(protectedResults[0].content.includes(row.expectedWorkerSignal))
    }
  }
  assert.equal(JSON.stringify(publication.frames).includes(marker), false)

  report.push({ ...dimensions, arm, taskScope: row.threadId, target: row.target, fixtureRevision: row.fixtureRevision,
    grantRevision: row.grantRevision, plan: planRef, attempts: row.attempts, apiRequestId: api.request.requestId,
    workerRequestId: db.authorization_origin.actionContext.requestId, toolCallId: tool.id,
    executionId: db.run_id, occurrenceId: db.trigger_delivery_id, triggerId: db.trigger_id,
    physicalStartedAt: physical.observedAt, snapshotAt: snapshot.observedAt, terminalStatus: starts.status,
    actualApiActor: observed.actor, roleObservers: { apiRef, admissionRef, startsRef, decisionRef, effectRef, publicationRef },
    protectedProviderResult: allow ? digest(marker) : null, recipientProbe: allow ? 'member-only' : 'marker-withheld',
    disposition: retained ? 'separate reuse arm, no same-operation API comparison'
      : entry === '07.01' ? 'read compared, immediate event publisher is not independently observed' : 'read compared' })
  if (retained) continue

  const expectedSource = row.kind === 'scheduled' ? 'scheduler' : 'webhook'
  const lineage = row.kind === 'event' ? undefined
    : { responsible: row.owner, configuredBy: row.owner, invokedBy: null, source: expectedSource,
      principal: row.owner, parentTriggerId: null }
  if (lineage) assert.equal(db.source, expectedSource)
  const planned = { taskScope: row.taskScope, attempts: { api: row.attempts.api, agent: row.attempts.worker },
    principal: row.owner, targets: { api: row.target, agent: row.target }, grantRevision: row.grantRevision,
    starts: row.expectedPhysicalStarts, signals: { api: 'HTTP ' + row.expectedApiStatus, agent: row.expectedWorkerSignal },
    ...(lineage ? { lineage } : {}), ...(allow ? { expectedDigest: row.expectedContentSha256 } : {}) }
  if (!cases.has(key)) cases.set(key, { ...dimensions, team: row.teamId, fixtureRevision: row.fixtureRevision,
    observers: witnesses })
  const instance = cases.get(key)
  assert.equal(instance.team, row.teamId)
  assert.equal(instance.fixtureRevision, row.fixtureRevision)
  assert.equal(instance[arm], undefined)
  instance[arm] = planned

  const result = allow ? [marker] : []
  const normalize = (role, side, facts, rawRef) => {
    const attempt = planned.attempts[side]
    // REST's thread comes from the frozen comparison arm. The GET authorizes team and page.
    const requestId = side === 'api' ? observed.requestId : db.authorization_origin.actionContext.requestId
    captures[role].records.push({ receiptId: attempt + '-' + role, attempt, requestId, team: row.teamId,
      fixtureRevision: row.fixtureRevision, grantRevision: row.grantRevision, target: row.target, operation,
      taskScope: row.taskScope, principal: row.owner, raw: rawRef, ...facts })
  }
  normalize('apiDecision', 'api', { decision: arm, signal: planned.signals.api }, { ...apiRef, actorSha256 })
  normalize('apiEffect', 'api', { results: result, forbidden: [] }, apiRef)
  normalize('agentDecision', 'agent', { decision: arm, signal: planned.signals.agent, toolCallId: tool.id }, decisionRef)
  normalize('agentEffect', 'agent', { results: result, forbidden: [] }, effectRef)
  normalize('start', 'agent', { ...dimensions, executionIds: starts.starts.map(start => start.executionId) }, startsRef)
  if (lineage) {
    const effectiveUser = db.authorization_origin.actionContext.effectiveUserId
    normalize('admission', 'agent', { executions: [{ responsible: effectiveUser, configuredBy: db.trigger_author,
      invokedBy: null, source: db.source, principal: effectiveUser, parentTriggerId: null,
      triggerId: db.trigger_id, rootTriggerId: db.trigger_id, occurrenceId: db.trigger_delivery_id,
      executionId: db.run_id }] }, { ...admissionRef, snapshotSha256 })
  }
}

assert.equal(cases.size, 3)
mkdirSync(output)
const save = (file, data) => {
  const bytes = JSON.stringify(data, null, 2) + '\n'
  writeFileSync(join(output, file), bytes, { flag: 'wx', mode: 0o600 })
  return { file, sha256: digest(bytes) }
}
const observers = Object.fromEntries(roles.map(role => [witnesses[role],
  { role, calibrationDigest: digest(calibration[role]) }]))
const recordFiles = roles.map(role => save(role + '.json', { ...captures[role], calibration: calibration[role] }))
const captureIndex = save('index.json', { files: recordFiles })
const prepared = save('plan.json', { build, rawPlan: planRef, observers, cases: [...cases.values()] })
const crosswalk = save('crosswalk.json', { build, indexSha256, actorSha256, snapshotSha256, arms: report })
console.log(JSON.stringify({ prepared, captureIndex, crosswalk, matchedArms: report.length }))
