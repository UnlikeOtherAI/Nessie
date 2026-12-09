import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { createNativeKnowledgeProvider } from '../src/native-provider.js'
import { createSpreadsheetPage } from '../src/spreadsheet/create.js'
import { completeSpreadsheetImport, stageSpreadsheetImport } from '../src/spreadsheet/import.js'
import { createSpreadsheetSnapshot } from '../src/spreadsheet/snapshot.js'
import { attributionFor, createTestService, dbAvailable, seedSpreadsheetFixture, userActor } from './spreadsheet-support.ts'

const dbTest = dbAvailable ? test : test.skip

dbTest('new and imported spreadsheets are published, and snapshots and metadata keep them published', async () => {
  const seed = await seedSpreadsheetFixture('sheet-publication')
  const service = createTestService(seed)
  const provider = createNativeKnowledgeProvider(seed.prisma)
  try {
    const blank = await createSpreadsheetPage(service, {
      organizationId: seed.organizationId, projectId: seed.projectId, spaceId: seed.spaceId,
      title: 'New workbook', authorId: seed.userId, authorType: 'user', createdBy: seed.userId,
    })
    assert.equal(blank.status, 'published')
    assert.equal(blank.publishedVersionId, null, 'an empty workbook has no durable snapshot yet')

    const staged = await stageSpreadsheetImport(service, {
      organizationId: seed.organizationId, projectId: seed.projectId, spaceId: seed.spaceId,
      title: 'Uploaded CSV', filename: 'data.csv', bytes: Buffer.from('Name,Value\nA,10\nB,20\n'),
      actor: userActor(seed), attribution: attributionFor(seed), createdBy: seed.userId,
    })
    assert.equal(staged.page.status, 'published', 'the upload response must not send a draft')
    const imported = await completeSpreadsheetImport(service, {
      organizationId: seed.organizationId, pageId: staged.page.id, attachmentId: staged.attachmentId,
      filename: 'data.csv', actor: userActor(seed), attribution: attributionFor(seed),
    })
    const page = await provider.getPage(seed.organizationId, staged.page.id)
    assert.equal(page?.status, 'published')
    assert.equal(page?.publishedVersionId, imported.versionId)
    assert.match(page?.publishedVersion?.body ?? '', /10/)
    assert.equal(page?.visibility, staged.page.visibility)
    assert.equal(page?.spaceId, staged.page.spaceId)

    const renamed = await provider.updatePage(staged.page.id, {
      organizationId: seed.organizationId, title: 'Renamed workbook',
      authorId: seed.userId, authorType: 'user',
    })
    assert.equal(renamed?.status, 'published', 'metadata changes are not new drafts')
    assert.equal(renamed?.publishedVersionId, imported.versionId, 'metadata does not replace the workbook snapshot')

    const next = await createSpreadsheetSnapshot(service, {
      organizationId: seed.organizationId, pageId: staged.page.id,
      actor: userActor(seed), attribution: attributionFor(seed), reason: 'named', changeComment: 'Checkpoint',
    })
    assert.equal((await provider.getPage(seed.organizationId, staged.page.id))?.publishedVersionId, next.versionId)
    const ordinary = await provider.createPage({
      organizationId: seed.organizationId, projectId: seed.projectId, spaceId: seed.spaceId,
      title: 'Ordinary draft', body: 'Awaiting review', authorId: seed.userId,
      authorType: 'user', createdBy: seed.userId,
    })
    assert.equal(ordinary.status, 'draft', 'ordinary document publication rules are unchanged')
  } finally {
    await service.shutdown?.()
    await seed.teardown()
  }
})

dbTest('legacy migration repairs live workbooks only and preserves their access fields', async () => {
  const seed = await seedSpreadsheetFixture('sheet-publication-migration')
  try {
    const sql = await readFile(new URL(
      '../../../api/prisma/historical-test-fixtures/20261031090000_spreadsheet_live_publication/migration.sql', import.meta.url,
    ), 'utf8')
    // Temporary tables shadow only this transaction's names. The unmodified
    // migration runs on synthetic rows, never on another test's live pages.
    await seed.prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`CREATE TEMP TABLE knowledge_pages (
        id text, kind text, status text, published_version_id text, open_version_id text,
        revision integer, updated_at timestamp, deleted_at timestamp, visibility text
      ) ON COMMIT DROP`)
      await tx.$executeRawUnsafe(`CREATE TEMP TABLE spreadsheet_heads (
        page_id text, snapshot_version_id text
      ) ON COMMIT DROP`)
      await tx.$executeRawUnsafe(`CREATE TEMP TABLE knowledge_page_versions (
        id text, page_id text
      ) ON COMMIT DROP`)
      await tx.$executeRawUnsafe(`INSERT INTO knowledge_pages VALUES
        ('saved', 'spreadsheet', 'draft', NULL, 'open', 2, now(), NULL, 'private'),
        ('empty', 'spreadsheet', 'draft', NULL, NULL, 0, now(), NULL, 'project'),
        ('archived', 'spreadsheet', 'archived', NULL, NULL, 0, now(), NULL, 'private'),
        ('deleted', 'spreadsheet', 'draft', NULL, NULL, 0, now(), now(), 'private'),
        ('document', 'document', 'draft', NULL, NULL, 0, now(), NULL, 'private'),
        ('broken', 'spreadsheet', 'draft', NULL, NULL, 0, now(), NULL, 'private')`)
      await tx.$executeRawUnsafe(`INSERT INTO spreadsheet_heads VALUES
        ('saved', 'version'), ('empty', NULL), ('archived', NULL), ('deleted', NULL), ('document', NULL)`)
      await tx.$executeRawUnsafe("INSERT INTO knowledge_page_versions VALUES ('version', 'saved')")
      assert.equal(await tx.$executeRawUnsafe(sql), 2)
      const rows = await tx.$queryRawUnsafe<Array<{
        id: string; status: string; published_version_id: string | null;
        open_version_id: string | null; revision: number; visibility: string;
      }>>('SELECT * FROM knowledge_pages ORDER BY id')
      const saved = rows.find(row => row.id === 'saved')!
      assert.equal(saved.status, 'published')
      assert.equal(saved.published_version_id, 'version')
      assert.equal(saved.open_version_id, null)
      assert.equal(saved.revision, 3)
      assert.equal(saved.visibility, 'private')
      const empty = rows.find(row => row.id === 'empty')!
      assert.equal(empty.status, 'published')
      assert.equal(empty.published_version_id, null)
      for (const id of ['deleted', 'document', 'broken']) {
        assert.equal(rows.find(row => row.id === id)?.status, 'draft')
      }
      assert.equal(rows.find(row => row.id === 'archived')?.status, 'archived')
      assert.equal(await tx.$executeRawUnsafe(sql), 0, 'repair is idempotent')
    })
  } finally {
    await seed.teardown()
  }
})
