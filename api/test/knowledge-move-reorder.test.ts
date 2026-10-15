import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { seedKnowledgeCreation as seed } from './support/knowledge-creation-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('explicit same-folder reorder preserves content and a stale move cannot replace its destination', async (t) => {
  const { create, app, provider, org, markSuccessful } = await seed(t)
  const folder = (await create(randomUUID(), { title: 'Selected folder', kind: 'folder' })).json().data
  const other = (await create(randomUUID(), { title: 'Other folder', kind: 'folder' })).json().data
  await create(randomUUID(), { title: 'Existing sibling', parentPageId: folder.id, position: 40 })
  const page = (await create(randomUUID(), { title: 'Keep content', body: '<p>Original words</p>' })).json().data
  const move = (revision: number, parentPageId: string, position?: number) => app.inject({ method: 'POST',
    url: `/api/knowledge-base/pages/${page.id}/move`, headers: { 'if-match': String(revision) },
    payload: { parentPageId, ...(position === undefined ? {} : { position }) } })

  const appended = await move(0, folder.id)
  assert.equal(appended.statusCode, 200, appended.body)
  assert.equal(appended.json().data.parentPageId, folder.id)
  assert.equal(appended.json().data.position, 41)
  assert.equal(appended.json().data.revision, 1)

  const reordered = await move(1, folder.id, 0)
  assert.equal(reordered.statusCode, 200, reordered.body)
  assert.equal(reordered.json().data.position, 0)
  assert.equal(reordered.json().data.revision, 2)

  const stale = await move(1, other.id, 99)
  assert.equal(stale.statusCode, 409, stale.body)
  assert.equal(stale.json().error.code, 'KNOWLEDGE_PAGE_REVISION_CONFLICT')
  assert.equal(stale.json().error.details.currentRevision, 2)
  const intact = await provider.getPage(org.id, page.id)
  assert.ok(intact)
  assert.equal(intact.parentPageId, folder.id)
  assert.equal(intact.position, 0)
  assert.equal(intact.revision, 2)
  assert.equal(intact.latestVersion!.id, page.latestVersion.id)
  assert.equal(intact.latestVersion!.body, '<p>Original words</p>')
  markSuccessful()
})
