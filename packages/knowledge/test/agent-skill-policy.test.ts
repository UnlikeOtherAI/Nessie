import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import type { PublishedSkillSummary, AuthorizedActionContext } from '@nessie/schemas'
import { catalogContentDigest } from '@nessie/runtime'
import {
  composeAgentSkillPolicy, resolveAgentSkillPolicy, assertAgentSkillAllowed, loadAgentAlwaysSkills,
  getAgentSkillPolicy, saveAgentSkillPolicy, readAgentPublishedSkill,
  listAgentPublishedSkills,
} from '../src/agent-skill-policy.js'
import { readPortableAgentSkillPolicy, importPortableAgentSkillPolicy } from '../src/agent-skill-portable.js'
import { draftPlatformSkillSnapshot } from '../src/platform-skill-review.js'
import { getPlatformSkill } from '../src/platform-skill-library.js'
import { PlatformSkillError } from '../src/platform-skill-read.js'
import { createPlatformSkill, createPlatformSkillPage, updatePlatformSkill, updatePlatformSkillPage,
  publishPlatformSkill, unpublishPlatformSkill } from '../src/platform-skill-write.js'

test('explicit selection and exclusion compose defaults without an allowlist exception or widening', () => {
  const categoryId = randomUUID()
  const [normal, inherited] = [null, 'always'].map((defaultLoadMode, index): PublishedSkillSummary => ({
    id: randomUUID(), categoryId, slug: `test-${index}`, name: `Skill ${index}`, category: 'Test',
    description: 'Useful instructions', classification: 'checked', source: null, releaseId: randomUUID(),
    defaultLoadMode: defaultLoadMode as 'always' | null,
  }))
  const base = { mode: 'selected_only' as const, revision: 0, catalogue: [normal!, inherited!], unavailable: [] }
  const empty = composeAgentSkillPolicy({ ...base, selections: [] })
  assert.deepEqual(empty.effective.map(row => row.skillId), [inherited!.id])
  assert.equal(empty.effective[0]!.inherited, true)
  const excluded = composeAgentSkillPolicy({ ...base, selections: [{ skillId: inherited!.id, loadMode: 'excluded' }] })
  assert.equal(excluded.effective[0]!.loadMode, 'excluded'); assert.equal(excluded.effective[0]!.inherited, false)
  const selected = composeAgentSkillPolicy({ ...base, selections: [{ skillId: normal!.id, loadMode: 'available' }] })
  assert.deepEqual(selected.effective.map(row => row.skillId), [normal!.id, inherited!.id])
  const namedExclusion = composeAgentSkillPolicy({ ...base, selections: [],
    unavailableSelections: [{ slug: inherited!.slug, loadMode: 'excluded' }] })
  assert.equal(namedExclusion.effective[0]!.loadMode, 'excluded')
  assert.equal(namedExclusion.effective[0]!.inherited, false)
  assert.deepEqual(namedExclusion.selections, [{ skillId: inherited!.id, loadMode: 'excluded' }])
  assert.deepEqual(namedExclusion.unavailableSelections, [])
})

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('the always-load cap counts each root only, however large its linked pages are', async () => {
  const prisma = new PrismaClient(), userId = randomUUID(), organizationId = randomUUID()
  const teamId = randomUUID(), projectId = randomUUID(), agentId = randomUUID()
  const skills: string[] = []
  const publishSkill = async (documents: Array<{ title: string; body: string }>) => {
    const skill = await createPlatformSkill(prisma, userId, { slug: `cap-${randomUUID()}`, name: 'Cap skill',
      description: 'Instructions', category: 'Policy test' }); skills.push(skill.id)
    for (const document of documents) await createPlatformSkillPage(prisma, userId, skill.id,
      { kind: 'document', ...document })
    const { snapshot } = await draftPlatformSkillSnapshot(prisma, skill.id)
    await prisma.catalogContentReview.create({ data: { subjectId: skill.id, subjectKind: 'skill_bundle',
      digest: catalogContentDigest(snapshot), snapshot, requestKey: randomUUID(), requestedBy: userId,
      state: 'clean', model: 'synthetic-review', completedAt: new Date() } })
    await publishPlatformSkill(prisma, userId, skill.id, (await getPlatformSkill(prisma, skill.id)).revision)
    return skill.id
  }
  const loadOnly = async (skillId: string) => {
    await prisma.agentSkillSelection.deleteMany({ where: { agentId } })
    await prisma.agentSkillSelection.create({ data: { agentId, skillId, loadMode: 'always' } })
    return (await loadAgentAlwaysSkills(prisma, agentId, 80_000)).documents.filter(row => row.skillId === skillId)
  }
  try {
    await prisma.user.create({ data: { id: userId, email: `${userId}@skill.test`, displayName: 'Cap test', superAdmin: true } })
    await prisma.organization.create({ data: { id: organizationId, name: 'Skill cap test' } })
    // A local organisation's agent owner must be its member (the agents_local_owner_guard trigger).
    await prisma.organizationMember.create({ data: { organizationId, userId, role: 'owner' } })
    await prisma.project.create({ data: { id: projectId, organizationId, name: 'Skill cap project' } })
    await prisma.team.create({ data: { id: teamId, projectId, name: teamId } })
    await prisma.agent.create({ data: { id: agentId, teamId, organizationId, name: 'Cap agent', role: 'assistant',
      ownerUserId: userId } })
    const root = '# Prodej\nRead [pricing](pricing.md) and [channels](channels.md) when the task needs them.\n'
    const index = await publishSkill([{ title: 'SKILL.md', body: root },
      { title: 'pricing.md', body: 'p'.repeat(45_000) }, { title: 'channels.md', body: 'c'.repeat(45_000) }])
    const loaded = await loadOnly(index)
    assert.deepEqual(loaded.map(row => [row.path, row.body, row.references]),
      [['SKILL.md', root, ['pricing.md', 'channels.md']]])
    const oversized = await publishSkill([{ title: 'SKILL.md', body: 'r'.repeat(80_001) }])
    await assert.rejects(loadOnly(oversized), (error: unknown) => error instanceof PlatformSkillError
      && error.code === 'always_skill_context_limit')
  } finally {
    await prisma.agent.deleteMany({ where: { id: agentId } })
    await prisma.platformSkillAudit.deleteMany({ where: { skillId: { in: skills } } })
    await prisma.catalogContentReview.deleteMany({ where: { subjectId: { in: skills } } })
    await prisma.platformSkill.deleteMany({ where: { id: { in: skills } } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } }); await prisma.$disconnect()
  }
})

dbTest('policy scopes, stale writes, direct references, continuation, restrictions, complete loading and portable choices', async () => {
  const prisma = new PrismaClient(), userId = randomUUID(), organizationId = randomUUID()
  const teamId = randomUUID(), otherTeamId = randomUUID(), agentId = randomUUID(), otherAgentId = randomUUID()
  const projectId = randomUUID()
  const skills: string[] = []
  const actor = { actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId, teamId }, actionContext: { requestId: randomUUID() } } as AuthorizedActionContext
  try {
    await prisma.user.create({ data: { id: userId, email: `${userId}@skill.test`, displayName: 'Skill test', superAdmin: true } })
    await prisma.organization.create({ data: { id: organizationId, name: 'Skill policy test' } })
    await prisma.organizationMember.create({ data: { organizationId, userId, role: 'owner' } })
    await prisma.project.create({ data: { id: projectId, organizationId, name: 'Skill project' } })
    await prisma.team.createMany({ data: [teamId, otherTeamId].map(id => ({ id, projectId, name: id })) })
    await prisma.agent.createMany({ data: [{ id: agentId, teamId }, { id: otherAgentId, teamId: otherTeamId }]
      .map(row => ({ ...row, organizationId, name: 'Skill agent', role: 'assistant', ownerUserId: userId })) })
    for (let index = 0; index < 2; index++) {
      const skill = await createPlatformSkill(prisma, userId, { slug: `policy-${randomUUID()}`, name: `Policy skill ${index}`,
        description: 'Instructions', category: 'Policy test' }); skills.push(skill.id)
      await createPlatformSkillPage(prisma, userId, skill.id, { kind: 'document', title: 'SKILL.md', body: '[Detail](detail.md)' })
      await createPlatformSkillPage(prisma, userId, skill.id, { kind: 'document', title: 'detail.md', body: 'Úplné pokyny' })
      const { snapshot } = await draftPlatformSkillSnapshot(prisma, skill.id)
      await prisma.catalogContentReview.create({ data: { subjectId: skill.id, subjectKind: 'skill_bundle',
        digest: catalogContentDigest(snapshot), snapshot, requestKey: randomUUID(), requestedBy: userId,
        state: 'clean', model: 'synthetic-review', completedAt: new Date() } })
      await publishPlatformSkill(prisma, userId, skill.id, (await getPlatformSkill(prisma, skill.id)).revision)
    }
    const releaseReads: string[] = []
    const counted = prisma.$extends({ query: { platformSkillRelease: { findFirst: ({ args, query }) => {
      if (typeof args.where?.skillId === 'string') releaseReads.push(args.where.skillId)
      return query(args)
    } } } }) as unknown as PrismaClient
    const initialPolicy = await getAgentSkillPolicy(counted, actor, agentId)
    assert.equal(initialPolicy.mode, 'all_published')
    assert.equal(releaseReads.filter(id => skills.includes(id)).length, 0,
      'the human policy does not read releases for unselected non-default skills')
    const fullPolicy = await resolveAgentSkillPolicy(prisma, agentId)
    assert.deepEqual(initialPolicy, { ...fullPolicy,
      effective: fullPolicy.effective.filter(row => row.defaultLoadMode
        || fullPolicy.selections.some(choice => choice.skillId === row.skillId)), canEdit: true, supported: true })

    await assert.rejects(getAgentSkillPolicy(prisma, actor, otherAgentId), /Agent not found/)
    const saved = await saveAgentSkillPolicy(prisma, actor, agentId, { mode: 'selected_only', revision: 0,
      selections: [{ skillId: skills[0], loadMode: 'always' }] })
    assert.equal(saved.revision, 1)
    await assert.rejects(saveAgentSkillPolicy(prisma, actor, agentId, { mode: 'all_published', revision: 0, selections: [] }), /changed/)
    await assert.rejects(readAgentPublishedSkill(prisma, agentId, { skillId: skills[1]! }), /cannot use/)
    const read = await readAgentPublishedSkill(prisma, agentId, { skillId: skills[0]! })
    await assert.rejects(readAgentPublishedSkill(prisma, agentId, { skillId: skills[0]! }, []), /not admitted/)
    const loaded = await loadAgentAlwaysSkills(prisma, agentId, 1000)
    // The root loads whole; its linked page is listed for an on-demand read and never preloaded.
    assert.deepEqual(loaded.documents.map(row => [row.path, row.body, row.references]),
      [['SKILL.md', '[Detail](detail.md)', ['detail.md']]])
    await assert.rejects(loadAgentAlwaysSkills(prisma, agentId, 2), /context limit/)
    const frozenReleases = { [skills[0]!]: read.releaseId }
    const root = await prisma.platformSkillPage.findFirstOrThrow({ where: { skillId: skills[0], path: 'SKILL.md' } })
    await updatePlatformSkillPage(prisma, userId, skills[0]!, root.id,
      { revision: root.revision, body: 'New instructions' })
    await updatePlatformSkill(prisma, userId, skills[0]!, {
      revision: (await getPlatformSkill(prisma, skills[0]!)).revision, name: 'New release name' })
    const { snapshot } = await draftPlatformSkillSnapshot(prisma, skills[0]!)
    await prisma.catalogContentReview.create({ data: { subjectId: skills[0]!, subjectKind: 'skill_bundle',
      digest: catalogContentDigest(snapshot), snapshot, requestKey: randomUUID(), requestedBy: userId,
      state: 'clean', model: 'synthetic-review', completedAt: new Date() } })
    const nextRelease = await publishPlatformSkill(prisma, userId, skills[0]!,
      (await getPlatformSkill(prisma, skills[0]!)).revision)
    assert.equal((await readAgentPublishedSkill(prisma, agentId, { skillId: skills[0]! }, skills,
      frozenReleases)).body, read.body)
    await assert.rejects(readAgentPublishedSkill(prisma, agentId,
      { skillId: skills[0]!, releaseId: nextRelease.releaseId }, skills, frozenReleases), /release was not admitted/)
    assert.equal((await listAgentPublishedSkills(prisma, agentId, { limit: 20 }, skills,
      frozenReleases)).data[0]!.name, 'Policy skill 0')
    const resumed = await loadAgentAlwaysSkills(prisma, agentId, 1000,
      { admittedSkillIds: skills, always: [{ skillId: skills[0]!, releaseId: read.releaseId }] })
    assert.equal(resumed.documents[0]!.body, read.body)
    await prisma.agentSkillSelection.create({ data: { agentId, skillId: skills[1]!, loadMode: 'always' } })
    assert.equal((await loadAgentAlwaysSkills(prisma, agentId, 1000,
      { admittedSkillIds: skills, always: [{ skillId: skills[0]!, releaseId: read.releaseId }] })).documents.length, 1)
    await prisma.agentSkillSelection.delete({ where: { agentId_skillId: { agentId, skillId: skills[1]! } } })
    const newDefault = await createPlatformSkill(prisma, userId, { slug: `unpublished-default-${randomUUID()}`,
      name: 'Not yet published', description: 'Still awaiting checks', category: 'Policy test' })
    skills.push(newDefault.id)
    await prisma.platformSkill.update({ where: { id: newDefault.id }, data: { defaultLoadMode: 'always' } })
    assert.equal((await loadAgentAlwaysSkills(prisma, agentId, 1000)).documents.length, 1)
    await saveAgentSkillPolicy(prisma, actor, agentId, { mode: 'selected_only', revision: 1, selections: [] })
    await assert.rejects(readAgentPublishedSkill(prisma, agentId,
      { skillId: skills[0]!, ...{ releaseId: read.releaseId, versionId: read.versionId, path: 'detail.md' } }), /cannot use/)
    await assert.rejects(assertAgentSkillAllowed(prisma, agentId, skills[0]!, skills), /cannot use/)
    await prisma.$transaction(tx => importPortableAgentSkillPolicy(tx, agentId, { mode: 'selected_only',
      selections: [{ slug: 'missing-portable-skill', loadMode: 'always' }] }))
    const portable = await readPortableAgentSkillPolicy(prisma, agentId)
    assert.equal(portable.mode, 'selected_only'); assert.equal(portable.selections[0]!.slug, 'missing-portable-skill')
    assert.equal((await resolveAgentSkillPolicy(prisma, agentId)).unavailableSelections.length, 1)
    await assert.rejects(loadAgentAlwaysSkills(prisma, agentId, 1000), /no longer available/)
    // A formerly published inherited default cannot disappear from authority after withdrawal.
    await prisma.agentSkillPolicy.update({ where: { agentId }, data: { mode: 'all_published', unavailableSelections: [] } })
    await prisma.platformSkill.update({ where: { id: skills[0]! }, data: { defaultLoadMode: 'always' } })
    await unpublishPlatformSkill(prisma, userId, skills[0]!, (await getPlatformSkill(prisma, skills[0]!)).revision)
    const withdrawn = await resolveAgentSkillPolicy(prisma, agentId)
    const defaultRow = withdrawn.effective.find(row => row.skillId === skills[0])!
    assert.equal(defaultRow.available, false)
    assert.equal(defaultRow.inherited, true)
    assert.equal(defaultRow.loadMode, 'always')
    await assert.rejects(loadAgentAlwaysSkills(prisma, agentId, 1000), /no longer available/)
    await saveAgentSkillPolicy(prisma, actor, agentId, { mode: 'all_published', revision: withdrawn.revision,
      selections: [{ skillId: skills[0], loadMode: 'excluded' }], unavailableSelections: [] })
    assert.equal((await loadAgentAlwaysSkills(prisma, agentId, 1000)).documents.length, 0)
    // Copy the same portable policy used by cloning while its default is withdrawn.
    const excludedPortable = await readPortableAgentSkillPolicy(prisma, agentId)
    await prisma.$transaction(tx => importPortableAgentSkillPolicy(tx, otherAgentId, excludedPortable))
    assert.equal((await resolveAgentSkillPolicy(prisma, otherAgentId)).effective
      .find(row => row.skillId === skills[0])!.loadMode, 'excluded')
    assert.equal((await loadAgentAlwaysSkills(prisma, otherAgentId, 1000)).documents.length, 0)
    const withdrawnSlug = (await getPlatformSkill(prisma, skills[0]!)).slug
    await prisma.$transaction(tx => importPortableAgentSkillPolicy(tx, otherAgentId, { mode: 'all_published',
      selections: [{ slug: withdrawnSlug, loadMode: 'available' }] }))
    assert.equal((await resolveAgentSkillPolicy(prisma, otherAgentId)).effective
      .find(row => row.skillId === skills[0])!.loadMode, 'available')
    assert.equal((await loadAgentAlwaysSkills(prisma, otherAgentId, 1000)).documents.length, 0)
    await assert.rejects(readAgentPublishedSkill(prisma, otherAgentId, { skillId: skills[0]! }), /cannot use/)
    await prisma.$transaction(tx => importPortableAgentSkillPolicy(tx, otherAgentId, { mode: 'all_published',
      selections: [{ slug: withdrawnSlug, loadMode: 'always' }] }))
    await assert.rejects(loadAgentAlwaysSkills(prisma, otherAgentId, 1000), /no longer available/)
    await prisma.$transaction(tx => importPortableAgentSkillPolicy(tx, otherAgentId, excludedPortable))
    const republishedSnapshot = (await draftPlatformSkillSnapshot(prisma, skills[0]!)).snapshot
    await prisma.catalogContentReview.create({ data: { subjectId: skills[0]!, subjectKind: 'skill_bundle',
      digest: catalogContentDigest(republishedSnapshot), snapshot: republishedSnapshot, requestKey: randomUUID(),
      requestedBy: userId, state: 'clean', model: 'synthetic-review', completedAt: new Date() } })
    await publishPlatformSkill(prisma, userId, skills[0]!, (await getPlatformSkill(prisma, skills[0]!)).revision)
    assert.equal((await loadAgentAlwaysSkills(prisma, otherAgentId, 1000)).documents.length, 0)
    await assert.rejects(readAgentPublishedSkill(prisma, otherAgentId, { skillId: skills[0]! }), /cannot use/)
    // A previously unresolved negative slug must also deny a later available default on direct reads.
    const excludedSlug = (await getPlatformSkill(prisma, skills[0]!)).slug
    await prisma.agentSkillSelection.deleteMany({ where: { agentId } })
    await prisma.agentSkillPolicy.update({ where: { agentId }, data: {
      unavailableSelections: [{ slug: excludedSlug, loadMode: 'excluded' }] } })
    assert.equal((await loadAgentAlwaysSkills(prisma, agentId, 1000)).documents.length, 0)
    await assert.rejects(readAgentPublishedSkill(prisma, agentId, { skillId: skills[0]! }), /cannot use/)
    const resolvedExclusion = await getAgentSkillPolicy(prisma, actor, agentId)
    await saveAgentSkillPolicy(prisma, actor, agentId, { mode: resolvedExclusion.mode,
      revision: resolvedExclusion.revision, selections: resolvedExclusion.selections,
      unavailableSelections: resolvedExclusion.unavailableSelections })
    assert.deepEqual((await readPortableAgentSkillPolicy(prisma, agentId)).selections,
      [{ slug: excludedSlug, loadMode: 'excluded' }])
    // Every published skill can be switched off while all of them are offered; a
    // selected-only list leaves one out by not selecting it.
    const offered = await getAgentSkillPolicy(prisma, actor, agentId)
    await assert.rejects(saveAgentSkillPolicy(prisma, actor, agentId, { mode: 'selected_only',
      revision: offered.revision, selections: [{ skillId: skills[1], loadMode: 'excluded' }] }), /default/)
    const switchedOff = await saveAgentSkillPolicy(prisma, actor, agentId, { mode: 'all_published',
      revision: offered.revision, selections: [{ skillId: skills[1], loadMode: 'excluded' }] })
    assert.equal(switchedOff.effective.find(row => row.skillId === skills[1])!.loadMode, 'excluded')
    await assert.rejects(readAgentPublishedSkill(prisma, agentId, { skillId: skills[1]! }), /cannot use/)
    assert.equal((await listAgentPublishedSkills(prisma, agentId, { limit: 20 })).data
      .some(row => row.id === skills[1]), false)
    const offSlug = (await getPlatformSkill(prisma, skills[1]!)).slug
    assert.ok((await readPortableAgentSkillPolicy(prisma, agentId)).selections
      .some(row => row.slug === offSlug && row.loadMode === 'excluded'))
  } finally {
    await prisma.agent.deleteMany({ where: { id: { in: [agentId, otherAgentId] } } })
    await prisma.platformSkillAudit.deleteMany({ where: { skillId: { in: skills } } })
    await prisma.catalogContentReview.deleteMany({ where: { subjectId: { in: skills } } })
    await prisma.platformSkill.deleteMany({ where: { id: { in: skills } } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } }); await prisma.$disconnect()
  }
})

test('available wireframe guidance is inherited without making its body always loaded', () => {
  const skill: PublishedSkillSummary = { id: randomUUID(), categoryId: randomUUID(),
    slug: 'wireframe-authoring', name: 'Wireframe authoring', category: 'Authoring',
    description: 'Edit wireframe packages', classification: 'checked', source: null,
    releaseId: randomUUID(), defaultLoadMode: 'available' }
  const input = { mode: 'selected_only' as const, revision: 0, catalogue: [skill], unavailable: [] }
  const inherited = composeAgentSkillPolicy({ ...input, selections: [] })
  assert.deepEqual(inherited.effective.map(row => [row.skillId, row.loadMode, row.inherited]),
    [[skill.id, 'available', true]])
  const excluded = composeAgentSkillPolicy({ ...input, selections: [{ skillId: skill.id, loadMode: 'excluded' }] })
  assert.equal(excluded.effective[0]!.loadMode, 'excluded')
})
