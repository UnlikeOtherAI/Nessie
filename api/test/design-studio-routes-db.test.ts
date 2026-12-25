import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { LIVE_DRAFT_SILENCE_MS, type LiveDraftSnapshot, type PageSteps } from '@nessie/schemas'
import { dbAvailable, seedSpreadsheetRoutes, type RouteActor } from './spreadsheet-route-fixture.ts'

/** What the design studio reads beside the page itself (docs/standards/design-studio.md). */

const dbTest = dbAvailable ? test : test.skip

const seed = async (t: test.TestContext, label: string) => {
  const f = await seedSpreadsheetRoutes(label)
  t.after(() => f.teardown())
  const file = (name: string) => f.prisma.attachment.create({ data: {
    filename: name, kind: 'file', mime: 'text/html', organizationId: f.organizationId, sizeBytes: 1n,
    storageKey: randomUUID(), uploaderId: f.ids.owner,
  } })
  const page = async (title: string, kind: 'document' | 'file' | 'package' = 'file', spaceId = f.spaceId) =>
    (await f.prisma.knowledgePage.create({ data: {
      createdBy: f.ids.owner, kind, organizationId: f.organizationId, projectId: f.projectId, spaceId, title,
    } })).id
  const version = async (pageId: string, versionNumber: number, changeComment: string) =>
    (await f.prisma.knowledgePageVersion.create({ data: {
      attachmentId: (await file('page.html')).id, authorId: f.ids.owner, authorType: 'user', body: null,
      changeComment, pageId, versionNumber,
    } })).id
  const read = (actor: RouteActor, pageId: string, what: 'live-draft' | 'steps') =>
    f.request(actor, { method: 'GET', url: `/api/v1/knowledge/pages/${pageId}/${what}` })
  return { ...f, page, read, version }
}

dbTest('whoever may read the page may join what is being written into it, and nobody else', async (t) => {
  const f = await seed(t, 'live-draft')
  const agent = await f.prisma.agent.create({ data: {
    name: 'Web Designer', organizationId: f.organizationId, projectId: f.projectId,
  } })
  const channel = await f.prisma.channel.create({ data: {
    label: 'Web Designer', organizationId: f.organizationId, projectId: f.projectId,
    slug: `design-${randomUUID()}`, teamId: f.teamId,
  } })
  const thread = await f.prisma.thread.create({ data: { channelId: channel.id } })
  const run = await f.prisma.run.create({ data: { agentId: agent.id, status: 'running', threadId: thread.id } })
  const pageId = await f.page('site.html')
  const draftOf = async (actor: RouteActor) => {
    const response = await f.read(actor, pageId, 'live-draft')
    assert.equal(response.statusCode, 200, response.body)
    return response.json<{ data: { draft: LiveDraftSnapshot | null } }>().data.draft
  }
  assert.equal(await draftOf('reader'), null)

  const id = randomUUID()
  const files = [{ path: null, text: '<h1>Harbour' }]
  await f.prisma.knowledgePageLiveDraft.create({ data: {
    files, id, mode: 'rewrite', organizationId: f.organizationId, pageId, runId: run.id, seq: 7,
  } })
  assert.deepEqual(await draftOf('reader'), { draftId: id, files, mode: 'rewrite', seq: 7 })

  const refused = await f.read('outsider', pageId, 'live-draft')
  assert.equal(refused.statusCode, 403)
  assert.ok(!refused.body.includes('Harbour'))

  // The writer died: its last words wait for the sweep, and nobody is shown a page that no longer changes.
  await f.prisma.$executeRaw`UPDATE knowledge_page_live_drafts
    SET updated_at = now() - ${LIVE_DRAFT_SILENCE_MS + 1000} * interval '1 millisecond' WHERE id = ${id}::uuid`
  assert.equal(await draftOf('reader'), null)

  await f.prisma.run.delete({ where: { id: run.id } })
  assert.equal(await f.prisma.knowledgePageLiveDraft.count({ where: { pageId } }), 0, 'a draft goes with its run')
})

dbTest('undo and redo are for a designed page and for somebody who may change it', async (t) => {
  const f = await seed(t, 'page-steps')
  const pageId = await f.page('site.html')
  const first = await f.version(pageId, 1, 'First draft')
  await f.version(pageId, 2, 'Warmer colours')
  const response = await f.read('member', pageId, 'steps')
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.headers['cache-control'], 'private, no-store')
  assert.deepEqual(response.json<{ data: PageSteps }>().data,
    { redo: null, undo: { note: 'Warmer colours', versionId: first } })

  const guarded = await f.page('guarded.html', 'file', f.readOnlySpaceId)
  await f.version(guarded, 1, 'First draft')
  assert.equal((await f.read('member', guarded, 'steps')).statusCode, 200)
  assert.equal((await f.read('reader', guarded, 'live-draft')).statusCode, 200)
  assert.equal((await f.read('reader', guarded, 'steps')).statusCode, 403)
  assert.equal((await f.read('outsider', pageId, 'steps')).statusCode, 403)

  for (const [title, kind] of [['Notes', 'document'], ['scan.pdf', 'file']] as const) {
    assert.equal((await f.read('owner', await f.page(title, kind), 'steps')).statusCode, 404, title)
  }
  assert.equal((await f.read('owner', await f.page('Wireframe', 'package'), 'steps')).statusCode, 200)
})
