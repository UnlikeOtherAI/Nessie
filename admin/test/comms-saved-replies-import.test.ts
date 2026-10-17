import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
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
  kind: 'document', metadata: (input.metadata ?? null) as Record<string, unknown> | null,
  parentPageId: null, position: 0, status: 'draft', labels: input.labels as string[],
  latestVersion: { id: `${id}-version`, pageId: id, versionNumber: 1, body: String(input.body),
    bodyRef: null, attachmentId: null, sourceContentHash: null, authorType: 'user', authorId: 'fixture-editor',
    changeComment: null, createdAt: '2026-10-16T09:00:00.000Z' },
  publishedVersion: null, publishedVersionId: null, sourceRef: '', visibilityReason: '',
  policyChainTrace: [], createdAt: '2026-10-16T09:00:00.000Z', updatedAt: '2026-10-16T09:00:00.000Z', revision: 1,
})

test('46 selected fictional snippets reconcile by source ID without publication or URL requests', async () => {
  const parsed = parseSavedReplyExport(JSON.stringify(rows))
  assert.equal(parsed.length, 46)
  const pages = new Map<string, KnowledgePageRecord>()
  const writes: string[] = []
  const detailReads: string[] = []
  const api = {
    getPage: async (path: string) => {
      assert.match(path, /^\/api\/knowledge-base\/spaces\/team-space\/pages\?includeArchived=true/)
      return { data: [...pages.values()].map(page => ({ ...page,
        latestVersion: page.latestVersion ? { ...page.latestVersion, body: null } : null,
      })), meta: { hasMore: false, nextCursor: null, prevCursor: null } }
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
    patch: async (path: string, body: unknown, headers: Record<string, string>) => {
      assert.match(path, /^\/api\/knowledge-base\/pages\/snippet-/)
      assert.equal(headers['If-Match'], '1')
      assert.equal(detailReads.length, 46, 'all matching detail preflight finishes before the update')
      const id = path.split('/').at(-1) ?? ''
      pages.set(id, asPage(id, body as Record<string, unknown>))
      writes.push('update')
      return pages.get(id)
    },
    get: async (path: string) => {
      const id = path.split('/').at(-1) ?? ''
      detailReads.push(id)
      return pages.get(id)
    },
  } as unknown as ApiClient

  assert.deepEqual(await importSavedReplies(api, 'team-space', parsed),
    { created: 46, updated: 0, unchanged: 0 })
  detailReads.length = 0
  pages.set('unrelated', asPage('unrelated', { title: 'Unrelated', body: 'No import detail read.', labels: [] }))
  assert.deepEqual(await importSavedReplies(api, 'team-space', parsed),
    { created: 0, updated: 0, unchanged: 46 })
  assert.equal(detailReads.length, 46)
  assert.ok(!detailReads.includes('unrelated'))
  detailReads.length = 0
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

test('invalid later input refuses before any inventory read or earlier create', async () => {
  let calls = 0
  const api = { getPage: async () => { calls++; return { data: [] } },
    post: async () => { calls++ }, patch: async () => { calls++ } } as unknown as ApiClient
  await assert.rejects(importSavedReplies(api, 'team-space', [rows[0], { ...rows[1], title: '' }]))
  assert.equal(calls, 0)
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

const managedSource = { sourceId: 'managed', title: 'Managed reply', body: 'Original source body.', topic: 'Support' }
const managedPage = () => asPage('managed-page', { ...managedSource, labels: ['comms-saved-reply'], metadata: {
  editorialNote: 'Retain this local annotation',
  commsSavedReplyImport: { sourceId: managedSource.sourceId, topic: managedSource.topic,
    contentHash: createHash('sha256').update(managedSource.body).digest('hex') },
} })
const withoutBody = (page: KnowledgePageRecord): KnowledgePageRecord => ({ ...page,
  latestVersion: page.latestVersion ? { ...page.latestVersion, body: null } : null,
})

test('selected detail failures refuse the whole batch before an earlier new source writes', async () => {
  for (const variant of ['denied', 'missing', 'moved', 'id', 'version', 'source', 'archived', 'readonly',
    'null-body', 'local-body', 'local-title', 'published-change', 'duplicate-source', 'duplicate-input']) {
    let reads = 0, writes = 0
    const current = managedPage()
    if (variant === 'archived') current.status = 'archived'
    if (variant === 'local-title') current.title = 'A local editorial title'
    if (variant === 'published-change') current.status = 'published'
    const api = {
      getPage: async () => ({ data: [withoutBody(current), ...(variant === 'duplicate-source'
        ? [withoutBody({ ...current, id: 'another-page' })] : [])],
      meta: { hasMore: false, nextCursor: null, prevCursor: null } }),
      get: async () => {
        reads++
        if (variant === 'denied') throw new Error('Refused by the owning detail route')
        if (variant === 'missing') return null
        const detail = structuredClone(current)
        if (variant === 'moved') detail.spaceId = 'another-space'
        if (variant === 'id') detail.id = 'another-page'
        if (variant === 'version') detail.latestVersion!.id = 'newer-version'
        if (variant === 'source') detail.metadata!.commsSavedReplyImport = { sourceId: 'another-source' }
        if (variant === 'readonly') detail.publishedReadOnly = true
        if (variant === 'null-body') detail.latestVersion!.body = null
        if (variant === 'local-body') detail.latestVersion!.body = 'A local editorial correction.'
        return detail
      },
      post: async () => { writes++; return current },
      patch: async () => { writes++; return current },
    } as unknown as ApiClient
    const selected = variant === 'published-change'
      ? { ...managedSource, body: 'Changed source body.' } : managedSource
    const earlier = { ...managedSource, sourceId: 'new-source' }
    await assert.rejects(importSavedReplies(api, 'team-space', variant === 'duplicate-input'
      ? [earlier, earlier] : [earlier, selected]), undefined, variant)
    assert.equal(writes, 0, variant)
    if (['archived', 'duplicate-source', 'duplicate-input'].includes(variant)) assert.equal(reads, 0, variant)
  }
})

test('a draft update retains annotations, labels and publication while an unchanged published reply stays unchanged',
  async () => {
    let current = managedPage()
    current.revision = 7
    current.publishedVersionId = 'retained-publication'
    current.labels.push('editorial-label')
    let writes = 0, reads = 0
    const changed = { ...managedSource, body: 'Changed source body.', sourceVersion: '2' }
    const api = {
      getPage: async () => ({ data: [withoutBody(current)],
        meta: { hasMore: false, nextCursor: null, prevCursor: null } }),
      get: async () => { reads++; return structuredClone(current) },
      patch: async (_path: string, body: Record<string, unknown>, headers: Record<string, string>) => {
        assert.equal(reads, 1, 'preflight precedes the first write')
        assert.equal(headers['If-Match'], '7')
        assert.equal((body.metadata as Record<string, unknown>).editorialNote, 'Retain this local annotation')
        assert.deepEqual(body.labels, ['comms-saved-reply', 'editorial-label'])
        writes++
        current = { ...current, metadata: body.metadata as Record<string, unknown>,
          latestVersion: { ...current.latestVersion!, body: String(body.body) } }
        return current
      },
    } as unknown as ApiClient
    assert.deepEqual(await importSavedReplies(api, 'team-space', [changed]), { created: 0, updated: 1, unchanged: 0 })
    assert.equal(current.publishedVersionId, 'retained-publication')
    assert.equal(writes, 1)
    current.status = 'published'
    assert.deepEqual(await importSavedReplies(api, 'team-space', [changed]), { created: 0, updated: 0, unchanged: 1 })
    assert.equal(writes, 1)
  })

test('JSONB property order does not turn an unchanged source receipt into an update', async () => {
  const current = managedPage()
  current.metadata!.commsSavedReplyImport = Object.fromEntries(
    Object.entries(current.metadata!.commsSavedReplyImport as Record<string, string>).reverse(),
  )
  let writes = 0
  const api = {
    getPage: async () => ({ data: [withoutBody(current)],
      meta: { hasMore: false, nextCursor: null, prevCursor: null } }),
    get: async () => current,
    post: async () => { writes++; return current },
    patch: async () => { writes++; return current },
  } as unknown as ApiClient
  assert.deepEqual(await importSavedReplies(api, 'team-space', [managedSource]),
    { created: 0, updated: 0, unchanged: 1 })
  assert.equal(writes, 0)
})
