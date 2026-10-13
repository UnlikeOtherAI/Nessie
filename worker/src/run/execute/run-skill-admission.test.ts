import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import type { AgentSkillPolicyRecord } from '@nessie/schemas'
import { buildRunSkillSnapshot } from './run-skill-admission.js'
import { buildModelPrompt } from './prompt.js'
import { makeContext, systemContent } from './prompt.fixture.js'
import { finalizeProvenancedProviderInput, providerInputAdapterOf } from './provenanced-provider-input.js'
import { RunSkillAdmissionError } from './run-skill-error.js'
import { classifyError, failureNoticeKeyForReason, resolveRecovery } from '../error-classification.js'

test('a delegate intersects its own grants and retains the parent’s admitted release', () => {
  const [allowed, childOnly, excluded] = [randomUUID(), randomUUID(), randomUUID()]
  const earlierRelease = randomUUID()
  const effective = [allowed!, childOnly!, excluded!].map((skillId, index) => ({
    skillId, slug: `test-${index}`, name: 'Workflow', releaseId: randomUUID(), available: true,
    inherited: false, defaultLoadMode: null, classification: null,
    loadMode: index === 2 ? 'excluded' as const : index === 1 ? 'available' as const : 'always' as const,
  }))
  const policy: AgentSkillPolicyRecord = { mode: 'selected_only', revision: 2, selections: [],
    effective, canEdit: false, supported: true, unavailableSelections: [] }
  const snapshot = buildRunSkillSnapshot(policy, { availableIds: [allowed!, excluded!],
    releases: [{ skillId: allowed!, releaseId: earlierRelease },
      { skillId: excluded!, releaseId: randomUUID() }], always: [] })
  assert.deepEqual(snapshot.availableIds, [allowed])
  assert.deepEqual(snapshot.always, [{ skillId: allowed, releaseId: earlierRelease }])
  assert.deepEqual(snapshot.releases, snapshot.always)
  assert.throws(() => buildRunSkillSnapshot(policy, { availableIds: [], releases: [], always: [] }),
    error => error instanceof RunSkillAdmissionError && error.notice === 'skill_parent_policy')
  assert.deepEqual(buildRunSkillSnapshot({ ...policy, effective: [
    { ...effective[0]!, inherited: true },
  ] }, { availableIds: [], releases: [], always: [] }).availableIds, [])
  assert.throws(() => buildRunSkillSnapshot({ ...policy, effective: [
    { ...effective[0]!, available: false, releaseId: null },
  ] }), error => error instanceof RunSkillAdmissionError && error.notice === 'skill_unavailable')
  assert.throws(() => buildRunSkillSnapshot({ ...policy, unavailableSelections: [
    { slug: 'missing-required-skill', loadMode: 'always' },
  ] }), error => error instanceof RunSkillAdmissionError && error.notice === 'skill_unavailable')
})

test('required skill refusals persist typed notices and never retry as a model failure', () => {
  for (const notice of ['skill_unavailable', 'skill_context_limit', 'skill_parent_policy'] as const) {
    const reason = classifyError(new RunSkillAdmissionError(notice))
    assert.equal(failureNoticeKeyForReason(reason), notice)
    assert.deepEqual(resolveRecovery(reason, 0, { remaining: 6, total: 6 }), { action: 'fail_run' })
  }
})

test('always-loaded multilingual instructions stay below platform and agent instructions, before the human request', () => {
  const context = makeContext('Aria')
  context.agent.systemPrompt = 'Check the source before taking an action.'
  context.alwaysSkillDocuments = [{ skillId: randomUUID(), releaseId: randomUUID(), versionId: randomUUID(),
    contentHash: 'a'.repeat(64), path: 'SKILL.md', body: 'Žádné domněnky. Réponds clairement. keep it real mate.' }]
  const messages = buildModelPrompt([], context, 'Summarise this evidence', null)
  assert.doesNotMatch(systemContent(messages), /Žádné domněnky/)
  const skill = messages.find(message => providerInputAdapterOf(message) === 'catalogue_skill')
  assert.equal(skill?.role, 'user')
  assert.match(skill?.content ?? '', /Žádné domněnky/)
  assert.doesNotMatch(skill?.content ?? '', /contentHash|versionId|sourceHashes|repository/)
  assert.ok(messages.indexOf(skill!) < messages.findIndex(message =>
    providerInputAdapterOf(message) === 'direct_prompt'))
  assert.equal(finalizeProvenancedProviderInput(messages).kind, 'ready')
})
