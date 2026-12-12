import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { formatPlatformSkillCatalogue, platformSkillCatalogueDiscovery, platformSkillCatalogueEntry,
  platformSkillCatalogueMetadataHash, type PlatformSkillCatalogueEntry } from '../src/platform-skill-catalogue.js'
import { authorizePublishedPlatformSkillMetadata, listPlatformSkills,
  readPublishedPlatformSkill } from '../src/platform-skill-read.js'

const entries = (count: number): PlatformSkillCatalogueEntry[] => Array.from({ length: count }, (_, index) => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, slug: `guide-${index}`,
  name: 'Exact release', description: '\u0000'.repeat(600), category: 'Browser', releaseId: randomUUID(),
}))

test('metadata formatting whitelists fields and preserves every entry across the complete JSON budget', () => {
  const rows = entries(21), seen: string[] = []
  let cursor: string | undefined
  do {
    const data = rows.filter(row => !cursor || row.id > cursor), hasMore = false
    const page = formatPlatformSkillCatalogue({ data: data.map(row => ({ ...row, body: 'Private body',
      source: { license: 'Private provenance' }, classification: 'checked' })),
    meta: { hasMore, nextCursor: null, prevCursor: null,
      discovery: platformSkillCatalogueDiscovery({ returned: data.length, scanned: data.length, hasMore }),
    } }, { cursor })
    assert.ok(JSON.stringify(page).length <= 28_000)
    assert.doesNotMatch(JSON.stringify(page), /Private body|Private provenance|classification|source/)
    assert.deepEqual(Object.keys(page.data[0]!).sort(), ['category', 'description', 'id', 'name', 'releaseId', 'slug'])
    assert.equal(page.meta.discovery.returned, page.data.length)
    if (page.meta.hasMore) {
      assert.equal(page.meta.nextCursor, page.data.at(-1)!.id)
      assert.equal(page.meta.discovery.budgetTruncated, true)
      assert.equal(page.meta.discovery.exhausted, false)
    }
    seen.push(...page.data.map(row => row.id))
    cursor = page.meta.hasMore ? page.meta.nextCursor! : undefined
  } while (cursor)
  assert.deepEqual(seen, rows.map(row => row.id))
  assert.equal(platformSkillCatalogueEntry(rows[0]!).description, rows[0]!.description)
})

test('a tiny prompt index preserves the input cursor and distinguishes truncation from empty discovery', () => {
  const data = entries(1), cursor = randomUUID()
  const page = { data, meta: { hasMore: false, nextCursor: null, prevCursor: null,
    discovery: platformSkillCatalogueDiscovery({ returned: 1, scanned: 1, hasMore: false }) } }
  const empty = formatPlatformSkillCatalogue(page, { maxCharacters: 500, cursor })
  assert.equal(empty.data.length, 0)
  assert.equal(empty.meta.nextCursor, cursor)
  assert.equal(empty.meta.hasMore, true)
  assert.equal(empty.meta.discovery.budgetTruncated, true)
  assert.equal(empty.meta.discovery.recovery, null)
  assert.equal(empty.meta.discovery.exhausted, false)
  assert.ok(JSON.stringify(empty).length <= 500)
  const initial = formatPlatformSkillCatalogue(page, { maxCharacters: 500 })
  assert.equal(initial.meta.nextCursor, null)
  assert.throws(() => formatPlatformSkillCatalogue(page, { maxCharacters: 1 }), /metadata exceeds/)
  assert.throws(() => formatPlatformSkillCatalogue(page, { maxCharacters: -1 }), /Invalid/)
  assert.equal(page.data.length, 1)
  assert.equal(page.meta.discovery.budgetTruncated, false)
})

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('literal discovery searches only pinned release metadata and recovers within category and admitted IDs', async () => {
  const prisma = new PrismaClient(), categoryId = randomUUID(), otherCategoryId = randomUUID()
  const ids = Array.from({ length: 5 }, (_, index) =>
    `fe00000${index}-0000-4000-8000-${randomUUID().slice(-12)}`)
  const frozen: Record<string, string> = {}
  try {
    await prisma.platformSkillCategory.createMany({ data: [categoryId, otherCategoryId].map(id => ({
      id, slug: `catalogue-${id}`, name: `Catalogue ${id}`,
    })) })
    for (const [index, id] of ids.entries()) {
      const name = index === 0 ? 'Browser navigation' : 'Customer help', body = `Frozen body ${index}`
      await prisma.platformSkill.create({ data: { id, slug: `catalogue-${id}`, name: 'Draft metadata',
        description: 'Draft instructions', categoryId: index === 3 ? otherCategoryId : categoryId } })
      const versionId = randomUUID()
      const page = await prisma.platformSkillPage.create({ data: { skillId: id, kind: 'document',
        title: 'SKILL.md', path: 'SKILL.md', status: 'published',
        versions: [{ id: versionId, versionNumber: 1, body, authorId: 'catalogue-fixture',
          authorType: 'service', changeComment: null, createdAt: new Date().toISOString() }] } })
      const version = { id: versionId }
      const release = await prisma.platformSkillRelease.create({ data: { skillId: id, name,
        description: 'Use this guide for support desk setup.', category: 'Frozen category',
        documents: { 'SKILL.md': { pageId: page.id, versionId: version.id } } } })
      frozen[id] = release.id
      const latest = await prisma.platformSkillRelease.create({ data: { skillId: id,
        name: index === 0 ? 'Current-only phrase' : 'Replacement guide', description: 'New metadata',
        category: 'New category', documents: { 'SKILL.md': { pageId: page.id, versionId: version.id } } } })
      await prisma.platformSkill.update({ where: { id }, data: { publishedReleaseId: latest.id } })
    }
    const allowedIds = [ids[0]!, ids[1]!, ids[3]!]
    const options = { limit: 1, categoryId, allowedIds, releasesBySkill: frozen }
    const first = await listPlatformSkills(prisma, { ...options, query: 'customer help' }, true)
    assert.deepEqual(first.data, [])
    assert.equal(first.meta.hasMore, true)
    assert.equal(first.meta.nextCursor, ids[0])
    assert.deepEqual(first.meta.discovery, { mode: 'literal_substring', query: 'customer help',
      returned: 0, scanned: 1, exhausted: false, budgetTruncated: false,
      recovery: { query: null, cursor: null, categoryId } })
    const next = await listPlatformSkills(prisma,
      { ...options, query: 'customer help', cursor: first.meta.nextCursor! }, true)
    assert.deepEqual(next.data.map(row => row.id), [ids[1]])
    assert.equal(next.meta.discovery.exhausted, true)
    assert.equal(next.data[0]!.name, 'Customer help')
    assert.equal(next.data[0]!.category, 'Frozen category')
    assert.equal(next.data[0]!.releaseId, frozen[ids[1]!])
    const receipt = { id: ids[1]!, version: next.data[0]!.releaseId,
      hash: platformSkillCatalogueMetadataHash(next.data[0]!) }
    await authorizePublishedPlatformSkillMetadata(prisma, receipt)
    assert.notEqual(receipt.hash, platformSkillCatalogueMetadataHash({ ...next.data[0]!,
      description: 'Different release guidance' }))
    await assert.rejects(authorizePublishedPlatformSkillMetadata(prisma, { ...receipt, hash: 'changed' }), /changed/)
    await assert.rejects(authorizePublishedPlatformSkillMetadata(prisma,
      { ...receipt, version: frozen[ids[0]!]! }), /revoked/)
    assert.equal((await readPublishedPlatformSkill(prisma,
      { skillId: ids[1], releaseId: next.data[0]!.releaseId })).body, 'Frozen body 1')
    const unrelatedRelease = await listPlatformSkills(prisma,
      { ...options, limit: 20, query: 'current-only phrase' }, true)
    assert.deepEqual(unrelatedRelease.data, [])
    assert.equal(unrelatedRelease.meta.discovery.exhausted, true)
    const currentOnly = await listPlatformSkills(prisma,
      { categoryId, allowedIds, limit: 20, query: 'current-only phrase' }, true)
    assert.deepEqual(currentOnly.data.map(row => row.id), [ids[0]])
    assert.deepEqual((await listPlatformSkills(prisma,
      { categoryId, allowedIds, limit: 20, query: 'browser navigation' }, true)).data, [])
    for (const query of ['help me put together a simple support desk flow', 'Poraď mi s podporou zákazníků',
      'ayudame con el soporte', 'hlep me setup supprot']) {
      const narrow = await listPlatformSkills(prisma, { ...options, limit: 20, query }, true)
      assert.deepEqual(narrow.data, [])
      assert.deepEqual(narrow.meta.discovery.recovery, { query: null, cursor: null, categoryId })
      const browse = await listPlatformSkills(prisma, { ...options, limit: 20 }, true)
      assert.deepEqual(browse.data.map(row => row.id), ids.slice(0, 2))
      assert.equal(browse.meta.discovery.mode, 'browse')
      assert.ok(browse.data.every(row => !('body' in row)))
    }
    const noFrozenBinding = await listPlatformSkills(prisma,
      { ...options, allowedIds: [ids[4]!], limit: 20, releasesBySkill: {} }, true)
    assert.deepEqual(noFrozenBinding.data, [])
    assert.deepEqual((await listPlatformSkills(prisma, { ...options, allowedIds: [ids[4]!], limit: 20,
      releasesBySkill: { [ids[0]!]: frozen[ids[0]!]! } }, true)).data, [])
    await prisma.platformSkillRelease.update({ where: { id: frozen[ids[0]!]! }, data: { revokedAt: new Date() } })
    const withdrawn = await listPlatformSkills(prisma, { ...options, limit: 20 }, true)
    assert.deepEqual(withdrawn.data.map(row => row.id), [ids[1]])
    // Exact prior metadata remains valid through a new publication, but review invalidation still removes it.
    await prisma.platformSkillRelease.update({ where: { id: receipt.version }, data: { reviewId: randomUUID() } })
    await assert.rejects(authorizePublishedPlatformSkillMetadata(prisma, receipt), /successful check/)
    assert.deepEqual((await listPlatformSkills(prisma, { ...options, limit: 20 }, true)).data, [])
    await prisma.platformSkillRelease.update({ where: { id: receipt.version }, data: { reviewId: null } })
    await prisma.platformSkill.update({ where: { id: ids[1]! }, data: { publishedReleaseId: null } })
    assert.deepEqual((await listPlatformSkills(prisma, { ...options, limit: 20 }, true)).data, [])
    await assert.rejects(authorizePublishedPlatformSkillMetadata(prisma, receipt), /revoked/)
  } finally {
    await prisma.platformSkill.deleteMany({ where: { id: { in: ids } } })
    await prisma.platformSkillCategory.deleteMany({ where: { id: { in: [categoryId, otherCategoryId] } } })
    await prisma.$disconnect()
  }
})
