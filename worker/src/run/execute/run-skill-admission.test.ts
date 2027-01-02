import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PersonalInputSourceReceiptSchema, PersonalProviderInputAdapterSchema,
  type AgentSkillPolicyRecord } from '@nessie/schemas'
import { platformSkillCatalogueMetadataHash } from '@nessie/knowledge'
import { buildRunSkillSnapshot } from './run-skill-admission.js'
import { buildModelPrompt } from './prompt.js'
import { makeContext, systemContent } from './prompt.fixture.js'
import { finalizeProvenancedProviderInput, providerInputAdapterOf } from './provenanced-provider-input.js'
import { RunSkillAdmissionError } from './run-skill-error.js'
import { classifyError, failureNoticeKeyForReason, resolveRecovery } from '../error-classification.js'
import { authorizeRunSkillMetadata, loadRunSkillIndex, runSkillIndexCharacterBudget } from './run-skill-index.js'
import { skillIndexFixture } from './run-skill-index.fixture.js'
import { providerInputSourceReceiptsOf } from './provenanced-provider-input.js'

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
  for (const notice of ['skill_unavailable', 'skill_parent_policy'] as const) {
    const reason = classifyError(new RunSkillAdmissionError(notice))
    assert.equal(failureNoticeKeyForReason(reason), notice)
    assert.deepEqual(resolveRecovery(reason, 0, { remaining: 6, total: 6 }), { action: 'fail_run' })
  }
})

test('always-loaded multilingual instructions stay below platform and agent instructions, before the human request', () => {
  const context = makeContext('Aria')
  context.agent.systemPrompt = 'Check the source before taking an action.'
  context.alwaysSkillDocuments = [{ skillId: randomUUID(), releaseId: randomUUID(), versionId: randomUUID(),
    contentHash: 'a'.repeat(64), path: 'SKILL.md', body: 'Žádné domněnky. Réponds clairement. keep it real mate.',
    references: [] }]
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

test('an always-loaded root names its linked pages only to a run that holds both skill readers', () => {
  const context = makeContext('Aria')
  const skillId = randomUUID()
  context.alwaysSkillDocuments = [{ skillId, releaseId: randomUUID(), versionId: randomUUID(),
    contentHash: 'a'.repeat(64), path: 'SKILL.md', body: 'ROOT_INDEX_MARKER [Pricing](pricing.md)',
    references: ['pricing.md', 'channels/meta.md'] }]
  const sentence = new RegExp('A skill loaded at the start of the task gives you only its SKILL\\.md\\. '
    + 'Its other pages are listed under `pages`\\. When the task needs one, read it with skill_read')
  const documents = (messages: ReturnType<typeof buildModelPrompt>) => JSON.parse(messages
    .find(message => message.content?.startsWith('Supplemental skill documents'))!.content!
    .split('\n').slice(1).join('\n')) as Array<Record<string, unknown>>
  const held = buildModelPrompt([], context, 'Připrav nabídku pro klienta', null, { hasPlatformSkills: true })
  assert.match(systemContent(held), sentence)
  assert.deepEqual(documents(held), [{ skillId, releaseId: context.alwaysSkillDocuments[0]!.releaseId,
    path: 'SKILL.md', body: 'ROOT_INDEX_MARKER [Pricing](pricing.md)', pages: ['pricing.md', 'channels/meta.md'] }])
  assert.equal(finalizeProvenancedProviderInput(held).kind, 'ready')
  // Website chat and an untrusted wake without `knowledge` hold no readers: no pages, no sentence.
  for (const options of [{}, { hasPlatformSkills: false }]) {
    const withheld = buildModelPrompt([], context, 'hey can u send prices', null, options)
    assert.doesNotMatch(systemContent(withheld), sentence)
    assert.doesNotMatch(JSON.stringify(withheld), /"pages"|channels\/meta\.md/)
    assert.match(JSON.stringify(withheld), /ROOT_INDEX_MARKER/)
  }
  // A one-file skill keeps its earlier shape.
  context.alwaysSkillDocuments[0]!.references = []
  const single = buildModelPrompt([], context, 'hola', null, { hasPlatformSkills: true })
  assert.doesNotMatch(systemContent(single), sentence)
  assert.equal('pages' in documents(single)[0]!, false)
})

test('always-loaded roots that did not fit are named for a read before work, never failing the run', () => {
  const context = makeContext('Aria')
  const [fitted, deferred] = [randomUUID(), randomUUID()]
  const deferredRelease = randomUUID()
  context.alwaysSkillDocuments = [{ skillId: fitted, releaseId: randomUUID(), versionId: randomUUID(),
    contentHash: 'a'.repeat(64), path: 'SKILL.md', body: 'FITTED_ROOT', references: [] }]
  context.deferredAlwaysSkills = [{ skillId: deferred, releaseId: deferredRelease }]
  const sentence = new RegExp('Skills marked `readFirst` are required for every task but did not fit '
    + 'at the start\\. Before you work')
  const held = buildModelPrompt([], context, 'Připrav nabídku, ať je to fakt dobrý', null, { hasPlatformSkills: true })
  assert.match(systemContent(held), sentence)
  const skillMessage = held.find(message => message.content?.startsWith('Supplemental skill documents'))!
  const documents = JSON.parse(skillMessage.content!.split('\n').slice(1).join('\n')) as Array<Record<string, unknown>>
  assert.deepEqual(documents.map(document => [document['skillId'], document['body'] ?? null, document['readFirst'] ?? null]),
    [[fitted, 'FITTED_ROOT', null], [deferred, null, true]])
  assert.equal(documents[1]!['releaseId'], deferredRelease)
  assert.equal(finalizeProvenancedProviderInput(held).kind, 'ready')
  // Every root deferred still yields the list on its own.
  context.alwaysSkillDocuments = []
  const onlyDeferred = buildModelPrompt([], context, 'go', null, { hasPlatformSkills: true })
  assert.match(systemContent(onlyDeferred), sentence)
  assert.match(JSON.stringify(onlyDeferred), new RegExp(deferred))
  // A run without the skill reader is never pointed at a tool it lacks.
  const withheld = buildModelPrompt([], context, 'go', null, { hasPlatformSkills: false })
  assert.doesNotMatch(systemContent(withheld), sentence)
  assert.doesNotMatch(JSON.stringify(withheld), new RegExp(deferred))
})

test('actual prompt exposes policy-scoped pinned metadata separately from always-loaded bodies', async () => {
  const f = skillIndexFixture(4)
  f.excluded.add(f.ids[1]!)
  f.skills[2]!.publishedReleaseId = null
  const context = makeContext('Aria')
  context.admittedSkillIds = f.ids.slice(0, 3)
  context.admittedSkillReleases = f.pins
  const pinned = f.releases[0]!
  const newer = { ...pinned, id: randomUUID(), name: 'NEWER_UNADMITTED_METADATA' }
  f.releases.push(newer)
  f.skills[0]!.publishedReleaseId = newer.id
  await loadRunSkillIndex(f.prisma, context, true)
  assert.deepEqual(context.publishedSkillIndex?.data.map(row => [row.id, row.releaseId]), [[f.ids[0], pinned.id]])
  const metadata = context.publishedSkillIndex!.data[0]!
  const receipt = { kind: 'platform_skill_release' as const, id: metadata.id,
    version: pinned.id, hash: platformSkillCatalogueMetadataHash(metadata) }
  assert.deepEqual(context.consumedSources.admittedVersions?.(), [receipt])
  assert.deepEqual(PersonalInputSourceReceiptSchema.parse(context.publishedSkillIndexSources![0]).versions, [receipt])
  assert.equal(PersonalProviderInputAdapterSchema.parse('catalogue_skill'), 'catalogue_skill')
  context.alwaysSkillDocuments = [{ skillId: metadata.id, releaseId: pinned.id, versionId: randomUUID(),
    contentHash: 'a'.repeat(64), path: 'SKILL.md', body: 'ALWAYS_BODY_MARKER', references: [] }]
  const messages = buildModelPrompt([], context, 'pomoz wiv workflow', null, { hasPlatformSkills: true })
  const index = messages.find(message => message.content?.startsWith('Published skill metadata'))!
  const body = messages.find(message => message.content?.startsWith('Supplemental skill documents'))!
  assert.equal(index.role, 'user')
  assert.doesNotMatch(index.content!, /ALWAYS_BODY_MARKER|NEWER_UNADMITTED_METADATA|source|classification/)
  assert.deepEqual(providerInputSourceReceiptsOf(index), context.publishedSkillIndexSources)
  assert.match(body.content!, /ALWAYS_BODY_MARKER/)
  assert.doesNotMatch(systemContent(messages), /ALWAYS_BODY_MARKER/)
  assert.ok(messages.indexOf(index) < messages.indexOf(body))
  assert.equal(finalizeProvenancedProviderInput(messages).kind, 'ready')
})

test('metadata budget retains whole entries and receipts only for visible rows', async () => {
  const f = skillIndexFixture(24)
  const context = makeContext('Aria')
  context.run.modelContextWindowTokens = 16_000
  context.run.modelMaxOutputTokens = 8_000
  context.admittedSkillIds = f.ids
  context.admittedSkillReleases = f.pins
  assert.equal(runSkillIndexCharacterBudget(context), 2_000)
  await loadRunSkillIndex(f.prisma, context, true)
  const index = context.publishedSkillIndex!
  assert.ok(JSON.stringify(index).length <= 2_000)
  assert.ok(index.data.length > 0 && index.data.length < 20)
  assert.equal(index.meta.hasMore, true)
  assert.equal(index.meta.nextCursor, index.data.at(-1)!.id)
  assert.equal(index.meta.discovery.budgetTruncated, true)
  assert.deepEqual(context.consumedSources.admittedVersions?.().map(row => row.id), index.data.map(row => row.id))
  assert.ok(context.consumedSources.admittedVersions?.().every(row => row.kind === 'platform_skill_release'))
})

test('a zero-entry thin index preserves the ordinary catalogue doorway without claiming a body read', async () => {
  const f = skillIndexFixture()
  const context = makeContext('Aria')
  context.run.modelContextWindowTokens = 9_600
  context.run.modelMaxOutputTokens = 8_000
  context.admittedSkillIds = f.ids
  context.admittedSkillReleases = f.pins
  await loadRunSkillIndex(f.prisma, context, true)
  assert.deepEqual(context.publishedSkillIndex?.data, [])
  assert.equal(context.publishedSkillIndex?.meta.hasMore, true)
  assert.equal(context.publishedSkillIndex?.meta.nextCursor, null)
  assert.equal(context.publishedSkillIndex?.meta.discovery.budgetTruncated, true)
  assert.deepEqual(context.consumedSources.admittedVersions?.(), [])
  const messages = buildModelPrompt([], context, 'pomoz', null, { hasPlatformSkills: true })
  assert.match(systemContent(messages), /retry skills_list from the start/)
  assert.doesNotMatch(JSON.stringify(messages), /Guide skill/)
})

test('missing admission, dropped readers and tiny input windows never use an unscoped fallback', async () => {
  const f = skillIndexFixture()
  for (const kind of ['missing_ids', 'missing_pins', 'dropped_readers', 'zero_budget', 'tiny_budget'] as const) {
    const context = makeContext('Aria')
    context.admittedSkillIds = kind === 'missing_ids' ? undefined : f.ids
    context.admittedSkillReleases = kind === 'missing_pins' ? undefined : f.pins
    if (kind === 'zero_budget' || kind === 'tiny_budget') {
      context.run.modelContextWindowTokens = 8_000 + (kind === 'tiny_budget' ? 4 : 0)
      context.run.modelMaxOutputTokens = 8_000
    }
    const before = f.queries()
    await loadRunSkillIndex(f.prisma, context, kind !== 'dropped_readers')
    assert.equal(context.publishedSkillIndex, undefined, kind)
    assert.deepEqual(context.consumedSources.admittedVersions?.(), [], kind)
    if (kind !== 'tiny_budget') assert.equal(f.queries(), before, kind)
    assert.doesNotMatch(JSON.stringify(buildModelPrompt([], context, 'hi', null)), /Published skill metadata/)
  }
  const context = makeContext('Aria')
  context.admittedSkillIds = f.ids
  context.admittedSkillReleases = f.pins
  await loadRunSkillIndex(f.prisma, context, true)
  assert.doesNotMatch(JSON.stringify(buildModelPrompt([], context, 'hi', null, { hasPlatformSkills: false })),
    /Published skill metadata|Guide skill/)
  await loadRunSkillIndex(f.prisma, context, false)
  assert.equal(context.publishedSkillIndex, undefined)
  assert.equal(context.publishedSkillIndexSources, undefined)
})

test('metadata source rechecks enforce immutable pins, withdrawal and current exclusions', async () => {
  const f = skillIndexFixture()
  const context = makeContext('Aria')
  context.admittedSkillIds = f.ids
  context.admittedSkillReleases = f.pins
  await loadRunSkillIndex(f.prisma, context, true)
  const source = context.consumedSources.admittedVersions!()[0]!
  await authorizeRunSkillMetadata(f.prisma, context, source)
  await assert.rejects(authorizeRunSkillMetadata(f.prisma, context, { ...source, version: randomUUID() }),
    /not admitted at this release/)
  await assert.rejects(authorizeRunSkillMetadata(f.prisma, { ...context, admittedSkillIds: undefined }, source),
    /not admitted at this release/)
  context.admittedSkillReleases = { ...f.pins, [source.id]: randomUUID() }
  await assert.rejects(authorizeRunSkillMetadata(f.prisma, context, source), /not admitted at this release/)
  context.retainedSkillMetadataHashes = new Set([source.hash])
  await authorizeRunSkillMetadata(f.prisma, context, source)
  await assert.rejects(authorizeRunSkillMetadata(f.prisma, context, { ...source, version: randomUUID() }),
    /metadata release was revoked or changed/)
  f.excluded.add(f.ids[0]!)
  await assert.rejects(authorizeRunSkillMetadata(f.prisma, context, source), /cannot use this skill/)
  f.excluded.clear()
  f.releases[0]!.revokedAt = new Date()
  await assert.rejects(authorizeRunSkillMetadata(f.prisma, context, source), /metadata release was revoked or changed/)
  f.releases[0]!.revokedAt = null
  f.skills[0]!.publishedReleaseId = null
  await assert.rejects(authorizeRunSkillMetadata(f.prisma, context, source), /metadata release was revoked or changed/)
})
