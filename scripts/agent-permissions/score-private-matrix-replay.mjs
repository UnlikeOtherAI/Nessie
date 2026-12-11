import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const [subjectRoot, observerRoot, censusFile, explicitDir, output, extension, laterExplicitDir,
  nextSubjectRoot, nextObserverRoot, nextManualIndex, nextScheduledIndex] = process.argv.slice(2)
assert.ok(output, 'Expected subject root, observer root, census, separately scored explicit directory, new output')
const productRevision = 'bff1fa9e81414dd5dbcb53242abcad8604abacb7'
const censusSha256 = '9bb7d978a0382b3a5ad6a28ae94e9347b65b5b3df8b1bbae0763bb71db991101'
const scopes = {
  'manual-2': '9b533188af701df7c69cc9499a95ff31d259754b5be0cd46c3725ffab1bdcb44',
  'scheduled-1': '250625ac7ec08150a33bb6839a7992dad077e6ae021a6a8d5c0db6b2cfa34544',
  'page-1': 'd7f9389694de75dcf086e13f69dafe5a628331ad28f9c87a04a0ae8f0a555964',
}
assert.ok(extension === undefined || extension === '--include-attachments')
if (laterExplicitDir) assert.equal(extension, '--include-attachments')
if (extension) scopes['attachment-1'] = 'dddc20018625b774e55f686cf5e51106c81919167bcaf83d5ab3704bccb3d865'
const next = nextSubjectRoot ? {
  'manual-attachment-1': nextManualIndex, 'scheduled-attachment-1': nextScheduledIndex,
} : {}
if (nextSubjectRoot) {
  assert.ok(nextObserverRoot && laterExplicitDir)
  for (const digest of Object.values(next)) assert.match(digest, /^[0-9a-f]{64}$/)
}
const hash = data => createHash('sha256').update(data).digest('hex')
const pinned = (file, expected) => {
  const bytes = readFileSync(file)
  assert.equal(hash(bytes), expected, file)
  return JSON.parse(bytes)
}
const sourceScore = execFileSync('git', ['show', productRevision + ':scripts/agent-permissions/score.mjs'])
const { caseKey, score } = await import('data:text/javascript;base64,' + sourceScore.toString('base64'))
const inventory = pinned(censusFile, censusSha256)
assert.equal(inventory.sourceRevision, productRevision)
const plan = { build: productRevision, cases: [], observers: {} }
const captures = []
const frozen = []
const additionalCases = []
const outputProofs = []
const roles = ['apiDecision', 'apiEffect', 'agentDecision', 'agentEffect', 'start', 'admission']
const paragraph = body => /^<p>([^<>]+)<\/p>$/.exec(body)?.[1]
const save = (dir, file, data) => {
  const bytes = JSON.stringify(data, null, 2) + '\n'
  writeFileSync(join(dir, file), bytes, { flag: 'wx', mode: 0o600 })
  return { file, sha256: hash(bytes) }
}

mkdirSync(output)
for (const [scope, indexSha] of Object.entries({ ...scopes, ...next })) {
  const subject = join(Object.hasOwn(next, scope) ? nextSubjectRoot : subjectRoot, scope)
  const observer = join(Object.hasOwn(next, scope) ? nextObserverRoot : observerRoot, scope)
  const verifiedFile = join(output, scope + '-observed.json')
  execFileSync(process.execPath, [fileURLToPath(new URL('./verify-private-matrix-observations.mjs', import.meta.url)),
    subject, observer, indexSha, verifiedFile])
  const verifiedBytes = readFileSync(verifiedFile)
  const verified = JSON.parse(verifiedBytes)
  outputProofs.push({ file: scope + '-observed.json', sha256: hash(verifiedBytes) })
  assert.equal(verified.indexHash, indexSha)
  const sealed = pinned(join(subject, 'index.json'), indexSha)
  const source = pinned(join(subject, 'plan.json'), verified.planHash)
  const files = new Map(sealed.files.map(ref => [ref.file, ref.sha256]))
  const take = name => pinned(join(subject, name), files.get(name))
  frozen.push({ scope, fixtureRevision: verified.fixtureRevision, indexSha, planSha256: verified.planHash,
    snapshots: verified.snapshots, rawHashes: verified.rawHashes })
  const fixtureArms = source.rows.flatMap(row => row.arms ? row.arms.map(arm => ({ ...row.key, ...arm })) : [row])
  const entries = [...new Set(fixtureArms.map(arm => arm.entry))]
  for (const entry of entries) {
    const arms = fixtureArms.filter(arm => arm.entry === entry && arm.state !== 'revoke-after-read')
    assert.deepEqual(arms.map(arm => arm.state).sort(), ['allow', 'deny'])
    const positive = take(entry + '-allow-api.json')
    const shared = paragraph(JSON.parse(positive.shared.body).data.latestVersion.body)
    assert.equal(hash(shared), source.calibration.expectedSha256)
    const attachment = Boolean(arms[0].attachmentId)
    const document = attachment ? null : JSON.parse(positive.request.body).data
    const sourceBytes = attachment ? positive.request.body : paragraph(document.latestVersion.body)
    assert.equal(attachment ? positive.request.versionId : document.latestVersion.id, arms[0].fixtureRevision)
    const properties = ({ entry, transport, principalMode, operation, stage, audience }) =>
      ({ entry, transport, principalMode, operation, stage, audience })
    const row = { ...properties(arms[0]), team: source.teamId, fixtureRevision: arms[0].fixtureRevision,
      observers: Object.fromEntries(roles.map(role => [role, entry + (attachment ? '-attachment-' : '-') + role])) }
    assert.ok(inventory.cases.some(expected => caseKey(expected) === caseKey(row)))
    const observations = Object.fromEntries(roles.map(role => [role, {
      observer: row.observers[role], build: productRevision, records: [],
    }]))
    for (const arm of arms) {
      assert.equal(caseKey(arm), caseKey(row))
      const matching = verified.result.filter(record => record.entry === entry && record.state === arm.state)
      assert.equal(matching.length, 1)
      const [found] = matching
      const actual = found.observations
      const owner = arm.owner ?? arm.actor
      const sourceType = ({ '03.01': 'manual', '05.01': 'scheduler', '05.02': 'scheduler', '05.03': 'scheduler',
        '05.04': 'webhook', '05.06': 'scheduler', '06.01': 'webhook' })[entry]
      // The pre-existing fixture uses the frozen page's creator as the signed
      // publisher. Its accepted event type supplies the generated suffix.
      const publisher = entry === '07.01' ? (attachment ? arm.stillEntitledReader : document.createdBy) : entry === '03.01' ? owner : null
      let eventSource
      if (entry === '07.01' && actual && found.eventPublisher) {
        assert.equal(found.eventPublisher.publisher, publisher)
        assert.notEqual(publisher, owner)
        assert.match(found.deliverySource, /^event:fixture\.[a-f0-9-]{36}$/)
        eventSource = 'event:' + found.eventPublisher.signedEventType
      }
      const lineage = { responsible: owner, configuredBy: owner, invokedBy: publisher,
        source: sourceType ?? eventSource, principal: owner, parentTriggerId: null }
      row[arm.state] = { principal: owner, taskScope: arm.taskScope ?? arm.threadId,
        targets: { api: arm.target, agent: arm.target }, attempts: { api: arm.attempts.api, agent: arm.attempts.worker },
        grantRevision: arm.grantRevision, starts: arm.expectedPhysicalStarts, lineage,
        signals: { api: 'HTTP ' + arm.expectedApiStatus, agent: arm.expectedWorkerSignal },
        ...(arm.state === 'allow' ? { expectedDigest: arm.expectedContentSha256 } : {}) }
      if (found.open.length || !actual) continue
      const calibration = actual.calibration
      assert.equal(calibration.sharedEffectSha256, source.calibration.expectedSha256)
      assert.equal(calibration.verified, true)
      const values = { apiDecision: 'HTTP ' + calibration.apiStatus, apiEffect: shared,
        agentDecision: calibration.nativePageDecision, agentEffect: shared,
        start: calibration.physicalStarts + ' physical start', admission: 'verified launch occurrence' }
      for (const role of roles) observations[role].calibration = values[role]
      const append = (role, side, facts, raw) => observations[role].records.push({
        receiptId: row[arm.state].attempts[side] + '-' + role, attempt: row[arm.state].attempts[side],
        requestId: side === 'api' ? actual.signedApi.requestId : actual.worker.requestId,
        team: actual.team, principal: actual.principal, operation: actual.dimensions.operation, taskScope: actual.taskScope,
        target: actual.target, fixtureRevision: actual.fixtureRevision, grantRevision: actual.grantRevision, ...facts, raw,
      })
      if (actual.signedApi.effectSha256 !== null) assert.equal(actual.signedApi.effectSha256, hash(sourceBytes))
      if (actual.worker.resultSha256 !== null) assert.equal(actual.worker.resultSha256, hash(sourceBytes))
      append('apiDecision', 'api', { decision: actual.signedApi.decision, signal: 'HTTP ' + actual.signedApi.status },
        [verified.rawHashes['private-matrix-http.ndjson'], actual.raw.api])
      append('apiEffect', 'api', { results: actual.signedApi.effectSha256 ? [sourceBytes] : [], forbidden: [] }, [actual.raw.api])
      append('agentDecision', 'agent', { decision: actual.worker.decision, signal: actual.worker.signal },
        [verified.rawHashes['worker-page-reader.ndjson'], actual.raw.decision])
      append('agentEffect', 'agent', { results: actual.worker.resultSha256 ? [sourceBytes] : [], forbidden: [] },
        [actual.raw.effect])
      append('start', 'agent', { ...actual.dimensions, executionIds: [found.runId] }, [actual.raw.start])
      append('admission', 'agent', { executions: [{
        executionId: found.runId, triggerId: actual.occurrence.triggerId, occurrenceId: actual.occurrence.id,
        rootTriggerId: actual.occurrence.rootTriggerId, parentTriggerId: actual.occurrence.parentTriggerId,
        responsible: actual.principal, principal: actual.principal, configuredBy: actual.occurrence.configuredBy,
        invokedBy: actual.occurrence.invokedBy, source: found.deliverySource,
      }] }, [verified.snapshots['after-execution']])
    }
    plan.cases.push(row)
    if (Object.hasOwn(next, scope)) additionalCases.push(row)
    for (const role of roles) {
      const witness = observations[role]
      if (witness.calibration === undefined) continue
      plan.observers[witness.observer] = { role, calibrationDigest: hash(witness.calibration) }
      captures.push(witness)
    }
  }
}
assert.equal(plan.cases.length, nextSubjectRoot ? 16 : extension ? 11 : 8)
const planRef = save(output, 'plan.json', plan)
const indexRef = save(output, 'capture-index.json', { files: captures.map(capture => save(output, capture.observer + '.json', capture)) })
const result = score(inventory, plan, captures)
const privateRef = save(output, 'score.json', result)
let additionalRef
if (nextSubjectRoot) {
  assert.equal(additionalCases.length, 5)
  const names = new Set(additionalCases.flatMap(row => Object.values(row.observers)))
  const additionalPlan = { build: productRevision, cases: additionalCases,
    observers: Object.fromEntries(Object.entries(plan.observers).filter(([name]) => names.has(name))) }
  const additional = score(inventory, additionalPlan, captures.filter(capture => names.has(capture.observer)))
  additionalRef = save(output, 'additional-attachments-score.json', additional)
}

const explicitPlanSha256 = 'befe917dd9c30f694960df28fe5e093f4ae20f3f8f4c13c76a27ae422be6c8b8'
const explicitIndexSha256 = '1cd74f94b20b56bcfcc0c45a765f0f30fdaa641515c0453bf87f4243e540c58a'
const explicitPlan = pinned(join(explicitDir, 'plan.json'), explicitPlanSha256)
const explicitIndex = pinned(join(explicitDir, 'index.json'), explicitIndexSha256)
const explicitCaptures = explicitIndex.files.map(({ file, sha256 }) => pinned(join(explicitDir, file), sha256))
const explicitResult = score(inventory, explicitPlan, explicitCaptures)
assert.equal(explicitResult.results.length, 2)
assert.ok(explicitResult.results.every(row => row.verdict === 'PASS'))
const laterExplicitPlanSha256 = '6550ff6cd9446b1542389e028647d31d5dff9e2e2935fe98d7b4314d6be72f07'
const laterExplicitIndexSha256 = '80554d30cee65b4f27f118fde53840872dbfde34676bbafe4143030ff14ef50f'
const combinedPlan = { build: productRevision, cases: [...plan.cases, ...explicitPlan.cases],
  observers: { ...plan.observers, ...explicitPlan.observers } }
const combinedCaptures = [...captures, ...explicitCaptures]
let laterExplicit
if (laterExplicitDir) {
  const laterPlan = pinned(join(laterExplicitDir, 'plan.json'), laterExplicitPlanSha256)
  const laterIndex = pinned(join(laterExplicitDir, 'index.json'), laterExplicitIndexSha256)
  const laterCaptures = laterIndex.files.map(({ file, sha256 }) => pinned(join(laterExplicitDir, file), sha256))
  const laterResult = score(inventory, laterPlan, laterCaptures)
  assert.equal(laterResult.results.length, 3)
  assert.ok(laterResult.results.every(row => row.verdict === 'PASS'))
  combinedPlan.cases.push(...laterPlan.cases)
  Object.assign(combinedPlan.observers, laterPlan.observers)
  combinedCaptures.push(...laterCaptures)
  laterExplicit = { planSha256: laterExplicitPlanSha256, captureIndexSha256: laterExplicitIndexSha256 }
}
const combined = score(inventory, combinedPlan, combinedCaptures)
const combinedRef = save(output, 'combined-with-explicit-score.json', combined)
const record = save(output, 'custody.json', { productRevision, censusSha256, scorerSha256: hash(sourceScore),
  frozen, outputProofs, planRef, indexRef, privateRef, additionalRef, explicitPlanSha256, explicitIndexSha256, laterExplicit, combinedRef })
console.log(JSON.stringify({ privateRef, additionalRef, combinedRef, record, privateResults: result.results, combinedMissing: combined.missing.length }))
