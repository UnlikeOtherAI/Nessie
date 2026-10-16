import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { DisclosureViewer } from '@nessie/runtime'
import { createNativeKnowledgeProvider } from '../src/native-provider.js'
import { createDirectoryMeasurement } from './support/directory-measurement.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

// These literal expected outcomes were reviewed against the immutable
// 95fa0a3860ed4042a13acb3bb8db8541eb920fee readable-page,
// version-disclosure-access and published-page-projection algorithms. They do
// not call the candidate projection to decide the expected result. This is a
// bounded behavior oracle, not execution of the complete historical product.
dbTest('summary captions preserve historical-source denial and only select the qualified published text', async t => {
  const meter = createDirectoryMeasurement()
  const { prisma } = meter
  const organizationId = randomUUID()
  const userId = randomUUID()
  t.after(async () => {
    try {
      await prisma.$transaction([
        prisma.organization.deleteMany({ where: { id: organizationId } }),
        prisma.user.deleteMany({ where: { id: userId } }),
      ])
    } finally { await meter.disconnect() }
  })
  const organization = await prisma.organization.create({ data: {
    id: organizationId, name: `caption-oracle-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { id: userId,
    email: `${randomUUID()}@example.test`, displayName: 'Source author' } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Caption project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Source team' } })
  const channel = await prisma.channel.create({ data: { organizationId: organization.id,
    projectId: project.id, teamId: team.id, label: 'private-source',
    slug: `private-source-${randomUUID().slice(0, 8)}`, visibility: 'private' } })
  const space = await prisma.knowledgeSpace.create({ data: { organizationId: organization.id,
    projectId: project.id, name: 'Caption cases', createdBy: user.id } })
  const reader: DisclosureViewer = { kind: 'user', userId: user.id, scopes: [] }
  const entitled: DisclosureViewer = { ...reader, scopes: [{ scopeType: 'channel', scopeId: channel.id }] }
  const pages: Array<{ id: string; title: string }> = []
  const create = async (title: string, kind: 'folder' | 'document' | 'file' = 'document') => {
    const page = await prisma.knowledgePage.create({ data: { organizationId: organization.id,
      projectId: project.id, spaceId: space.id, title, kind, createdBy: user.id,
      summary: 'Unversioned private summary', metadata: { privateDraft: true }, position: pages.length,
    } })
    pages.push(page)
    return page
  }
  const revise = async (pageId: string, versionNumber: number, body: string,
    restriction: 'none' | 'basis' | 'known-source' | 'unknown-source' = 'none') =>
    prisma.knowledgePageVersion.create({ data: { pageId, versionNumber, body,
      authorType: 'user', authorId: user.id, changeComment: 'Hidden revision comment',
      ...(restriction === 'basis' ? { basisScopes: { create: { organizationId: organization.id,
        scopeType: 'channel', scopeId: channel.id } } } : {}),
      ...(['known-source', 'unknown-source'].includes(restriction) ? { disclosureSources: { create: {
        organizationId: organization.id, sourceChannelId: channel.id,
        sourceAuthorUserId: restriction === 'known-source' ? user.id : null,
      } } } : {}),
    } })
  const publish = async (pageId: string, versionId: string) => prisma.knowledgePage.update({
    where: { id: pageId }, data: { status: 'published', publishedVersionId: versionId } })

  const folder = await create('Folder', 'folder')
  const ordinary = await create('Ordinary title')
  await revise(ordinary.id, 1, '<p>Ordinary body</p>')
  const deniedDraft = await create('Hidden draft-only title')
  await revise(deniedDraft.id, 1, '<p>Hidden draft</p>', 'basis')
  const hiddenNewDraft = await create('Hidden newer metadata')
  const first = await revise(hiddenNewDraft.id, 1, '<p>Published <b>heading</b> &amp; text</p><p>Remaining content</p>')
  await revise(hiddenNewDraft.id, 2, '<p>Never caption from this newer draft</p>', 'basis')
  await publish(hiddenNewDraft.id, first.id)
  await prisma.knowledgePage.update({ where: { id: hiddenNewDraft.id }, data: {
    parentPageId: folder.id, labels: { create: { organizationId: organization.id,
      name: 'Private label', normalizedName: 'private label' } },
  } })
  const olderPrivate = await create('Hidden older-source metadata')
  await revise(olderPrivate.id, 1, '<p>Private ancestor</p>', 'basis')
  const second = await revise(olderPrivate.id, 2, `<p>${'Ž'.repeat(140)}</p>`)
  await publish(olderPrivate.id, second.id)
  const knownSource = await create('Hidden known-source metadata')
  await revise(knownSource.id, 1, '<p>Known source</p>', 'known-source')
  await revise(knownSource.id, 2, '<p>Public latest does not erase retained source</p>')
  const unknownSource = await create('Hidden unknown-source metadata')
  await revise(unknownSource.id, 1, '<p>Unknown source</p>', 'unknown-source')
  await revise(unknownSource.id, 2, '<p>Later public revision</p>')
  const restrictedPublication = await create('Hidden restricted publication title')
  const privatePublished = await revise(restrictedPublication.id, 1, '<p>Restricted published bytes</p>', 'basis')
  await publish(restrictedPublication.id, privatePublished.id)
  const file = await create('Hidden file name', 'file')
  const filePublished = await revise(file.id, 1, '<p>Extracted file text</p>')
  await revise(file.id, 2, '<p>Restricted extracted draft</p>', 'basis')
  await publish(file.id, filePublished.id)

  const provider = createNativeKnowledgeProvider(prisma)
  const input = { organizationId: organization.id, spaceId: space.id, disclosureViewer: reader }
  const { value, measurement } = await meter.measure(() => provider.listPageSummaries(input))
  assert.deepEqual(new Set(value.map(page => page.id)),
    new Set([folder.id, ordinary.id, hiddenNewDraft.id, olderPrivate.id]))
  assert.deepEqual(measurement.bodyReads.map(read => read.id).sort(), [first.id, second.id].sort(),
    'only two qualifying published versions are materialized; denied publications and all drafts remain absent')
  assert.equal(measurement.bodyReads.reduce((sum, read) => sum + read.bytes, 0),
    Buffer.byteLength(first.body ?? '') + Buffer.byteLength(second.body ?? ''))
  const expectedCaptions = new Map([[hiddenNewDraft.id, 'Published heading & text'], [olderPrivate.id, 'Ž'.repeat(120)]])
  for (const [id, caption] of expectedCaptions) {
    const page = value.find(candidate => candidate.id === id)
    assert.ok(page)
    assert.equal(page.title, caption)
    assert.equal(page.publishedReadOnly, true)
    assert.equal(page.summary, null)
    assert.equal(page.metadata, null)
    assert.equal(page.parentPageId, null)
    assert.equal(page.position, 0)
    assert.equal(page.revision, 0)
    assert.deepEqual(page.labels, [])
    assert.deepEqual(page.childPageIds, [])
    assert.equal(page.latestVersion?.body, null)
    assert.equal(page.publishedVersion?.body, null)
  }
  const strict = await meter.measure(() => provider.listPageSummaries({
    organizationId: organization.id, disclosureViewer: reader, pageIds: pages.map(page => page.id),
    publishedProjection: false, includeRowFacts: false }))
  assert.deepEqual(new Set(strict.value.map(page => page.id)), new Set([folder.id, ordinary.id]))
  assert.deepEqual(strict.measurement.bodyReads, [], 'Latest/shared strict authority never selects captions')
  const complete = await meter.measure(() => provider.listPageSummaries({ ...input, disclosureViewer: entitled }))
  assert.deepEqual(new Set(complete.value.map(page => page.id)), new Set(pages.map(page => page.id)))
  assert.deepEqual(complete.measurement.bodyReads, [])
  const denied = await meter.measure(() => provider.listPageSummaries({ ...input,
    disclosureViewer: { kind: 'denied' } }))
  assert.deepEqual(denied.value, [])
  assert.equal(denied.measurement.queries.length, 0)
  t.diagnostic(JSON.stringify({ proof: 'real-postgres-literal-fidelity-oracle', n: 1,
    referenceRevision: '95fa0a3860ed4042a13acb3bb8db8541eb920fee',
    pages: pages.length, returnedPages: value.length, queryCount: measurement.queries.length,
    captionBodyRows: measurement.bodyReads.length,
    captionBodyBytes: measurement.bodyReads.reduce((sum, read) => sum + read.bytes, 0),
    strictBodyRows: strict.measurement.bodyReads.length, entitledBodyRows: complete.measurement.bodyReads.length,
    limitations: 'Literal expected behavior from frozen algorithms; not a whole historical module graph or HTTP run.' }))
})
