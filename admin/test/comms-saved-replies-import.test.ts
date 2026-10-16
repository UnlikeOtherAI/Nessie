import assert from 'node:assert/strict'
import test from 'node:test'
import type { ApiClient } from '../src/lib/api-client'
import type { KnowledgePageRecord } from '../src/facades/knowledge/hooks'
import { importSavedReplies, parseSavedReplyExport } from '../src/facades/comms-saved-replies/import'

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

const asPage = (id: string, input: Record<string, unknown>): KnowledgePageRecord => ({
  id, spaceId: 'team-space', title: String(input.title), summary: null,
  kind: 'document', metadata: input.metadata as Record<string, unknown>,
  parentPageId: null, position: 0, status: 'draft', labels: input.labels as string[],
  latestVersion: { body: String(input.body) } as KnowledgePageRecord['latestVersion'],
  publishedVersion: null, publishedVersionId: null, sourceRef: '', visibilityReason: '',
  policyChainTrace: [], createdAt: '', updatedAt: '',
})

test('46 selected fictional snippets reconcile by source ID without publication or URL requests', async () => {
  const parsed = parseSavedReplyExport(JSON.stringify(rows))
  assert.equal(parsed.length, 46)
  const pages = new Map<string, KnowledgePageRecord>()
  const writes: string[] = []
  const api = {
    getPage: async (path: string) => {
      assert.match(path, /^\/api\/knowledge-base\/spaces\/team-space\/pages\?includeArchived=true/)
      return { data: [...pages.values()], meta: { hasMore: false, nextCursor: null, prevCursor: null } }
    },
    post: async (path: string, body: unknown) => {
      assert.equal(path, '/api/knowledge-base/spaces/team-space/pages')
      assert.equal((body as { publish?: boolean }).publish, undefined)
      const input = body as Record<string, unknown>
      const source = (input.metadata as { commsSavedReplyImport: { sourceId: string } })
        .commsSavedReplyImport
      pages.set(source.sourceId, asPage(source.sourceId, input))
      writes.push('create')
      return pages.get(source.sourceId)
    },
    patch: async (path: string, body: unknown) => {
      assert.match(path, /^\/api\/knowledge-base\/pages\/snippet-/)
      const id = path.split('/').at(-1) ?? ''
      pages.set(id, asPage(id, body as Record<string, unknown>))
      writes.push('update')
      return pages.get(id)
    },
    get: async (path: string) => {
      const id = path.split('/').at(-1) ?? ''
      return pages.get(id)
    },
  } as unknown as ApiClient

  assert.deepEqual(await importSavedReplies(api, 'team-space', parsed),
    { created: 46, updated: 0, unchanged: 0 })
  assert.deepEqual(await importSavedReplies(api, 'team-space', parsed),
    { created: 0, updated: 0, unchanged: 46 })
  const corrected = parsed.map((row) => row.sourceId === 'snippet-25'
    ? { ...row, body: 'Corrected fictional answer.', sourceVersion: '2' } : row)
  assert.deepEqual(await importSavedReplies(api, 'team-space', corrected),
    { created: 0, updated: 1, unchanged: 45 })
  assert.equal(writes.filter((kind) => kind === 'update').length, 1)
  assert.equal(pages.get('snippet-25')?.status, 'draft')
  assert.equal((pages.get('snippet-25')?.metadata?.commsSavedReplyImport as { sourceUrl: string }).sourceUrl,
    'https://example.test/docs/25')
  const locallyEdited = pages.get('snippet-25')!
  pages.set('snippet-25', {
    ...locallyEdited,
    latestVersion: { ...locallyEdited.latestVersion!, body: 'A local editorial correction.' },
  })
  await assert.rejects(importSavedReplies(api, 'team-space', corrected),
    /Locally edited reply/)
})

test('an export refuses duplicate IDs and non-HTTPS source links', () => {
  assert.throws(() => parseSavedReplyExport(JSON.stringify([rows[0], rows[0]])))
  assert.throws(() => parseSavedReplyExport(JSON.stringify([{ ...rows[0], sourceUrl: 'http://example.test' }])))
})

test('an incomplete existing inventory fails before any import write', async () => {
  for (const broken of ['missing-meta', 'missing-cursor', 'repeated-cursor']) {
    let reads = 0
    let writes = 0
    const api = {
      getPage: async () => {
        reads++
        return { data: [], ...(broken === 'missing-meta' ? {} : { meta: {
          hasMore: true, nextCursor: broken === 'missing-cursor' ? null : 'same', prevCursor: null,
        } }) }
      },
      post: async () => { writes++; throw new Error('Must not write') },
      patch: async () => { writes++; throw new Error('Must not write') },
    } as unknown as ApiClient
    await assert.rejects(importSavedReplies(api, 'team-space', rows), /could not be read completely/)
    assert.equal(writes, 0, broken)
    assert.equal(reads, broken === 'repeated-cursor' ? 2 : 1, broken)
  }
})

test('an empty existing page with a continuation is not the end of the import inventory', async () => {
  let reads = 0
  let writes = 0
  const api = {
    getPage: async () => {
      reads++
      return { data: [], meta: { hasMore: reads === 1, nextCursor: reads === 1 ? 'next' : null, prevCursor: null } }
    },
    post: async (_path: string, body: Record<string, unknown>) => {
      assert.equal(reads, 2, 'all inventory reads finish before the first write')
      writes++
      return asPage('created', body)
    },
  } as unknown as ApiClient
  assert.deepEqual(await importSavedReplies(api, 'team-space', []), { created: 0, updated: 0, unchanged: 0 })
  assert.equal(reads, 2)
  assert.equal(writes, 0)
})
