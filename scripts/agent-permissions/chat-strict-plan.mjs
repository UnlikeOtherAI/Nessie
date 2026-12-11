import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { caseKey, score } from './score.mjs'

export const chatAxes = ['entry', 'transport', 'principalMode', 'operation', 'stage', 'audience']
const roles = ['apiDecision', 'apiEffect', 'agentDecision', 'agentEffect', 'start', 'admission']
const hash = value => createHash('sha256').update(value).digest('hex')
const project = expected => expected.contentSha256 ?? hash(expected.sentinel ?? expected.resourceId)
const positive = operation => 'native ' + operation + ' allowed'
const open = {
  '02.02': 'Separate saved policy authorizer fixture and observer',
  '15.01': 'Separate task-set journal recovery fixture and observer',
  '16.02': 'No calibrated normal token-limit predecessor',
  '16.03': 'Missing qualifying successor resource observation after approval',
  '17.01': 'Missing eligible inherited Goal predecessor and model receipt',
}

function witness(operation, calibration, role) {
  const value = ({ apiDecision: 'HTTP 200', apiEffect: project(calibration.expected), agentDecision: positive(operation),
    agentEffect: project(calibration.expected), start: 'one committed stream.start',
    admission: 'verified explicit_human_start conversation_message' })[role]
  return { role, operation, calibration: value, calibrationDigest: hash(value),
    calibrationAttempt: role.startsWith('api') ? calibration.apiAttempt : calibration.workerAttempt }
}

function resourceArm(row, arm) {
  const { entry, operation, transport } = row
  const { expected, apiAttempt, workerAttempt, target } = arm.attempts.find(item =>
    JSON.stringify(item.key) === caseKey(row))
  const allowed = arm.expected === 'allow'
  const directRead = operation === 'read-source-page' || operation === 'read-source-attachment'
  const signals = { api: 'HTTP ' + (allowed ? 200 : directRead ? 403 : expected.deniedHttpStatus),
    agent: allowed ? positive(operation) : directRead ? 'You do not have access to this knowledge page.'
      : expected.workerRefusal ?? expected.workerAbsence }
  assert.ok(!signals.api.includes('undefined') && signals.agent)
  const { channelId, threadId, openerId } = arm.target
  const taskScope = entry === '01.04' ? channelId : threadId
  const executionScope = { channelId, ...(entry === '01.04' ? { openerId, bindIssuedThreadBeforeRead: true } : { threadId }) }
  const grantState = { ...arm.grant, before: { exactSpaceMember: true, historyChannelMember: true },
    atEffect: { exactSpaceMember: allowed, historyChannelMember: allowed } }
  const principal = arm.expectedEffectiveHumanId
  const isRestart = entry === '16.01'
  const credentialBinding = transport === 'mcp' ? arm.target.paired : null
  if (transport === 'mcp') {
    assert.ok(credentialBinding?.credentialId && credentialBinding.ingressAttempt)
    assert.equal(credentialBinding.userId, principal)
    assert.deepEqual(credentialBinding.scopes, ['channels_write'])
  }
  // A restart's parent Trigger ID is allocated by normal ingress. The observer
  // resolves this preregistered relation at the held boundary before reading.
  return { attempts: { api: apiAttempt, agent: workerAttempt }, targets: { api: expected.resourceId, agent: expected.resourceId },
    operationTarget: target, resourceVersionId: expected.versionId ?? null, taskScope, executionScope,
    grantState, grantRevision: hash(JSON.stringify(grantState)), signals, principal, starts: 1,
    ...(allowed ? { expectedDigest: project(expected) } : {}),
    lineage: { configuredBy: null, invokedBy: principal, responsible: principal, principal,
      source: 'explicit_human_start', ...(isRestart ? {} : { parentTriggerId: null }) },
    occurrenceKind: isRestart ? 'run_restart' : 'conversation_message',
    ...(credentialBinding ? { credentialBinding: { ...credentialBinding,
      mechanism: 'human-paired agent access credential', activeAtIngress: true } } : {}),
    ...(isRestart ? { parentTriggerBinding: { armId: arm.id, stage: 'initialized-restart',
      from: 'verified direct Trigger of assigned and signed-cancelled source Run' } } : {}),
    sourceRelation: isRestart ? 'signed restart of frozen arm predecessor after committed context assignment'
      : entry === '16.05' ? 'exact drained pending conversation source' : 'exact authenticated conversation_message' }
}

export function buildChatStrictPlan(frozen) {
  const { provenance, scope } = frozen
  const plan = { build: provenance.executedProductRevision, inventorySha256: provenance.inventorySha256,
    fixtureRevision: provenance.fixtureRevision, observers: {}, cases: [], open: [], calibration: frozen.calibration }
  for (const { key } of frozen.cases) {
    if (open[key[0]]) {
      plan.open.push({ key, reason: open[key[0]] })
      continue
    }
    const row = Object.fromEntries(chatAxes.map((axis, index) => [axis, key[index]]))
    const calibration = frozen.calibration.operations.find(item => item.operation === row.operation)
    assert.ok(calibration)
    const observers = Object.fromEntries(roles.map(role => [role, row.operation + '/' + role]))
    for (const role of roles) plan.observers[observers[role]] = witness(row.operation, calibration, role)
    const arms = frozen.arms.filter(arm => arm.attempts.some(attempt => JSON.stringify(attempt.key) === caseKey(row)))
    assert.equal(arms.length, 2)
    const planned = { ...row, team: scope.teamId, fixtureRevision: provenance.fixtureRevision, observers }
    for (const state of ['allow', 'deny']) planned[state] = resourceArm(row, arms.find(arm => arm.expected === state))
    plan.cases.push(planned)
  }
  return plan
}

export function validateChatStrictPlan(inventory, plan, cases) {
  assert.equal(plan.build, inventory.sourceRevision)
  assert.match(plan.inventorySha256, /^[a-f0-9]{64}$/)
  assert.match(plan.fixtureRevision, /^[a-f0-9]{40}$/)
  assert.ok(plan.cases.length)
  assert.equal(plan.cases.length + plan.open.length, cases.length)
  const selected = new Set(cases.map(row => JSON.stringify(row.key)))
  assert.deepEqual(new Set([...plan.cases.map(caseKey), ...plan.open.map(row => JSON.stringify(row.key))]), selected)
  for (const row of plan.cases) {
    assert.equal(row.fixtureRevision, plan.fixtureRevision)
    assert.equal(row.allow.principal, row.deny.principal)
    assert.equal(new Set(Object.values(row.observers)).size, roles.length)
    for (const role of roles) {
      const witness = plan.observers[row.observers[role]]
      assert.equal(witness.role, role)
      assert.equal(witness.operation, row.operation)
      assert.equal(witness.calibrationDigest, hash(witness.calibration))
      assert.ok(witness.calibrationAttempt)
    }
    for (const state of ['allow', 'deny']) {
      const arm = row[state]
      assert.equal(arm.lineage.configuredBy, null)
      for (const field of ['invokedBy', 'responsible', 'principal']) {
        assert.equal(arm.lineage[field], arm.principal)
      }
      assert.equal(arm.targets.api, arm.targets.agent)
      assert.equal(arm.starts, 1)
      if (row.transport === 'mcp') {
        const paired = arm.credentialBinding
        assert.ok(paired.activeAtIngress && paired.credentialId && paired.ingressAttempt)
        assert.equal(paired.userId, arm.principal)
        assert.equal(paired.teamId, row.team)
        assert.deepEqual(paired.scopes, ['channels_write'])
      }
      assert.deepEqual(arm.grantState.before, { exactSpaceMember: true, historyChannelMember: true })
      assert.deepEqual(arm.grantState.atEffect,
        { exactSpaceMember: state === 'allow', historyChannelMember: state === 'allow' })
      if (arm.executionScope.bindIssuedThreadBeforeRead) assert.ok(arm.executionScope.openerId)
      else assert.equal(arm.taskScope, arm.executionScope.threadId)
    }
  }
  const preflight = score(inventory, plan, [])
  assert.deepEqual(preflight.extra, [])
  for (const row of preflight.results) {
    assert.equal(row.verdict, 'OPEN')
    assert.deepEqual(row.failures, [])
    assert.equal(row.gaps.filter(gap => gap.includes('Need exactly one ')).length, 12)
    assert.equal(row.gaps.filter(gap => gap.includes('Unmatched or surplus observation')).length, 4)
    assert.equal(row.gaps.length, 16, 'Invalid scored plan contract')
  }
  return { planned: plan.cases.length, open: plan.open.length, unmeasured: preflight.results.length }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [inventoryPath, stagingPath, strictPath] = process.argv.slice(2)
  assert.ok(inventoryPath && stagingPath && strictPath, 'Expected frozen census, staging plan and strict plan files')
  const inventory = readFileSync(inventoryPath)
  const staging = JSON.parse(readFileSync(stagingPath))
  const strict = readFileSync(strictPath)
  assert.equal(hash(inventory), staging.provenance.inventorySha256)
  assert.equal(hash(strict), staging.strict.sha256)
  const plan = JSON.parse(strict)
  assert.deepEqual(plan, buildChatStrictPlan(staging), 'The strict packet must project only frozen pre-effect facts')
  console.log(JSON.stringify(validateChatStrictPlan(JSON.parse(inventory), plan, staging.cases)))
}
