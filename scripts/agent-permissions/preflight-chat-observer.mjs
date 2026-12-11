import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const [frozenFile, strictFile, censusFile, output, baselineFile, selectors] = process.argv.slice(2)
assert.ok(output)
const sha = value => createHash('sha256').update(value).digest('hex')
const frozenBytes = readFileSync(frozenFile)
const strictBytes = readFileSync(strictFile)
const census = readFileSync(censusFile)
const frozen = JSON.parse(frozenBytes)
const strict = JSON.parse(strictBytes)
const inventory = JSON.parse(census)
const integratedProduct = '306835dc1b3dde6e9c6f98a96f9c1f415e5934d4'
const originalProduct = '705bf74b50026fce35a165dc81502da845190906'
const product = frozen.provenance.executedProductRevision
const integrated = product === integratedProduct
assert.ok(integrated || product === originalProduct)
assert.equal(sha(strictBytes), frozen.strict.sha256)
assert.equal(frozen.strict.file, 'strict-plan.json')
assert.deepEqual([frozen.provenance.executedProductRevision, strict.build, inventory.sourceRevision],
  [product, product, product])
assert.deepEqual([sha(census), strict.inventorySha256, frozen.provenance.inventorySha256],
  Array(3).fill(integrated ? 'b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1'
    : '7e8deb24056c72c9505611c9bd442233d262ce058749952a53c914c8d6b01e1c'))
assert.equal(strict.fixtureRevision, frozen.provenance.fixtureRevision)
assert.deepEqual(strict.calibration, frozen.calibration)
const scorer = execFileSync('git', ['show', product + ':scripts/agent-permissions/score.mjs'])
const { caseKey, score } = await import('data:text/javascript;base64,' + scorer.toString('base64'))
const picked = frozen.cases.map(row => JSON.stringify(row.key)).sort()
const eligible = new Set(inventory.cases.map(caseKey))
if (integrated) {
  assert.equal(selectors, 'integrated-chat-pages')
  const bytes = readFileSync(baselineFile)
  const hash = 'd9cd738773a8636fcdf73ab4a18b6dfca9c33bb8bde4a8555d37148198baaa12'
  assert.deepEqual([sha(bytes), frozen.provenance.selectionSha256], [hash, hash])
  const baseline = JSON.parse(bytes)
  assert.deepEqual([baseline.sourceRevision, baseline.inventorySha256, baseline.cases.length], [product, sha(census), 51])
  const selected = baseline.cases.filter(row => ['01.02', '01.07'].includes(row.key[0]) && row.key[3] === 'read-source-page')
  assert.equal(selected.length, 3)
  assert.deepEqual(picked, selected.map(row => JSON.stringify(row.key)).sort())
  const responses = readFileSync(join(dirname(output), 'chat-initialize.ndjson'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  const pairedTargets = [frozen.calibration.target, ...frozen.arms.map(arm => arm.target)].filter(target => target.paired)
  assert.equal(responses.length, pairedTargets.length)
  for (const { paired } of pairedTargets) {
    const matching = responses.filter(response => response.attempt === paired.initializeAttempt)
    assert.equal(matching.length, 1)
    const [rc] = matching
    assert.deepEqual([rc.status, rc.rpcId, rc.responseId, rc.userId, rc.teamId, rc.credentialId, rc.protocolVersion],
      [200, paired.rpcId, paired.rpcId, paired.userId, paired.teamId, paired.credentialId, paired.protocolVersion])
  }
} else if (baselineFile) {
  assert.ok(['16.01@http', '01.03@mcp,01.07@mcp'].includes(selectors))
  const bytes = readFileSync(baselineFile)
  assert.equal(sha(bytes), '998dec6d1e51c22a9c3e9652ba53fd7550d8355792ea58e41defbef70ecb9e9f')
  const baseline = JSON.parse(bytes)
  const wanted = new Set(selectors.split(','))
  const expected = baseline.cases.filter(({ key }) => wanted.has(key[0] + '@' + key[1])).map(row =>
    JSON.stringify(row.key)).sort()
  assert.equal(expected.length, selectors === '16.01@http' ? 6 : 7)
  assert.deepEqual(picked, expected)
} else assert.equal(picked.length, 53)
assert.equal(new Set(picked).size, picked.length)
assert.ok(picked.every(key => eligible.has(key)))
assert.deepEqual([...strict.cases.map(caseKey), ...strict.open.map(row => JSON.stringify(row.key))].sort(), picked)
assert.ok(strict.open.every(row => typeof row.reason === 'string' && row.reason.length))
const roles = ['apiDecision', 'apiEffect', 'agentDecision', 'agentEffect', 'start', 'admission']
const attempts = new Set()
for (const test of strict.cases) {
  const key = caseKey(test)
  const operation = test.operation
  const calibration = frozen.calibration.operations.find(row => row.operation === operation)
  assert.ok(calibration)
  for (const role of roles) {
    const witness = strict.observers[test.observers[role]]
    assert.deepEqual([witness.role, witness.operation, witness.calibrationAttempt],
      [role, operation, role.startsWith('api') ? calibration.apiAttempt : calibration.workerAttempt])
    assert.equal(witness.calibrationDigest, sha(witness.calibration))
  }
  for (const label of ['allow', 'deny']) {
    const recipe = test[label]
    const arm = frozen.arms.find(arm => arm.expected === label && arm.attempts.some(attempt => JSON.stringify(attempt.key) === key))
    const planned = arm?.attempts.find(attempt => JSON.stringify(attempt.key) === key)
    assert.ok(planned)
    assert.deepEqual([recipe.attempts.api, recipe.attempts.agent, recipe.principal, test.team],
      [planned.apiAttempt, planned.workerAttempt, arm.expectedEffectiveHumanId, frozen.scope.teamId])
    for (const attempt of [recipe.attempts.api, recipe.attempts.agent]) {
      assert.ok(!attempts.has(attempt))
      attempts.add(attempt)
    }
    assert.deepEqual(recipe.targets, { api: planned.expected.resourceId, agent: planned.expected.resourceId })
    assert.deepEqual(recipe.operationTarget, planned.target)
    assert.equal(recipe.resourceVersionId, planned.expected.versionId ?? null)
    assert.equal(recipe.executionScope.channelId, arm.target.channelId)
    if (recipe.executionScope.bindIssuedThreadBeforeRead) {
      assert.equal(test.entry, '01.04')
      assert.ok(arm.target.openerId && arm.target.openerId === recipe.executionScope.openerId)
      assert.equal(recipe.taskScope, arm.target.channelId)
    } else {
      assert.equal(recipe.executionScope.threadId, arm.target.threadId)
      assert.equal(recipe.taskScope, arm.target.threadId)
    }
    assert.deepEqual(recipe.grantState, { ...arm.grant,
      before: { exactSpaceMember: true, historyChannelMember: true },
      atEffect: { exactSpaceMember: label === 'allow', historyChannelMember: label === 'allow' } })
    assert.equal(recipe.grantRevision, sha(JSON.stringify(recipe.grantState)))
    assert.equal(recipe.starts, arm.expectedStarts)
    if ((integrated && test.transport === 'mcp') || selectors === '01.03@mcp,01.07@mcp') {
      assert.ok(recipe.credentialBinding?.activeAtIngress && frozen.calibration.transport === 'mcp')
      const { mechanism, activeAtIngress, ...paired } = recipe.credentialBinding
      assert.equal(mechanism, 'human-paired agent access credential')
      assert.deepEqual(paired, arm.target.paired)
      assert.deepEqual([paired.userId, paired.organizationId, paired.teamId, paired.scopes],
        [recipe.principal, frozen.scope.organizationId, test.team, ['channels_write']])
    }
    const auto = false
    assert.equal(recipe.lineage.configuredBy, auto ? recipe.principal : null)
    assert.deepEqual([recipe.lineage.source, recipe.lineage.invokedBy, recipe.lineage.responsible, recipe.lineage.principal],
      [auto ? 'manual' : 'explicit_human_start', recipe.principal, recipe.principal, recipe.principal])
    if (auto) {
      assert.equal(recipe.occurrenceKind, 'manual_trigger_fire')
      assert.deepEqual(recipe.automatic, arm.automatic)
      assert.deepEqual([recipe.rootOccurrenceBinding.armId, recipe.rootOccurrenceBinding.stage], [arm.id, 'automatic-predecessor'])
      assert.ok(!Object.hasOwn(recipe.lineage, 'parentTriggerId'))
    } else if (test.entry === '16.01') {
      assert.equal(recipe.occurrenceKind, 'run_restart')
      assert.deepEqual([recipe.parentTriggerBinding?.armId, recipe.parentTriggerBinding?.stage], [arm.id, 'initialized-restart'])
      assert.ok(!Object.hasOwn(recipe.lineage, 'parentTriggerId'), 'do not prefill a runtime-allocated Trigger ID')
    } else {
      assert.equal(recipe.occurrenceKind, 'conversation_message')
      assert.equal(recipe.lineage.parentTriggerId, null)
    }
  }
}
const unmeasured = score(inventory, strict, [])
assert.deepEqual(unmeasured.extra, [])
assert.ok(unmeasured.results.every(row => row.verdict === 'OPEN' && row.failures.length === 0 &&
  row.gaps.filter(gap => gap.includes('Need exactly one ')).length === 12 &&
  row.gaps.every(gap => gap.includes('Need exactly one ') || gap.endsWith('Unmatched or surplus observation for this attempt'))))
const packet = JSON.stringify({ product, fixture: strict.fixtureRevision, planSha256: sha(frozenBytes),
  strictSha256: sha(strictBytes), inventorySha256: sha(census), scorerSha256: sha(scorer),
  ...(selectors ? { prospectiveSubset: selectors } : {}),
  plannedKeys: strict.cases.map(caseKey), openKeys: strict.open }, null, 2) + '\n'
writeFileSync(output, packet, { flag: 'wx', mode: 0o600 })
console.log(JSON.stringify({ preflightSha256: sha(packet), planned: strict.cases.length, open: strict.open.length }))
