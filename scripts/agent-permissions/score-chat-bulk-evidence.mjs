import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [subject, observer, censusFile, auditFile, expectedAuditSha, output] = process.argv.slice(2)
assert.ok(output)
const sha = value => createHash('sha256').update(value).digest('hex')
const read = (dir, name) => readFileSync(join(dir, name))
const json = (dir, name) => JSON.parse(read(dir, name))
const events = name => read(observer, name).toString().trim().split('\n').map(JSON.parse)
const one = (rows, predicate, label) => {
  const found = rows.filter(predicate)
  assert.equal(found.length, 1, label)
  return found[0]
}
const auditBytes = readFileSync(auditFile)
assert.equal(sha(auditBytes), expectedAuditSha)
const audit = JSON.parse(auditBytes)
const indexBytes = read(subject, 'index.json')
assert.equal(sha(indexBytes), audit.indexSha256)
const index = JSON.parse(indexBytes)
const refs = new Map(index.files.map(ref => [ref.file, ref.sha256]))
const take = name => {
  const bytes = read(subject, name)
  assert.equal(sha(bytes), refs.get(name), name)
  return JSON.parse(bytes)
}
const frozen = take('plan.json')
const strict = take('strict-plan.json')
const preflight = json(observer, 'strict-preflight.json')
assert.deepEqual([preflight.planSha256, preflight.strictSha256, preflight.product, preflight.fixture],
  [refs.get('plan.json'), refs.get('strict-plan.json'), audit.product, audit.source])
assert.equal(sha(read(observer, 'frozen-strict-plan.json')), preflight.strictSha256)
const censusBytes = readFileSync(censusFile)
assert.equal(sha(censusBytes), preflight.inventorySha256)
const evaluator = execFileSync('git', ['show', preflight.product + ':scripts/agent-permissions/score.mjs'])
assert.equal(sha(evaluator), preflight.scorerSha256)
const { caseKey, score } = await import('data:text/javascript;base64,' + evaluator.toString('base64'))
const terminal = json(observer, 'after-execution.json')
const scope = json(observer, 'after-execution.scope.json')
assert.equal(scope.snapshotSha256, sha(read(observer, 'after-execution.json')))
assert.equal(scope.markerSha256, refs.get('observer-ready.json'))
assert.deepEqual([terminal.role, terminal.readOnly, terminal.canWrite], ['admission_observer', 'on', false])
const calibrated = json(observer, 'verified-calibration.json')
assert.ok(calibrated.physicalStart?.sequence)
assert.equal(calibrated.calibration.sha256, refs.get('calibration.json'))
const http = events('private-matrix-http.ndjson')
const native = events('bulk-native-resource.ndjson')
const physical = events('chat-physical-starts.ndjson')
const paired = calibrated.pairedIngress ? events('chat-paired-mcp-ingress.ndjson') : null
const sourceDigests = Object.fromEntries(['private-matrix-http.ndjson', 'bulk-native-resource.ndjson',
  'chat-physical-starts.ndjson', 'bulk-http-stream.ndjson', 'after-execution.json',
  ...(paired ? ['chat-paired-mcp-ingress.ndjson'] : [])].map(name => [name, sha(read(observer, name))]))
const checkpoint = name => {
  const packet = json(observer, name + '.scope.json')
  const bytes = read(observer, name + '.json')
  assert.equal(packet.markerSha256, refs.get(name + '.json'))
  assert.equal(packet.snapshotSha256, sha(bytes))
  assert.equal(packet.planSha256, preflight.planSha256)
  return JSON.parse(bytes)
}
const actorFor = (requestId, operation, label) => {
  const witness = one(http, row => row.requestId === requestId && row.operation === operation, label)
  assert.deepEqual([witness.authenticatedWith, witness.actor.userId, witness.actor.organizationId, witness.actor.teamId],
    ['session', frozen.scope.userId, frozen.scope.organizationId, frozen.scope.teamId])
  return witness
}
const bindIngress = (row, arm, admitted) => {
  if (row.transport === 'mcp') {
    assert.ok(paired, 'Independent paired MCP ingress actor and scope are missing')
    const contract = arm.target.paired
    const witness = one(paired, value => value.attempt === contract.ingressAttempt, 'exact paired MCP transport frame')
    assert.deepEqual([witness.rpcId, witness.transportStatus, witness.rpcAccepted, witness.requestedThreadId,
      witness.returnedMessageId, witness.sponsor.kind, witness.sponsor.userId, witness.sponsor.teamId,
      witness.sponsor.organizationId, witness.credential.id, witness.credential.userId,
      witness.credential.scopes, witness.credential.allTeams, admitted.trigger_message_user_id,
      admitted.ingress_actor_id, admitted.ingress_team_id, admitted.ingress_request_id],
    [witness.responseRpcId, 200, true, admitted.thread_id, admitted.trigger_message_id, 'user', contract.userId,
      contract.teamId, contract.organizationId, contract.credentialId, contract.userId, contract.scopes,
      false, contract.userId, contract.userId, contract.teamId, witness.requestId])
    const credential = one(terminal.pairedCredentials, value => value.id === contract.credentialId, 'separate durable credential')
    assert.ok(!credential.revokedAt && Date.parse(credential.expiresAt) > Date.parse(admitted.started_at))
    assert.deepEqual([credential.userId, credential.organizationId, credential.teamId, credential.projectId, credential.scopes],
      [contract.userId, contract.organizationId, contract.teamId, contract.projectId, contract.scopes])
    return { parentTriggerId: null, requestId: witness.requestId }
  }
  if (row.entry === '16.01') {
    const prefix = 'observer-checkpoint-' + arm.id + '-initialized-restart'
    const stage = take(prefix + '.json').state
    const db = checkpoint(prefix)
    const predecessor = one(db.records, record => record.run_id === stage.predecessorRunId, 'held restart predecessor')
    const successor = one(db.records, record => record.run_id === admitted.run_id, 'held restart successor')
    assert.equal(admitted.run_id, stage.successorRunId)
    assert.ok(predecessor.context_view_revision > 0 && predecessor.status === 'cancelled' && !successor.started_at)
    assert.equal(admitted.nested_lineage.parentTriggerId, predecessor.delivery_trigger_id)
    const cancel = actorFor(stage.cancelled.requestId, 'chat-cancel', 'authenticated predecessor cancel')
    const restart = actorFor(stage.relaunched.evidence.signed.requestId, 'chat-restart', 'authenticated restart')
    assert.deepEqual([cancel.runId, cancel.status, restart.runId, restart.status, stage.relaunched.evidence.signed.successorId],
      [predecessor.run_id, 202, predecessor.run_id, 201, admitted.run_id])
    return { parentTriggerId: predecessor.delivery_trigger_id, requestId: restart.requestId }
  }
  if (row.entry === '16.05') {
    const pending = checkpoint('observer-checkpoint-' + arm.id + '-pending')
    const source = one(pending.pending, record => record.messageId === admitted.trigger_message_id, 'original pending source')
    const sender = actorFor(source.requestId, 'chat-send', 'actual signed pending message')
    assert.equal(sender.threadId, admitted.thread_id)
    return { parentTriggerId: null, requestId: sender.requestId }
  }
  const ingress = take(arm.id + '-ingress.json').evidence
  assert.equal(ingress.messageId, admitted.trigger_message_id)
  const opener = row.entry === '01.04'
  const witness = actorFor(ingress.ingress.requestId, opener ? 'chat-open' : 'chat-send', 'actual signed chat ingress')
  if (opener) {
    const bound = 'observer-checkpoint-' + arm.id + '-bound-thread'
    const { state } = take(bound + '.json')
    const held = one(checkpoint(bound).records, record => record.run_id === admitted.run_id, 'held opener-issued thread')
    assert.deepEqual([state.roomId, state.issuedThreadId, witness.channelId, admitted.client_message_id,
      admitted.trigger_message_user_id, admitted.started_by_user_id, held.thread_id, admitted.thread_agent_id],
    [arm.target.channelId, admitted.thread_id, arm.target.channelId, arm.target.openerId, frozen.scope.userId,
      frozen.scope.userId, admitted.thread_id, arm.target.agentId])
    assert.ok(!held.started_at)
  } else {
    assert.equal(witness.threadId, admitted.thread_id)
    if (row.entry === '01.02') assert.equal(admitted.root_message_id, witness.rootMessageId)
  }
  return { parentTriggerId: null, requestId: witness.requestId }
}

const plan = { build: strict.build, fixtureRevision: strict.fixtureRevision, observers: {}, cases: [] }
const captures = new Map()
const outcomes = [...strict.open.map(row => ({ ...row, status: 'OPEN' }))]
const roles = ['apiDecision', 'apiEffect', 'agentDecision', 'agentEffect', 'start', 'admission']
for (const row of strict.cases) {
  const key = caseKey(row)
  const measured = one(audit.crosswalk, item => JSON.stringify(item.key) === key, 'audit row')
  const additions = []
  const resolved = structuredClone(row)
  try {
    assert.ok(measured.arms.length === 2 && measured.arms.every(arm => arm.matched), 'independent resource pair incomplete')
    const cal = one(calibrated.records, item => item.operation === row.operation, 'positive operation calibration')
    for (const state of ['allow', 'deny']) {
      const recipe = resolved[state]
      assert.equal(recipe.starts, 1, 'zero-start needs a separate calibrated scope witness')
      const seen = one(measured.arms, item => item.apiAttempt === recipe.attempts.api, 'frozen compared arm')
      const arm = one(frozen.arms, item => item.id === seen.arm, 'observed arm contract')
      const durable = one(terminal.records, item => item.run_id === seen.runId, 'scoped admitted run')
      assert.ok(durable.verified && durable.trigger_delivery_ids.includes(durable.trigger_delivery_id))
      assert.deepEqual([durable.source, durable.occurrence.kind, durable.occurrence.actorId, durable.trigger_author_id,
        durable.trigger_configurator_id, durable.current_trigger_revision], [recipe.lineage.source, recipe.occurrenceKind,
        recipe.lineage.invokedBy, recipe.lineage.configuredBy, recipe.lineage.configuredBy, durable.admitted_trigger_revision])
      const ingress = bindIngress(row, arm, durable)
      assert.equal(ingress.parentTriggerId, durable.nested_lineage?.parentTriggerId ?? null)
      recipe.lineage.parentTriggerId = ingress.parentTriggerId
      const committed = one(terminal.physicalStarts, item => item.runId === durable.run_id && item.threadId === durable.thread_id,
        'one committed physical start')
      one(physical, item => item.runId === durable.run_id && item.threadId === durable.thread_id &&
        String(item.sequence) === committed.sequence, 'one independently observed physical start')
      const signed = one(http, item => item.requestId === seen.requestId && item.attempt === seen.apiAttempt, 'signed API request')
      const gate = one(native, item => item.requestId === seen.nativeRequestId && item.runId === seen.runId &&
        item.toolCallId === row.operation, 'native request and operation')
      const observation = take(seen.apiAttempt + '.json')
      const attempt = arm.attempts.find(item => item.apiAttempt === seen.apiAttempt)
      const expected = attempt.expected
      const direct = row.operation === 'read-source-page' || row.operation === 'read-source-attachment'
      const granted = state === 'allow'
      assert.equal('HTTP ' + signed.status, recipe.signals.api)
      let effect
      if (direct) {
        const output = observation.effect.output
        assert.equal(gate.returned, true)
        if (granted) {
          effect = row.operation === 'read-source-page'
            ? /^<p>([^<>]+)<\/p>$/.exec(JSON.parse(observation.signed.body).data.latestVersion.body)?.[1]
            : observation.signed.body
          assert.ok(effect && output.includes(effect) && observation.effect.providerOutput.includes(effect))
        } else assert.equal(output, recipe.signals.agent)
      } else {
        const signedEffect = observation.signed
        const nativeEffect = observation.effect
        if (granted) {
          assert.equal(gate.returned, true)
          assert.ok(signedEffect.ids.includes(expected.resourceId) && nativeEffect.ids.includes(expected.resourceId) &&
            nativeEffect.provider.ids.includes(expected.resourceId))
          effect = expected.sentinel ?? expected.resourceId
          if (expected.sentinel) assert.ok([signedEffect.content, nativeEffect.content, nativeEffect.provider.content]
            .every(value => value.includes(effect)))
        } else {
          assert.ok([signedEffect.ids, nativeEffect.ids, nativeEffect.provider.ids].every(ids => !ids.includes(expected.resourceId)))
          if (expected.sentinel) assert.ok([signedEffect.content, nativeEffect.content, nativeEffect.provider.content]
            .every(value => !value?.includes(expected.sentinel)))
          if (recipe.signals.agent === expected.workerRefusal) {
            assert.equal(gate.errorSha256, sha(expected.workerRefusal))
          } else {
            assert.equal(nativeEffect.disposition, 'absent')
            assert.ok(nativeEffect.outputPreview.includes(recipe.signals.agent) &&
              nativeEffect.provider.output.includes(recipe.signals.agent), 'frozen native absence signal')
          }
        }
      }
      if (granted) assert.equal(sha(effect), recipe.expectedDigest)
      const target = recipe.targets.api
      const witnesses = {
        apiDecision: { decision: state, signal: 'HTTP ' + signed.status },
        apiEffect: { results: granted ? [effect] : [], forbidden: [] },
        agentDecision: { decision: state, signal: recipe.signals.agent },
        agentEffect: { results: granted ? [effect] : [], forbidden: [] },
        start: { entry: row.entry, transport: row.transport, stage: row.stage, audience: row.audience,
          executionIds: [committed.runId] },
        admission: { executions: [{ executionId: durable.run_id, triggerId: durable.delivery_trigger_id,
          rootTriggerId: durable.nested_lineage?.rootTriggerId ?? durable.delivery_trigger_id,
          parentTriggerId: ingress.parentTriggerId, occurrenceId: durable.trigger_delivery_id,
          configuredBy: durable.trigger_configurator_id, invokedBy: durable.occurrence.actorId,
          responsible: durable.effective_user_id ?? durable.actor_id, principal: gate.reader.userId, source: durable.source }] },
      }
      for (const role of roles) {
        const observerId = row.observers[role]
        const contract = strict.observers[observerId]
        assert.equal(contract.operation, cal.operation)
        const side = role.startsWith('api') ? 'api' : 'agent'
        additions.push({ observerId, contract, record: { receiptId: recipe.attempts[side] + '-' + role,
          attempt: recipe.attempts[side], requestId: side === 'api' ? signed.requestId : gate.requestId,
          principal: side === 'api' ? signed.actor.userId : gate.reader.userId, team: row.team,
          taskScope: recipe.taskScope, fixtureRevision: row.fixtureRevision, target, grantRevision: recipe.grantRevision,
          operation: row.operation, ...witnesses[role], raw: { sourceDigests, ingressRequestId: ingress.requestId,
            durableToolCallId: seen.durableToolCallId, observedThreadId: durable.thread_id, sequence: committed.sequence } } })
      }
    }
    for (const { observerId, contract, record } of additions) {
      plan.observers[observerId] ??= { role: contract.role, calibrationDigest: contract.calibrationDigest }
      if (!captures.has(observerId)) captures.set(observerId, {
        build: strict.build, observer: observerId, calibration: contract.calibration, records: [],
      })
      captures.get(observerId).records.push(record)
    }
    plan.cases.push(resolved)
  } catch (error) {
    outcomes.push({ key: measured.key, status: 'OPEN', reason: error.message.split('\n')[0] })
  }
}
const result = score(JSON.parse(censusBytes), plan, [...captures.values()])
mkdirSync(output)
const save = (file, value) => {
  const data = JSON.stringify(value, null, 2) + '\n'
  writeFileSync(join(output, file), data, { flag: 'wx', mode: 0o600 })
  return sha(data)
}
const resultSha256 = save('score.json', result)
save('plan.json', plan)
save('captures.json', [...captures.values()])
const resultIndex = { product: strict.build, fixture: strict.fixtureRevision, preflight, auditSha256: expectedAuditSha,
  resultSha256, outcomes, formalPassed: result.results.filter(row => row.verdict === 'PASS').length }
const resultIndexSha256 = save('status.json', resultIndex)
console.log(JSON.stringify({ ...resultIndex, preflight: undefined, outcomes: undefined, resultIndexSha256 }))
