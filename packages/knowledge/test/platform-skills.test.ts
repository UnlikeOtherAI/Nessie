import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { assertBundlePath, assertFolderHasNoContent, sliceDocumentRevision } from '../src/document-primitives.js'
import { ensureInitialPlatformSkills } from '../src/platform-skill-seed.js'
import { getPlatformSkill, getPlatformSkillPage, listPlatformSkillCategories,
  listPlatformSkillVersions } from '../src/platform-skill-library.js'
import { authorizePublishedPlatformSkillVersion, listPlatformSkills,
  readPublishedPlatformSkill } from '../src/platform-skill-read.js'
import {
  createPlatformSkill, createPlatformSkillPage, publishPlatformSkill, restorePlatformSkillVersion,
  unpublishPlatformSkill, updatePlatformSkill, updatePlatformSkillPage,
} from '../src/platform-skill-write.js'
import { platformSkillReferences, validatePlatformSkillReferences } from '../src/platform-skill-references.js'
import { draftPlatformSkillSnapshot } from '../src/platform-skill-review.js'
import { createPlatformSkillCategory, updatePlatformSkillCategory } from '../src/platform-skill-categories.js'
import { catalogContentDigest } from '@nessie/runtime'

const checkedPublish = async (prisma: PrismaClient, actorId: string, skillId: string, revision: number) => {
  const { snapshot } = await draftPlatformSkillSnapshot(prisma, skillId)
  const digest = catalogContentDigest(snapshot)
  await prisma.catalogContentReview.create({ data: { subjectKind: 'skill_bundle', subjectId: skillId, digest,
    snapshot, requestedBy: actorId, requestKey: randomUUID(), state: 'clean', completedAt: new Date(),
      model: 'synthetic-review' } })
  return publishPlatformSkill(prisma, actorId, skillId, revision)
}

test('scope-free document primitives bound content and reject filesystem and network references', () => {
  assert.deepEqual(sliceDocumentRevision('abcdef', { offset: 2, limit: 2 }),
    { body: 'cd', offset: 2, end: 4, totalCharacters: 6, nextOffset: 4 })
  assert.equal(sliceDocumentRevision('abcdef', { offset: 80, limit: 1 }).body, '')
  assert.equal(sliceDocumentRevision('a'.repeat(30_000), { limit: 99_000 }).body.length, 20_000)
  assert.equal(assertBundlePath('references/guide.md'), 'references/guide.md')
  for (const path of ['../secret.md', '/etc/passwd', 'https://example.test/a.md', 'other/../SKILL.md',
    '%2e%2e/secret', 'references\\guide.md', './guide.md', 'guide.md#section', 'a//b.md']) {
    assert.throws(() => assertBundlePath(path), /relative path/)
  }
  assert.throws(() => assertFolderHasNoContent('folder', { body: 'hidden instructions' }), /cannot carry content/)
  assert.deepEqual(platformSkillReferences({ path: 'references/one.md',
    body: '[Sibling](two.md#section) [Citation](https://example.test/guide.md)' }), ['references/two.md'])
  assert.deepEqual(platformSkillReferences({ path: 'references/one.md',
    body: '[Guide](<Práce s klienty.md#section>) [Encoded](Pr%C3%A1ce%20s%20klienty.md)' }),
      ['references/Práce s klienty.md'])
  for (const href of ['%2e%2e/outside.md', '%2Foutside.md', 'a%5Cb.md', 'a%00b.md',
    'a%3Ab.md', 'a%2520b.md', 'a%23b.md', 'a.md?query', '%2e%2e/a.md%23section', 'bad%ZZ.md']) {
    assert.throws(() => platformSkillReferences({ path: 'SKILL.md', body: `[Escape](${href})` }),
      /relative path|encoded skill reference/, href)
  }
  assert.throws(() => validatePlatformSkillReferences([{ path: 'SKILL.md',
    body: '[Missing](references/a.md)' }]), /Missing/)
})

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('stable category records paginate and preserve empty categories while skill filters remain complete',
  async () => {
  const prisma = new PrismaClient(), prefix = `category-${randomUUID()}`
  const ids = Array.from({ length: 4 }, () => randomUUID())
  const categories = ['A', 'B', 'C'].map((suffix) => `${prefix}-${suffix}`)
  const categoryIds = ['ffffff00', 'ffffff01',
    'ffffff02'].map(part => `${part}-0000-4000-8000-${randomUUID().slice(-12)}`)
  try {
    await prisma.platformSkillCategory.createMany({ data: categories.map((name,
      index) => ({ id: categoryIds[index], name, slug: name })) })
    await prisma.platformSkill.createMany({ data: ids.map((id, index) => ({
      id, slug: `category-${id}`, name: id, description: 'Category fixture',
        categoryId: categoryIds[Math.max(0, index - 1)]!,
    })) })
    let cursor = 'fffffeff-0000-4000-8000-000000000000'
    for (let index = 0; index < categories.length; index++) {
      const category = categories[index]!
      const page = await listPlatformSkillCategories(prisma, { cursor, limit: 1 })
      assert.deepEqual(page.data.map(row => row.name), [category])
      if (page.meta.hasMore) assert.equal(page.meta.nextCursor, categoryIds[index])
      cursor = categoryIds[index]!
    }
    const first = await listPlatformSkills(prisma, { category: categories[0]!, limit: 1 })
    assert.equal(first.data.length, 1); assert.equal(first.meta.hasMore, true)
    const second = await listPlatformSkills(prisma,
      { category: categories[0]!, limit: 1, cursor: first.meta.nextCursor! })
    assert.deepEqual(new Set([...first.data, ...second.data].map((row) => row.id)), new Set(ids.slice(0, 2)))
    assert.equal(second.meta.hasMore, false)
    assert.equal((await listPlatformSkills(prisma, { category: categories[1]!, limit: 50 })).data[0]!.id, ids[2])
    await prisma.platformSkill.update({ where: { id: ids[2]! }, data: { categoryId: categoryIds[0]! } })
    const movedCategoryPage = await listPlatformSkillCategories(prisma, { cursor: categoryIds[0]!, limit: 1 })
    assert.deepEqual(movedCategoryPage.data.map(row => row.name), [categories[1]])
  } finally {
    await prisma.platformSkill.deleteMany({ where: { id: { in: ids } } })
    await prisma.platformSkillCategory.deleteMany({ where: { id: { in: categoryIds } } }); await prisma.$disconnect()
  }
})

dbTest('moving and archiving a folder withdraws every previously published descendant', async () => {
  const prisma = new PrismaClient(), operatorId = randomUUID()
  let skillId: string | undefined
  try {
    await prisma.user.create({ data: { id: operatorId, email: `${operatorId}@platform.test`,
      displayName: operatorId, superAdmin: true } })
    const skill = await createPlatformSkill(prisma, operatorId,
      { slug: `archive-${randomUUID()}`, name: 'Archive', description: 'Folder withdrawal', category: 'Authoring' })
    skillId = skill.id
    await createPlatformSkillPage(prisma, operatorId, skillId,
      { kind: 'document', title: 'SKILL.md', body: '[Guide](<references/nested/Práce s klienty.md>)' })
    const folder = await createPlatformSkillPage(prisma, operatorId, skillId, { kind: 'folder', title: 'references' })
    const nested = await createPlatformSkillPage(prisma, operatorId, skillId, { kind: 'folder',
      title: 'nested', parentPageId: folder.id })
    const guide = await createPlatformSkillPage(prisma, operatorId, skillId,
      { kind: 'document', title: 'Práce s klienty.md', parentPageId: nested.id, body: 'Withdraw this guide' })
    const target = await createPlatformSkillPage(prisma, operatorId, skillId, { kind: 'folder', title: 'destination' })
    await checkedPublish(prisma, operatorId, skillId, (await getPlatformSkill(prisma, skillId)).revision)
    const pinned = await readPublishedPlatformSkill(prisma, { skillId, path: 'references/nested/Práce s klienty.md' })
    assert.deepEqual((await readPublishedPlatformSkill(prisma, { skillId })).references, [pinned.path])
    await updatePlatformSkillPage(prisma, operatorId, skillId, folder.id,
      { revision: (await getPlatformSkillPage(prisma, skillId, folder.id)).revision,
        title: 'moved', parentPageId: target.id, status: 'archived' })
    for (const pageId of [folder.id, nested.id, guide.id]) {
      const archived = await getPlatformSkillPage(prisma, skillId, pageId)
      assert.equal(archived.status, 'archived'); assert.ok(archived.path.startsWith('destination/moved'))
    }
    await assert.rejects(readPublishedPlatformSkill(prisma,
      { skillId, path: pinned.path, releaseId: pinned.releaseId, versionId: pinned.versionId }), /withdrawn/)
    await assert.rejects(authorizePublishedPlatformSkillVersion(prisma,
      { id: pinned.versionId, version: pinned.releaseId, hash: pinned.contentHash }), /revoked/)
    await assert.rejects(publishPlatformSkill(prisma, operatorId, skillId,
      (await getPlatformSkill(prisma, skillId)).revision), /Missing skill reference/)
  } finally {
    if (skillId) {
      await prisma.platformSkillAudit.deleteMany({ where: { skillId } })
      await prisma.platformSkillPage.updateMany({ where: { skillId }, data: { parentPageId: null } })
      await prisma.platformSkill.delete({ where: { id: skillId } })
    }
    await prisma.user.deleteMany({ where: { id: operatorId } }); await prisma.$disconnect()
  }
})

dbTest('creation and folder moves share the eight-segment path depth bound', async () => {
  const prisma = new PrismaClient(), operatorId = randomUUID()
  let skillId: string | undefined
  try {
    await prisma.user.create({ data: { id: operatorId, email: `${operatorId}@platform.test`,
      displayName: operatorId, superAdmin: true } })
    const skill = await createPlatformSkill(prisma, operatorId,
      { slug: `depth-${randomUUID()}`, name: 'Depth', description: 'Path bounds', category: 'Authoring' })
    skillId = skill.id
    let parentPageId: string | null = null
    const folders: string[] = []
    for (let depth = 1; depth <= 8; depth += 1) {
      const folder = await createPlatformSkillPage(prisma, operatorId, skillId, { kind: 'folder',
        title: `level${depth}`, parentPageId })
      folders.push(folder.id); parentPageId = folder.id
    }
    const leaf = await createPlatformSkillPage(prisma, operatorId, skillId,
      { kind: 'document', title: 'boundary.md', parentPageId: folders[6]!, body: 'Boundary' })
    assert.equal(leaf.path.split('/').length, 8)
    await assert.rejects(createPlatformSkillPage(prisma, operatorId, skillId,
      { kind: 'document', title: 'too-deep.md', parentPageId: folders[7]!, body: 'Too deep' }), /eight levels/)
    const move = await createPlatformSkillPage(prisma, operatorId, skillId, { kind: 'folder', title: 'movable' })
    const child = await createPlatformSkillPage(prisma, operatorId, skillId,
      { kind: 'document', title: 'child.md', parentPageId: move.id, body: 'Move' })
    const moved = await updatePlatformSkillPage(prisma, operatorId, skillId, move.id,
      { revision: move.revision, parentPageId: folders[5]! })
    assert.equal((await getPlatformSkillPage(prisma, skillId, child.id)).path.split('/').length, 8)
    await assert.rejects(updatePlatformSkillPage(prisma, operatorId, skillId, move.id,
      { revision: moved.revision, parentPageId: folders[6]! }), /eight levels/)
    assert.equal((await getPlatformSkillPage(prisma, skillId, move.id)).path, moved.path)
  } finally {
    if (skillId) {
      await prisma.platformSkillAudit.deleteMany({ where: { skillId } })
      await prisma.platformSkillPage.updateMany({ where: { skillId }, data: { parentPageId: null } })
      await prisma.platformSkill.delete({ where: { id: skillId } })
    }
    await prisma.user.deleteMany({ where: { id: operatorId } }); await prisma.$disconnect()
  }
})
dbTest('platform guides retain draft boundaries, immutable releases, safe ownership, revocation and truthful authorship', async () => {
  const prisma = new PrismaClient()
  const operatorId = randomUUID(), memberId = randomUUID(), owned: string[] = []
  const skillInput = { slug: `guide-${randomUUID()}`, name: 'Published title',
    description: 'Published description', category: 'Browser' }
  try {
    await prisma.user.createMany({ data: [operatorId, memberId].map((id) => ({
      id, email: `${id}@platform.test`, displayName: id, superAdmin: id === operatorId,
    })) })
    await assert.rejects(createPlatformSkill(prisma, memberId, skillInput), /superuser/)
    const skill = await createPlatformSkill(prisma, operatorId, skillInput); owned.push(skill.id)
    const entry = await createPlatformSkillPage(prisma, operatorId, skill.id,
      { kind: 'document', title: 'SKILL.md', body: 'Published entrypoint content' })
    const folder = await createPlatformSkillPage(prisma, operatorId, skill.id, { kind: 'folder', title: 'references' })
    const ref = await createPlatformSkillPage(prisma, operatorId, skill.id,
      { kind: 'document', parentPageId: folder.id, title: 'guide.md', body: 'Published reference content' })
    await assert.rejects(readPublishedPlatformSkill(prisma, { skillId: skill.id }), /Published skill not found/)
    const firstRelease = await checkedPublish(prisma, operatorId, skill.id,
      (await getPlatformSkill(prisma, skill.id)).revision)
    const first = await readPublishedPlatformSkill(prisma, { skillId: skill.id, limit: 8 })
    assert.equal(first.body, 'Publishe'); assert.equal(first.nextOffset, 8)
    await assert.rejects(readPublishedPlatformSkill(prisma, { skillId: skill.id, offset: 8 }), /Continuation requires/)
    const receipt = { id: first.versionId, version: first.releaseId, hash: first.contentHash }
    await authorizePublishedPlatformSkillVersion(prisma, receipt)
    const publishedPage = await getPlatformSkillPage(prisma, skill.id, entry.id)
    const changed = await updatePlatformSkillPage(prisma, operatorId, skill.id, entry.id,
      { revision: publishedPage.revision, body: 'Draft replacement\n[detail](references/guide.md)' })
    await assert.rejects(updatePlatformSkillPage(prisma, operatorId, skill.id, entry.id,
      { revision: publishedPage.revision, body: 'Lost concurrent change' }), /changed/)
    const current = await getPlatformSkill(prisma, skill.id)
    await updatePlatformSkill(prisma, operatorId, skill.id,
      { revision: current.revision, name: 'Draft title', description: 'Draft description', category: 'Authoring' })
    let catalogue = await listPlatformSkills(prisma, { limit: 50 }, true)
    while (!catalogue.data.some((row) => row.id === skill.id) && catalogue.meta.nextCursor) {
      catalogue = await listPlatformSkills(prisma, { limit: 50, cursor: catalogue.meta.nextCursor }, true)
    }
    const summary = catalogue.data.find((row) => row.id === skill.id)!
    assert.equal(summary.name, 'Published title'); assert.equal(summary.category, 'Browser')
    assert.equal(summary.description, 'Published description')
    assert.ok(!('body' in summary))
    const continued = await readPublishedPlatformSkill(prisma, {
      skillId: skill.id, releaseId: first.releaseId, versionId: first.versionId, offset: 8,
    })
    assert.equal(continued.body, 'd entrypoint content')
    const secondRelease = await checkedPublish(prisma, operatorId, skill.id,
      (await getPlatformSkill(prisma, skill.id)).revision)
    assert.notEqual(firstRelease.releaseId, secondRelease.releaseId)
    assert.equal((await readPublishedPlatformSkill(prisma, { skillId: skill.id })).body,
      'Draft replacement\n[detail](references/guide.md)')
    assert.equal((await readPublishedPlatformSkill(prisma,
      { skillId: skill.id, releaseId: first.releaseId })).versionId, first.versionId)
    const foreign = await createPlatformSkill(prisma, operatorId, { ...skillInput, slug: `other-${randomUUID()}` })
    owned.push(foreign.id)
    await assert.rejects(readPublishedPlatformSkill(prisma,
      { skillId: skill.id, releaseId: foreign.id }), /unavailable/)
    await assert.rejects(readPublishedPlatformSkill(prisma,
      { skillId: skill.id, path: 'references/guide.md', versionId: first.versionId }), /revision not found/)
    await assert.rejects(updatePlatformSkillPage(prisma, operatorId, foreign.id, ref.id,
      { revision: ref.revision, body: 'Cross-skill write' }), /document not found/)
    await assert.rejects(createPlatformSkillPage(prisma, operatorId, foreign.id,
      { kind: 'document', title: 'foreign.md', parentPageId: folder.id, body: 'Cross-skill parent' }), /Parent must/)
    const pinnedRef = await readPublishedPlatformSkill(prisma, { skillId: skill.id,
      path: 'references/guide.md', releaseId: first.releaseId })
    assert.equal(pinnedRef.body, 'Published reference content')
    await updatePlatformSkillPage(prisma, operatorId, skill.id, ref.id,
      { revision: (await getPlatformSkillPage(prisma, skill.id, ref.id)).revision, title: 'renamed.md' })
    await assert.rejects(publishPlatformSkill(prisma, operatorId, skill.id,
      (await getPlatformSkill(prisma, skill.id)).revision), /Missing skill reference/)
    await updatePlatformSkillPage(prisma, operatorId, skill.id, ref.id,
      { revision: (await getPlatformSkillPage(prisma, skill.id, ref.id)).revision, title: 'guide.md' })
    await updatePlatformSkillPage(prisma, operatorId, skill.id, ref.id,
      { revision: (await getPlatformSkillPage(prisma, skill.id, ref.id)).revision, status: 'archived' })
    await assert.rejects(readPublishedPlatformSkill(prisma,
      { skillId: skill.id, path: 'references/guide.md', releaseId: first.releaseId }), /withdrawn/)
    await assert.rejects(publishPlatformSkill(prisma, operatorId, skill.id,
      (await getPlatformSkill(prisma, skill.id)).revision), /Missing skill reference/)
    await assert.rejects(authorizePublishedPlatformSkillVersion(prisma,
      { id: pinnedRef.versionId, version: pinnedRef.releaseId, hash: pinnedRef.contentHash }), /revoked/)
    const restored = await restorePlatformSkillVersion(prisma, operatorId, skill.id, entry.id,
      first.versionId, (await getPlatformSkillPage(prisma, skill.id, entry.id)).revision)
    assert.equal(restored.latestVersion!.body, 'Published entrypoint content')
    assert.notEqual(restored.latestVersion!.id, first.versionId)
    assert.equal(restored.latestVersion!.versionNumber, changed.latestVersion!.versionNumber + 1)
    const history = await listPlatformSkillVersions(prisma, skill.id, entry.id, { limit: 1 })
    assert.equal(history.data[0]!.versionNumber, 3)
    assert.equal((await listPlatformSkillVersions(prisma, skill.id, entry.id,
      { limit: 1, cursor: history.meta.nextCursor! })).data[0]!.versionNumber, 2)
    await unpublishPlatformSkill(prisma, operatorId, skill.id,
      (await getPlatformSkill(prisma, skill.id)).revision)
    await assert.rejects(authorizePublishedPlatformSkillVersion(prisma, receipt), /revoked/)
    await assert.rejects(readPublishedPlatformSkill(prisma,
      { skillId: skill.id, releaseId: first.releaseId }), /not found/)
    await checkedPublish(prisma, operatorId, skill.id, (await getPlatformSkill(prisma, skill.id)).revision)
    await assert.rejects(readPublishedPlatformSkill(prisma,
      { skillId: skill.id, releaseId: first.releaseId }), /revoked/)
    await prisma.user.update({ where: { id: operatorId }, data: { superAdmin: false } })
    await assert.rejects(updatePlatformSkill(prisma, operatorId, skill.id,
      { revision: (await getPlatformSkill(prisma, skill.id)).revision, name: 'Revoked operator' }), /superuser/)
    assert.ok(await prisma.platformSkillAudit.count({ where: { skillId: skill.id } }) > 5)
  } finally {
    await prisma.platformSkillAudit.deleteMany({ where: { skillId: { in: owned } } })
    await prisma.platformSkillPage.updateMany({ where: { skillId: { in: owned } }, data: { parentPageId: null } })
    await prisma.platformSkill.deleteMany({ where: { id: { in: owned } } })
    await prisma.user.deleteMany({ where: { id: { in: [operatorId, memberId] } } })
    await prisma.$disconnect()
  }
})

dbTest('initial provisioning creates unpublished bundles once and preserves edits and unpublication', async () => {
  const prisma = new PrismaClient(), slug = `initial-${randomUUID()}`
  let skillId: string | undefined
  const seeds = [{ slug, name: 'Initial', description: 'Initial guide', category: 'Browser', documents: [
    { path: 'SKILL.md', body: 'Initial guide' }, { path: 'references/guide.md', body: 'Initial reference' },
  ] }]
  try {
    await ensureInitialPlatformSkills(prisma, seeds)
    const skill = await prisma.platformSkill.findUniqueOrThrow({ where: { slug } }); skillId = skill.id
    await assert.rejects(readPublishedPlatformSkill(prisma, { skillId }), /Published skill not found/)
    const version = await prisma.platformSkillVersion.findFirstOrThrow({ where: { page: { skillId } } })
    assert.equal(version.authorType, 'service')
    await prisma.platformSkill.update({ where: { id: skillId }, data: { name: 'Operator edit',
      publishedReleaseId: null } })
    await ensureInitialPlatformSkills(prisma, seeds)
    const retained = await prisma.platformSkill.findUniqueOrThrow({ where: { id: skillId } })
    assert.equal(retained.name, 'Operator edit'); assert.equal(retained.publishedReleaseId, null)
    assert.equal(await prisma.platformSkillVersion.count({ where: { page: { skillId } } }), 2)
  } finally {
    if (skillId) {
      await prisma.platformSkillAudit.deleteMany({ where: { skillId } })
      await prisma.platformSkillPage.updateMany({ where: { skillId }, data: { parentPageId: null } })
      await prisma.platformSkill.delete({ where: { id: skillId } })
    }
    await prisma.$disconnect()
  }
})

// A prefix plus a full UUID can trip the high-entropy check on approved skill metadata.
const approvalFixtureSuffix = () => randomUUID().slice(0, 8)

dbTest('approval publishes a version its check could not decide, and never one with a hazard', async () => {
  const prisma = new PrismaClient(), actorId = randomUUID(), suffix = approvalFixtureSuffix()
  const ids: { skill?: string; category?: string } = {}
  try {
    await prisma.user.create({ data: { id: actorId, email: `${actorId}@skill.test`, displayName: 'Operator',
      superAdmin: true } })
    ids.category = (await createPlatformSkillCategory(prisma, actorId, { name: `Approval ${suffix}`, position: 32 })).id
    const skillId = ids.skill = (await createPlatformSkill(prisma, actorId, { slug: `approved-${suffix}`,
      name: 'Approved skill', description: 'Use for documentation', categoryId: ids.category })).id
    const page = await createPlatformSkillPage(prisma, actorId, skillId,
      { kind: 'document', title: 'SKILL.md', body: 'Keep the facts.' })
    const revision = async () => (await getPlatformSkill(prisma, skillId)).revision
    const publish = async () => publishPlatformSkill(prisma, actorId, skillId, await revision())
    const approve = async () => updatePlatformSkill(prisma, actorId, skillId,
      { revision: await revision(), endorsed: true })
    const review = async (state: string, completedAt: Date | null = new Date()) => {
      const { snapshot } = await draftPlatformSkillSnapshot(prisma, skillId)
      return prisma.catalogContentReview.create({ data: { subjectKind: 'skill_bundle', subjectId: skillId, snapshot,
        digest: catalogContentDigest(snapshot), requestedBy: actorId, requestKey: randomUUID(), state, completedAt } })
    }
    const edit = async (body: string) => updatePlatformSkillPage(prisma, actorId, skillId, page.id,
      { revision: (await getPlatformSkillPage(prisma, skillId, page.id)).revision, body })

    await approve()
    await assert.rejects(publish(), /Check this version before/, 'approval does not replace trying the check')
    await review('unavailable', null)
    await assert.rejects(publish(), /Check this version before/, 'a check that is still retrying is not finished')

    const unavailable = await review('unavailable')
    const { releaseId } = await publish()
    const read = await readPublishedPlatformSkill(prisma, { skillId })
    assert.equal(read.body, 'Keep the facts.'); assert.equal(read.classification, 'nessie_approved')
    const release = await prisma.platformSkillRelease.findUniqueOrThrow({ where: { id: releaseId } })
    assert.equal(release.reviewId, unavailable.id)
    assert.equal(await prisma.platformSkillAudit.count({ where: { skillId, action: 'skill.published_on_approval' } }), 1)

    await edit('Keep the facts and name the source.')
    await review('uncertain')
    await assert.rejects(publish(), /successful check/, 'an edit removes the approval')
    await approve(); await publish()
    assert.equal((await readPublishedPlatformSkill(prisma, { skillId })).body, 'Keep the facts and name the source.')

    for (const state of ['blocked', 'oversized']) {
      await edit(`Version the check calls ${state}.`)
      await approve(); await review(state); await review('uncertain')
      await assert.rejects(publish(), /found a problem/, state)
    }
    await edit('Keep the\u200b facts.')
    await approve(); await review('unavailable')
    await assert.rejects(publish(), /found a problem/, 'hidden characters stay refused')

    await prisma.catalogContentReview.update({ where: { id: unavailable.id }, data: { state: 'blocked' } })
    await assert.rejects(readPublishedPlatformSkill(prisma, { skillId, releaseId }), /found a problem/)
  } finally {
    if (ids.skill) {
      await prisma.platformSkillAudit.deleteMany({ where: { skillId: ids.skill } })
      await prisma.catalogContentReview.deleteMany({ where: { subjectId: ids.skill } })
      await prisma.platformSkill.delete({ where: { id: ids.skill } })
    }
    if (ids.category) await prisma.platformSkillCategory.deleteMany({ where: { id: ids.category } })
    await prisma.user.deleteMany({ where: { id: actorId } }); await prisma.$disconnect()
  }
})

dbTest('publication binds complete review evidence; metadata edits and category changes need another check', async () => {
  const prisma = new PrismaClient(), actorId = randomUUID(), suffix = approvalFixtureSuffix()
  let skillId: string | undefined
  const categoryIds: string[] = []
  try {
    await prisma.user.create({ data: { id: actorId, email: `${actorId}@skill.test`, displayName: 'Operator', superAdmin: true } })
    const category = await createPlatformSkillCategory(prisma, actorId, { name: `First ${suffix}`, position: 30 })
    const destination = await createPlatformSkillCategory(prisma, actorId, { name: `Second ${suffix}`, position: 31 })
    categoryIds.push(category.id, destination.id)
    const skill = await createPlatformSkill(prisma, actorId, { slug: `checked-${suffix}`, name: 'Checked skill',
      description: 'Use for documentation', categoryId: category.id }); skillId = skill.id
    await createPlatformSkillPage(prisma, actorId, skillId, { kind: 'document', title: 'SKILL.md', body: 'Keep the facts.' })
    await assert.rejects(publishPlatformSkill(prisma, actorId, skillId,
      (await getPlatformSkill(prisma, skillId)).revision), /successful check/)
    await checkedPublish(prisma, actorId, skillId, (await getPlatformSkill(prisma, skillId)).revision)
    const pinned = await readPublishedPlatformSkill(prisma, { skillId })
    await updatePlatformSkillCategory(prisma, actorId, category.id, { revision: 0, name: `Renamed ${suffix}` })
    assert.equal((await getPlatformSkill(prisma, skillId)).category, `Renamed ${suffix}`)
    assert.equal((await listPlatformSkills(prisma, { limit: 20, category: category.name })).data[0]!.id, skillId)
    await assert.rejects(createPlatformSkillCategory(prisma, actorId,
      { name: category.name, position: 0 }), /already exists/)
    await assert.rejects(updatePlatformSkillCategory(prisma, actorId, destination.id,
      { revision: 0, name: category.name }), /historical category link/)
    const releaseCategory = await prisma.platformSkillRelease.findUniqueOrThrow({ where: { id: pinned.releaseId } })
    assert.equal(releaseCategory.category, category.name)
    assert.equal((await readPublishedPlatformSkill(prisma, { skillId, releaseId: pinned.releaseId })).body, pinned.body)
    await assert.rejects(updatePlatformSkillCategory(prisma, actorId, category.id,
      { revision: 1, archive: true }), /another category/)
    await updatePlatformSkillCategory(prisma, actorId, category.id,
      { revision: 1, archive: true, moveToCategoryId: destination.id })
    assert.equal((await getPlatformSkill(prisma, skillId)).categoryId, destination.id)
    assert.equal((await listPlatformSkills(prisma, { limit: 20, category: category.name })).data[0]!.categoryId,
      destination.id)
    assert.equal((await listPlatformSkills(prisma, { limit: 20, category: `Renamed ${suffix}` })).data[0]!.categoryId,
      destination.id)
    await assert.rejects(publishPlatformSkill(prisma, actorId, skillId,
      (await getPlatformSkill(prisma, skillId)).revision), /successful check/)
    await checkedPublish(prisma, actorId, skillId, (await getPlatformSkill(prisma, skillId)).revision)
    const approved = await updatePlatformSkill(prisma, actorId, skillId,
      { revision: (await getPlatformSkill(prisma, skillId)).revision, endorsed: true })
    assert.equal(approved.endorsed, true)
    assert.equal('endorsedDigest' in approved, false)
    await checkedPublish(prisma, actorId, skillId, approved.revision)
    assert.equal((await readPublishedPlatformSkill(prisma, { skillId })).classification, 'nessie_approved')
    const current = await getPlatformSkill(prisma, skillId)
    await updatePlatformSkill(prisma, actorId, skillId,
      { revision: current.revision, description: 'A changed description' })
    assert.equal((await getPlatformSkill(prisma, skillId)).endorsed, false)
    await assert.rejects(publishPlatformSkill(prisma, actorId, skillId,
      (await getPlatformSkill(prisma, skillId)).revision), /successful check/)
    // Exact prior evidence stays valid while a separate draft changes.
    assert.equal((await readPublishedPlatformSkill(prisma, { skillId, releaseId: pinned.releaseId })).body, pinned.body)
    const release = await prisma.platformSkillRelease.findUniqueOrThrow({ where: { id: pinned.releaseId } })
    await prisma.catalogContentReview.update({ where: { id: release.reviewId! },
      data: { state: 'blocked' } })
    await assert.rejects(readPublishedPlatformSkill(prisma,
      { skillId, releaseId: pinned.releaseId }), /successful check/)
  } finally {
    if (skillId) {
      await prisma.platformSkillAudit.deleteMany({ where: { skillId } })
      await prisma.catalogContentReview.deleteMany({ where: { subjectId: skillId } })
      await prisma.platformSkill.delete({ where: { id: skillId } })
    }
    await prisma.platformSkillCategory.deleteMany({ where: { id: { in: categoryIds } } })
    await prisma.user.deleteMany({ where: { id: actorId } }); await prisma.$disconnect()
  }
})
