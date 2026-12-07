import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import type { DisclosureViewer } from '@nessie/runtime'
import { createNativeKnowledgeProvider } from '../src/native-provider.js'
import { filterReadableKnowledgePages, readableKnowledgePage } from '../src/readable-page.js'
import { listNativePageSummaries } from '../src/native-page-summaries.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('Finder summaries batch every historical source proof, preserve safe captions, and omit bodies', async (t) => {
  const statements: string[] = []
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  let finishMarker: (() => void) | undefined
  prisma.$on('query', event => {
    if (event.query.includes('AS menu_loading_marker')) finishMarker?.()
    else statements.push(event.query)
  })
  const drainQueries = async () => {
    const logged = new Promise<void>(resolve => { finishMarker = resolve })
    await prisma.$queryRaw(Prisma.sql`SELECT 1 AS menu_loading_marker`)
    await logged
    finishMarker = undefined
  }
  const organization = await prisma.organization.create({ data: { name: `summaries-${randomUUID()}` } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Summary fixture' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Summary team' } })
  const space = await prisma.knowledgeSpace.create({ data: {
    organizationId: organization.id, projectId: project.id, name: 'Documents', createdBy: 'fixture',
  } })
  const channel = await prisma.channel.create({ data: {
    label: 'Private source', slug: `summaries-${randomUUID()}`, teamId: team.id,
    organizationId: organization.id, projectId: project.id, visibility: 'private',
  } })
  const privateScope = channel.id
  const reader: DisclosureViewer = { kind: 'user', userId: randomUUID(), scopes: [] }
  const author: DisclosureViewer = { ...reader, scopes: [{ scopeType: 'channel', scopeId: privateScope }] }
  const body = `<p>Large public text ${'x'.repeat(32_768)}</p>`
  const pages: string[] = []
  const create = async (title: string, parentPageId: string | null = null, kind: 'document' | 'folder' = 'document') => {
    const row = await prisma.knowledgePage.create({ data: {
      organizationId: organization.id, projectId: project.id, spaceId: space.id, title,
      createdBy: 'fixture', parentPageId, kind,
    } })
    pages.push(row.id)
    return row
  }
  const revision = async (pageId: string, versionNumber: number, privateSource = false, text = body) =>
    prisma.knowledgePageVersion.create({ data: {
      pageId, versionNumber, body: text, authorType: 'user', authorId: 'fixture',
      changeComment: 'A comment must never enter a listing',
      ...(privateSource ? { basisScopes: { create: {
        organizationId: organization.id, scopeId: privateScope, scopeType: 'channel',
      } } } : {}),
    } })
  const folder = await create('Folder', null, 'folder')
  const publicIds = Array.from({ length: 24 }, () => randomUUID())
  await prisma.knowledgePage.createMany({ data: publicIds.map((id, index) => ({
    id, organizationId: organization.id, projectId: project.id, spaceId: space.id,
    title: `Public ${String(index).padStart(2, '0')}`, createdBy: 'fixture', parentPageId: folder.id,
  })) })
  await prisma.knowledgePageVersion.createMany({ data: publicIds.flatMap(pageId =>
    Array.from({ length: 8 }, (_, index) => ({
      pageId, versionNumber: index + 1, body, authorType: 'user' as const, authorId: 'fixture',
      changeComment: 'A comment must never enter a listing',
    }))) })
  pages.push(...publicIds)
  const hidden = await create('Secret draft name', folder.id)
  await revision(hidden.id, 1, true)
  const captioned = await create('Private pending title', folder.id)
  const publication = await revision(captioned.id, 1, false, '<p>Safe published caption</p><p>Only published bytes</p>')
  await revision(captioned.id, 2, true, '<p>Secret draft bytes</p>')
  await prisma.knowledgePage.update({ where: { id: captioned.id }, data: {
    publishedVersionId: publication.id, status: 'published', summary: 'Private summary', labels: { create: {
      organizationId: organization.id, name: 'private', normalizedName: 'private',
    } },
  } })
  const olderPrivate = await create('Historical private metadata')
  const historical = await revision(olderPrivate.id, 1)
  await prisma.knowledgePageVersionDisclosureSource.create({ data: {
    versionId: historical.id, organizationId: organization.id, sourceChannelId: channel.id,
  } })
  await revision(olderPrivate.id, 2, false)
  const link = await prisma.documentPublicLink.create({ data: { token: randomUUID(),
    organizationId: organization.id, teamId: team.id, pageId: captioned.id, createdById: privateScope } })

  const provider = createNativeKnowledgeProvider(prisma)
  const legacyProvider = { ...provider, pageIdsWithUnreadableVersions: undefined }
  const input = { organizationId: organization.id, spaceId: space.id, disclosureViewer: reader }
  await drainQueries()
  statements.length = 0
  const started = performance.now()
  const baseline = await provider.listPages(input)
  await drainQueries()
  const baselineListingQueries = statements.length
  const before = (await Promise.all(baseline.map(page => readableKnowledgePage(legacyProvider, page, reader))))
    .filter(page => page !== null)
  const baselineMs = performance.now() - started
  await drainQueries()
  const beforeQueries = statements.length
  statements.length = 0
  const afterStart = performance.now()
  const listed = await provider.listPageSummaries(input)
  const afterMs = performance.now() - afterStart
  await drainQueries()
  const afterQueries = statements.length
  assert.deepEqual(listed.map(page => page.id).sort(), before.map(page => page.id).sort())
  assert.equal(listed.some(page => page.id === hidden.id || page.id === olderPrivate.id), false)
  assert.equal(listed.find(page => page.id === folder.id)?.childPageIds.includes(hidden.id), false)
  const safe = listed.find(page => page.id === captioned.id)
  assert.equal(safe?.title, 'Safe published caption')
  assert.equal(safe?.publishedReadOnly, true)
  assert.equal(safe?.sharedByLink, true)
  assert.equal(listed.find(page => page.id === folder.id)?.sharedByLink, false)
  const publicLinkQueries = statements.filter(sql => sql.includes('"document_public_links"'))
  assert.equal(publicLinkQueries.length, 1, 'the Finder reads all link flags in the page query')
  assert.ok(publicLinkQueries[0]?.includes('"knowledge_pages"'))
  assert.equal(safe?.summary, null)
  assert.deepEqual(safe?.labels, [])
  assert.equal(safe?.parentPageId, null, 'private draft placement is not a published caption')
  for (const page of listed) {
    for (const version of [page.latestVersion, page.publishedVersion]) {
      if (!version) continue
      assert.equal(version.body, null)
      assert.equal(version.bodyRef, null)
      assert.equal(version.changeComment, null)
    }
  }
  assert.equal(statements.filter(sql => sql.includes('"body"')).length, 1,
    'only the exceptional published-caption batch selects body; historical proofs do not')
  assert.ok(afterQueries < beforeQueries, `${afterQueries} batched queries should replace ${beforeQueries} reads`)
  assert.ok(afterQueries <= 20, 'the listing has a fixed query budget rather than per-page history reads')
  t.diagnostic(JSON.stringify({ pages: pages.length, revisions: 197,
    before: { ms: baselineMs, queries: beforeQueries, bytes: JSON.stringify(before).length },
    after: { ms: afterMs, queries: afterQueries, bytes: JSON.stringify(listed).length },
    captionBodyRows: 1, captionBodyBytes: Buffer.byteLength(publication.body ?? ''),
  }))

  statements.length = 0
  const projected = await filterReadableKnowledgePages(provider, baseline, reader, true)
  const strict = await filterReadableKnowledgePages(provider, baseline, reader, false)
  await drainQueries()
  assert.deepEqual(projected, before, 'full HTTP trees retain exactly the previous published projection')
  assert.deepEqual(strict, before.filter(page => !page.publishedReadOnly),
    'MCP lists require every retained source and omit published-only captions')
  assert.equal(statements.length, 2, 'each full-tree disclosure mode runs one history proof')
  assert.ok(statements.every(sql => !sql.includes('"body"') && sql.includes('source_channel_id')))
  t.diagnostic(JSON.stringify({ fullTreeHistoryQueries: { before: beforeQueries - baselineListingQueries, after: 1 } }))
  assert.deepEqual(await filterReadableKnowledgePages(provider, baseline, author, false), baseline)
  assert.deepEqual(await filterReadableKnowledgePages(provider, baseline, { kind: 'denied' }, false), [])

  const complete = await provider.listPageSummaries({ ...input, disclosureViewer: author })
  assert.equal(complete.length, pages.length, 'a source-entitled viewer retains every row')
  const latest = await listNativePageSummaries(prisma, { organizationId: organization.id,
    pageIds: [hidden.id, captioned.id, olderPrivate.id], disclosureViewer: reader,
    publishedProjection: false, includeRowFacts: false })
  assert.deepEqual(latest, [], 'Latest never promotes a hidden unversioned title')
  assert.deepEqual(await provider.listPageSummaries({ ...input,
    disclosureViewer: { kind: 'denied' } }), [])
  const full = await provider.getPage(organization.id, captioned.id)
  assert.equal(full?.latestVersion?.body, '<p>Secret draft bytes</p>', 'the detail reader remains full fidelity')
  assert.equal(full?.sharedByLink, true)
  await prisma.documentPublicLink.update({ where: { id: link.id }, data: { revokedAt: new Date() } })
  assert.equal((await provider.getPage(organization.id, captioned.id))?.sharedByLink, false)
  const [revokedSummary] = await listNativePageSummaries(prisma, { organizationId: organization.id,
    pageIds: [captioned.id], disclosureViewer: reader })
  assert.equal(revokedSummary?.sharedByLink, false)

  // A larger space keeps every entitled row; the metadata projection is not a
  // silent row cap, and its query count does not grow by one history per page.
  const extraIds = Array.from({ length: 256 }, () => randomUUID())
  await prisma.knowledgePage.createMany({ data: extraIds.map((id, index) => ({
    id, organizationId: organization.id, projectId: project.id, spaceId: space.id,
    title: `Large set ${index}`, createdBy: 'fixture',
  })) })
  await prisma.knowledgePageVersion.createMany({ data: extraIds.map(pageId => ({
    pageId, versionNumber: 1, body: '<p>Additional text</p>'.repeat(256),
    authorType: 'user' as const, authorId: 'fixture',
  })) })
  await drainQueries()
  statements.length = 0
  const largeBeforeStart = performance.now()
  const largeBeforePages = await provider.listPages(input)
  const largeBefore = await Promise.all(largeBeforePages.map(page =>
    readableKnowledgePage(legacyProvider, page, author)))
  const largeBeforeMs = performance.now() - largeBeforeStart
  await drainQueries()
  const largeBeforeQueries = statements.length
  statements.length = 0
  const largeAfterStart = performance.now()
  const largeAfter = await provider.listPageSummaries({ ...input, disclosureViewer: author })
  const largeAfterMs = performance.now() - largeAfterStart
  await drainQueries()
  assert.equal(largeAfter.length, pages.length + extraIds.length)
  assert.deepEqual(largeAfter.map(page => page.id).sort(), largeBefore.map(page => page?.id).sort())
  assert.equal(statements.filter(sql => sql.includes('"body"')).length, 0,
    'a source-entitled large space never selects version bodies')
  assert.ok(statements.length < largeBeforeQueries)
  assert.ok(statements.length <= afterQueries, 'adding 256 pages does not grow the authority query count')
  t.diagnostic(JSON.stringify({ largeSpacePages: largeAfter.length,
    before: { ms: largeBeforeMs, queries: largeBeforeQueries },
    after: { ms: largeAfterMs, queries: statements.length }, captionBodyRows: 0,
  }))
})
