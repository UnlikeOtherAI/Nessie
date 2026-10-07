import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { temporaryWorkerFixture } from './temporary-worker.test-support.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import { runSpawnSubtaskTool } from './subtask-tools.js'

test('temporary workers preserve private assignment provenance, provider lane and stricter limits', async () => {
  const fixture = temporaryWorkerFixture()
  const author = randomUUID()
  const channel = randomUUID()
  fixture.parent.toolPolicy = { web_search: true, agent_create: true }
  fixture.consumedSources.add({ scopeType: 'channel', scopeId: channel })
  fixture.consumedSources.addPrivateConversationSource({ sourceAuthorUserId: author, sourceChannelId: channel })
  const result = await runSpawnSubtaskTool(fixture.context, { role: 'researcher', task: 'Soukromé důkazy: ověř dokumentaci.' })
  assert.match(result.outputPreview, /Temporary worker queued/)
  assert.equal(fixture.children.length, 1)
  const child = fixture.children[0]!
  assert.equal(child['visibility'], 'private')
  assert.equal(child['modelSubscriptionId'], null)
  assert.equal(child['provider'], fixture.parent.provider)
  assert.deepEqual(child['runLimits'], { maxTokens: 80_000 })
  assert.equal(child['localInferenceBindingId'], undefined)
  assert.equal(child['parentAgentId'], fixture.parent.id)
  assert.deepEqual(fixture.assignments[0]!['briefDisclosureBasis'], [{ scopeType: 'channel', scopeId: channel }])
  assert.deepEqual(fixture.assignments[0]!['briefPrivateSources'], [{ sourceAuthorUserId: author, sourceChannelId: channel }])
  assert.equal(fixture.assignments[0]!['kind'], 'temporary')
  assert.equal(fixture.assignments[0]!['relationshipId'], null)
  assert.equal(fixture.parentRun.delegationRootRunId, fixture.parentRun.id)
})

test('replaying the same worker tool call cannot mint a second identity or assignment', async () => {
  const fixture = temporaryWorkerFixture()
  const first = await runSpawnSubtaskTool(fixture.context, { task: 'check docz pls' })
  const repeated = await runSpawnSubtaskTool(fixture.context, { task: 'check docz pls' })
  assert.equal(fixture.children.length, 1)
  assert.equal(fixture.assignments.length, 1)
  assert.equal(repeated.outputPreview, first.outputPreview)
})

test('generic same-principal assignment keeps subscription/local consent on the actual agent without cloning grants', async () => {
  for (const lane of ['subscription', 'local'] as const) {
    const f = temporaryWorkerFixture()
    const bindingId = randomUUID()
    f.parent.provider = lane === 'local' ? 'local/ollama' : 'subscription/codex'
    if (lane === 'local') f.parent.localInferenceBindingId = bindingId
    else { f.parent.modelSubscriptionId = bindingId; f.parentRun.modelSubscriptionId = bindingId }
    Object.assign(f.context.runContext!, { workerModelSnapshot: { version: 1, lane,
      provider: f.parent.provider, model: 'exact-parent', effort: 'high',
      ...(lane === 'local' ? { localBindingId: bindingId, localBindingRevision: 2, localHostEpoch: 3,
        localHostId: randomUUID(), localManifestDigest: 'a'.repeat(64), localContextWindowTokens: 8192 } : { subscriptionId: bindingId, subscriptionEpoch: 3, fundingVersion: 'v1' }) } })
    await runSpawnSubtaskTool(f.context, { task: 'Fill the permitted form.', expectedOutput: 'Persisted field values and exact receipt.' })
    assert.equal(f.children.length, 0)
    assert.equal(f.assignments[0]!['targetAgentId'], f.parent.id)
    const assignment = f.assignments[0]!['workerAssignment'] as { executionIdentity: string; model: { model: string } }
    assert.equal(assignment.executionIdentity, 'same_principal')
    assert.equal(assignment.task, '  Exact settings.\n')
  assert.equal(assignment.model.model, 'exact-parent')
  }
})

test('admission snapshots the resolved parent model rather than mutable settings', async () => {
  const f = temporaryWorkerFixture()
  f.parent.model = 'edited-model'
  await runSpawnSubtaskTool(f.context, { task: '  Exact settings.\n' })
  assert.equal(f.children[0]!['model'], 'economical')
  const admitted = f.assignments[0]!['workerAssignment'] as { task: string }
  assert.equal(admitted.task, '  Exact settings.\n')
})

test('stored workers cannot copy a personal agent assignment or a private built-in run grant', async () => {
  for (const lane of ['agent', 'private-home']) {
    const fixture = temporaryWorkerFixture()
    if (lane === 'agent') {
      fixture.parent.modelSubscriptionId = randomUUID()
      fixture.parent.provider = 'subscription/kimi'
    } else {
      fixture.parentRun.modelSubscriptionId = randomUUID()
    }
    await assert.rejects(runSpawnSubtaskTool(fixture.context, { task: 'inspect' }), /personal (AI connection|model grant)/)
    assert.equal(fixture.children.length, 0)
    assert.equal(fixture.assignments.length, 0)
  }
})

test('a local-model worker is refused before creating an unrunnable child or copying consent', async () => {
  const fixture = temporaryWorkerFixture()
  fixture.parent.provider = 'local/ollama'
  fixture.parent.localInferenceBindingId = randomUUID()
  await assert.rejects(runSpawnSubtaskTool(fixture.context, { task: 'inspect' }), /actual admitted local model snapshot/)
  assert.equal(fixture.children.length, 0)
  assert.equal(fixture.assignments.length, 0)
})

test('temporary work cannot bypass cancellation or the shared depth bound', async () => {
  const fixture = temporaryWorkerFixture()
  fixture.parentRun.delegationDepth = 4
  await assert.rejects(runSpawnSubtaskTool(fixture.context, { task: 'branch' }), /depth limit/)
})

test('spawn_subtask refuses to create an untracked child prompt without provenance', async () => {
  await assert.rejects(runSpawnSubtaskTool({} as BuiltinToolRuntimeContext, { task: 'Do not launder this.' }), /disclosure provenance sink/)
})
