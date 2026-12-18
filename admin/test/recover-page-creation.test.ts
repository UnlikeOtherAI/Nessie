import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientError } from '@nessie/client-core'
import { recoverPageCreation } from '../src/facades/knowledge/recover-page-creation'
import { pageCreationContentHash } from '../src/facades/knowledge/page-creation-recovery-state'
import type { KnowledgePageRecord, SavePageInput } from '../src/facades/knowledge/hooks'

const id = (n: number) => `72000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const originalInput = { title: 'Čaj 🍵', body: 'Original words', labels: [], changeComment: null, parentPageId: null }
const setup = async (inPlace = false) => {
  let page: KnowledgePageRecord | undefined, stored: unknown = null
  let receipt = false, storageWorks = true, deleted = false
  const losses = new Set<string>(), requests: { path: string; body?: unknown; headers?: unknown }[] = []
  const counts = { creates: 0, updates: 0, moves: 0, publications: 0 }
  const contentHash = await pageCreationContentHash(originalInput)
  const failAfter = (step: string) => { if (losses.delete(step)) throw new Error(`Lost ${step} response`) }
  const expected = (headers?: Record<string, string>) => {
    assert.equal(headers?.['If-Match'], String(page!.revision), 'Every known-page write uses its saved revision')
  }
  const api = {
    get: async (path: string) => {
      requests.push({ path })
      if (deleted) throw new ApiClientError('Gone', 'KNOWLEDGE_CREATION_GONE', 410)
      if (!receipt) throw new ApiClientError('Missing', 'KNOWLEDGE_CREATION_NOT_FOUND', 404)
      return structuredClone({ page, creation: { key: id(1), contentHash, parentPageId: null,
        createdRevision: 0, createdVersionId: id(10) } })
    },
    post: async (path: string, body: Record<string, unknown>, headers?: Record<string, string>) => {
      requests.push({ path, body, headers })
      if (path.endsWith('/pages')) {
        assert.equal(headers?.['Idempotency-Key'], id(1))
        assert.deepEqual(body, originalInput, 'Creation always replays the original exact input')
        if (!receipt) {
          counts.creates++
          page = { id: id(2), spaceId: id(3), revision: 0, title: body.title, labels: [], summary: null,
            metadata: null, parentPageId: null, kind: 'document', publishedVersionId: null,
              latestVersion: { id: id(10), versionNumber: 1, body: body.body, changeComment: null },
          } as KnowledgePageRecord
          receipt = true
        }
        failAfter('create')
      } else {
        expected(headers)
        if (path.endsWith('/move')) {
          assert.deepEqual(Object.keys(body), ['parentPageId'], 'Location-only moves never guess a sibling position')
          if (page!.parentPageId !== body.parentPageId) {
            counts.moves++; page!.revision!++; page!.parentPageId = body.parentPageId as string | null
          }
          failAfter('move')
        } else {
          assert.equal(body.expectedVersionId, page!.latestVersion!.id)
          if (losses.delete('publish-refused')) throw new ApiClientError('Publish refused', 'FORBIDDEN', 403)
          if (page!.publishedVersionId !== body.expectedVersionId) counts.publications++
          page!.publishedVersionId = body.expectedVersionId as string
          failAfter('publish')
        }
      }
      return structuredClone(page)
    },
    patch: async (path: string, body: SavePageInput, headers?: Record<string, string>) => {
      requests.push({ path, body, headers }); expected(headers)
      assert.equal('parentPageId' in body, false, 'Content updates cannot silently discard a move')
      counts.updates++; page!.revision!++
      Object.assign(page!, { title: body.title, ...(body.labels ? { labels: body.labels } : {}) })
      page!.latestVersion = { ...page!.latestVersion!, id: id(10 + counts.updates),
        versionNumber: page!.latestVersion!.versionNumber + 1, body: body.body ?? null,
        changeComment: body.changeComment ?? null }
      if (inPlace) {
        page!.latestVersion.id = id(10)
        page!.latestVersion.versionNumber = 1
        page!.latestVersion.draftRevision = counts.updates
      }
      failAfter('update')
      return structuredClone(page)
    },
  } as unknown as Parameters<typeof recoverPageCreation>[0]['api']
  const store = { read: () => structuredClone(stored), write: (value: unknown) => {
    if (!storageWorks) return false
    stored = structuredClone(value); return true
  } }
  const save = (values: SavePageInput = originalInput, publish = false) => recoverPageCreation({
    api, spaceId: id(3), recovery: { key: id(1), originalInput }, values, publish, store,
  })
  return { save, counts, requests, losses, current: () => page!,
    failStorage: () => { storageWorks = false }, restoreStorage: () => { storageWorks = true },
    deletePage: () => { deleted = true }, corruptStore: () => { stored = { ack: { pageId: 'foreign' } } },
    externalEdit: () => { page!.revision!++; page!.title = 'Another writer'; page!.latestVersion!.id = id(99) } }
}

test('lost creation response and remount recover the receipt before applying newer words', async () => {
  const fixture = await setup()
  fixture.losses.add('create')
  await assert.rejects(fixture.save())
  await fixture.save({ ...originalInput, title: 'Newer words' })
  assert.deepEqual(fixture.counts, { creates: 1, updates: 1, moves: 0, publications: 0 })
  assert.equal(fixture.current().title, 'Newer words')
})

for (const step of ['update', 'move', 'publish']) {
  test(`lost ${step} acknowledgement resolves the saved command without duplicate effects`, async () => {
    const fixture = await setup()
    await fixture.save()
    fixture.losses.add(step)
    const values = { ...originalInput, ...(step === 'update' ? { body: 'Novější slova 🍵' } : {}),
      ...(step === 'move' ? { parentPageId: id(4) } : {}) }
    await assert.rejects(fixture.save(values, step === 'publish'))
    await fixture.save(values, step === 'publish')
    assert.equal(fixture.counts.creates, 1)
    assert.equal(fixture.counts.updates, step === 'update' ? 1 : 0)
    assert.equal(fixture.counts.moves, step === 'move' ? 1 : 0)
    assert.equal(fixture.counts.publications, step === 'publish' ? 1 : 0)
  })
}

test('a lost in-place update is recovered by its draft revision before publishing', async () => {
  const fixture = await setup(true)
  await fixture.save()
  fixture.losses.add('update')
  const values = { ...originalInput, body: 'New words on the same draft' }
  await assert.rejects(fixture.save(values, true), /Lost update response/)
  await fixture.save(values, true)
  assert.deepEqual(fixture.counts, { creates: 1, updates: 1, moves: 0, publications: 1 })
  assert.equal(fixture.current().publishedVersionId, id(10))
  assert.equal(fixture.current().latestVersion!.draftRevision, 1)
})

test('changed location after failed publication moves the known page without another version', async () => {
  const fixture = await setup()
  fixture.losses.add('publish')
  await assert.rejects(fixture.save(originalInput, true))
  await fixture.save({ ...originalInput, parentPageId: id(4) }, true)
  assert.deepEqual(fixture.counts, { creates: 1, updates: 0, moves: 1, publications: 1 })
  assert.equal(fixture.current().parentPageId, id(4))
})

test('Save as draft after refused publication does not repeat or authorize publication', async () => {
  const fixture = await setup()
  fixture.losses.add('publish-refused')
  await assert.rejects(fixture.save(originalInput, true))
  await fixture.save({ ...originalInput, parentPageId: id(4) }, false)
  assert.deepEqual(fixture.counts, { creates: 1, updates: 0, moves: 1, publications: 0 })
  assert.equal(fixture.current().publishedVersionId, null)
})

test('newer words after a lost update first resolve that update and append only the explicit newer version', async () => {
  const fixture = await setup()
  await fixture.save()
  fixture.losses.add('update')
  await assert.rejects(fixture.save({ ...originalInput, body: 'First submitted update' }))
  await fixture.save({ ...originalInput, body: 'Newer unsent update' })
  assert.equal(fixture.counts.updates, 2)
  assert.equal(fixture.current().latestVersion!.body, 'Newer unsent update')
})

test('a newer writer is never adopted as a fresh CAS baseline', async () => {
  const fixture = await setup()
  await fixture.save()
  fixture.externalEdit()
  await assert.rejects(fixture.save({ ...originalInput, body: 'My retained words' }),
    (error: unknown) => error instanceof ApiClientError && error.status === 409)
  assert.equal(fixture.counts.updates, 0)
  assert.equal(fixture.current().title, 'Another writer')
})

test('a deleted receipt and corrupt local acknowledgement never mint replacement pages', async () => {
  const fixture = await setup()
  await fixture.save()
  fixture.deletePage()
  await assert.rejects(fixture.save(), (error: unknown) => error instanceof ApiClientError && error.status === 410)
  assert.equal(fixture.counts.creates, 1)
  const corrupt = await setup()
  corrupt.corruptStore()
  await assert.rejects(corrupt.save())
  assert.deepEqual(corrupt.requests, [], 'Invalid state fails before any network command')
})

test('failure to persist a pending command prevents its write and retains the same known creation', async () => {
  const fixture = await setup()
  await fixture.save()
  fixture.failStorage()
  await assert.rejects(fixture.save({ ...originalInput, body: 'Retained during quota failure' }))
  assert.equal(fixture.counts.updates, 0)
  fixture.restoreStorage()
  await fixture.save({ ...originalInput, body: 'Retained during quota failure' })
  assert.equal(fixture.counts.creates, 1)
  assert.equal(fixture.counts.updates, 1)
})
