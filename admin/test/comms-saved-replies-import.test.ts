import assert from 'node:assert/strict'
import test from 'node:test'
import type { ApiClient } from '../src/lib/api-client'
import { parseSavedReplyExport, planSavedReplyImport } from '@nessie/schemas'
import { importSavedReplies } from '../src/facades/comms-saved-replies/import'

const rows = Array.from({ length: 46 }, (_, index) => ({
  sourceId: `snippet-${index + 1}`,
  title: `Fictional guidance ${index + 1}`,
  body: `A fictional answer for topic ${index + 1}.`,
  topic: `topic-${index % 4}`,
  sourceUrl: `https://example.test/docs/${index + 1}`,
  author: 'Fictional editor',
  sourceVersion: '1',
  importedAt: '2026-09-28T00:00:00.000Z',
}))

test('46 selected fictional snippets reconcile using the saved reply import route', async () => {
  const raw = JSON.stringify(rows)
  const initial = await planSavedReplyImport(parseSavedReplyExport(raw), [])
  const pages = initial.flatMap((entry, index) => entry.kind === 'create' ? [{
    id: String(index), revision: 1, title: entry.fields.title, labels: entry.fields.labels,
    status: 'draft', latestVersion: { body: entry.fields.body }, metadata: entry.fields.metadata,
  }] : [])
  assert.equal(pages.length, 46)
  assert.ok((await planSavedReplyImport(rows, pages)).every(row => row.kind === 'unchanged'))
  const corrected = rows.map((row) => row.sourceId === 'snippet-25'
    ? { ...row, body: 'Corrected fictional answer.', sourceVersion: '2' } : row)
  const update = (await planSavedReplyImport(corrected, pages)).filter(row => row.kind === 'update')
  assert.equal(update.length, 1)
  assert.equal(update[0]?.expectedRevision, 1)
  assert.equal(update[0]?.fields.metadata.commsSavedReplyImport.sourceUrl, 'https://example.test/docs/25')
  pages[24]!.latestVersion.body = 'A local editorial correction.'
  await assert.rejects(planSavedReplyImport(corrected, pages), /Locally edited reply/)

  const response = { created: 46, updated: 0, unchanged: 0 }
  const api = {
    post: async (path: string, body: unknown) => {
      assert.equal(path, '/api/knowledge-base/spaces/team-space/saved-reply-import')
      assert.deepEqual(body, { exportJson: raw })
      return response
    },
  } as unknown as ApiClient
  assert.deepEqual(await importSavedReplies(api, 'team-space', raw), response)
})

test('an export refuses duplicate IDs and non-HTTPS source links', () => {
  assert.throws(() => parseSavedReplyExport(JSON.stringify([rows[0], rows[0]])))
  assert.throws(() => parseSavedReplyExport(JSON.stringify([{ ...rows[0], sourceUrl: 'http://example.test' }])))
})
