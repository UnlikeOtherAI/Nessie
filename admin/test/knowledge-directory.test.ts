import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { createApiClient } from '@nessie/client-core'
import { KnowledgeItemInfoSchema, KnowledgePageSummarySchema, type KnowledgeDirectoryPage } from '@nessie/schemas'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context.js'
import { agentKeys } from '../src/facades/agents/keys.js'
import { cacheKnowledgePage } from '../src/facades/knowledge/directory-cache.js'
import {
  refreshKnowledgeDirectory, retireArchivedKnowledgePage, retireArchivedKnowledgeSpace,
} from '../src/facades/knowledge/directory-realtime.js'
import { knowledgeKeys } from '../src/facades/knowledge/keys.js'
import { refreshWrittenKnowledgePage } from '../src/facades/knowledge/written-directory.js'

const id = (n: number) => `84000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const time = '2026-10-22T12:00:00.000Z'
const page = KnowledgePageSummarySchema.parse({ id: id(1), spaceId: id(2), title: 'Roadmap', summary: null,
  kind: 'folder', metadata: null, parentPageId: null, position: 0, status: 'published', labels: [],
  latestVersion: null, publishedVersion: null, publishedVersionId: null, childPageIds: [], revision: 1,
  organizationId: id(3), projectId: id(4), visibility: 'project', sensitivityTier: 'normal',
  taskId: null, createdBy: id(5), deletedAt: null, createdAt: time, updatedAt: time,
  sourceRef: 'kb://first-party/pages/test', visibilityReason: 'Allowed', policyChainTrace: [] })
const result: KnowledgeDirectoryPage = { page, listInSpace: true, shared: null,
  home: { spaceId: id(2), spaceName: 'Documents', rootKind: 'project', projectId: id(4),
    projectName: 'Delivery', ownerAgentId: null, parentPath: [] } }
const childInfo = () => KnowledgeItemInfoSchema.parse({ id: id(7), target: 'page', kind: 'document', title: 'Plan',
    mime: null, sizeBytes: '0', storageBytes: '0', retainedVersions: 0,
    counts: { folders: 0, documents: 0, files: 0, spreadsheets: 0 }, truncated: false,
    indexing: { indexed: 0, pending: 0, notIndexed: 0 }, ownIndexing: { state: 'not_indexed', reason: 'draft' }, canRetryIndexing: false,
    createdBy: id(5), createdAt: time, updatedAt: time,
    home: { ...result.home, parentPath: [{ id: page.id, title: page.title }] },
    access: { mode: 'project', projectId: id(4), projectName: 'Delivery', memberCount: 1 }, taskId: null })
const admitted = (team = id(6)) => activateTeamContent({ apiOrigin: 'http://localhost', userId: id(5),
  organizationId: id(3), teamId: team })
const withCache = async (run: (cache: QueryClient) => unknown) => {
  const cache = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
  admitted()
  try { await run(cache) } finally { cache.clear(); retireTeamContent(); mock.restoreAll() }
}

test('a lost home clears only its agent links and cached documents, including delegated agents', () =>
  withCache(async cache => {
    const home = { space: { canRead: true, id: page.spaceId, name: 'Delivery' },
      coreDocuments: [{ markdown: 'Private text' }] }
    const other = { space: { canRead: true, id: id(12), name: 'Operations' } }
    const agents = [id(8), id(9)]
    for (const agent of agents) cache.setQueryData(agentKeys.documents(agent), home)
    cache.setQueryData(agentKeys.documents(id(10)), other)
    cache.setQueryData(agentKeys.activity(id(8)), home)
    await retireArchivedKnowledgeSpace(cache, page.spaceId)
    for (const agent of agents) {
      const key = agentKeys.documents(agent)
      assert.deepEqual(cache.getQueryData(key), { space: { canRead: false } })
      assert.equal(cache.getQueryState(key)?.isInvalidated, true, 'a later visit can restore a new grant')
    }
    assert.deepEqual(cache.getQueryData(agentKeys.documents(id(10))), other)
    assert.deepEqual(cache.getQueryData(agentKeys.activity(id(8))), home)
  }))

test('archiving a space removes only its own rows, bodies and direct grants without an echo read', () => withCache(async cache => {
  const other = { ...page, id: id(9), spaceId: id(8) }
  const otherRoot = { spaceId: other.spaceId, name: 'Keep' }
  cache.setQueryData(knowledgeKeys.root, {
    shared: [{ spaceId: page.spaceId, name: 'Remove' }, otherRoot], projects: [], agentHomes: [],
  })
  cache.setQueryData(knowledgeKeys.space(page.spaceId), { id: page.spaceId })
  cache.setQueryData(knowledgeKeys.pageSummaries(page.spaceId), [page])
  cache.setQueryData(knowledgeKeys.pageSummaries(other.spaceId), [other])
  cache.setQueryData(knowledgeKeys.page(page.id), page)
  cache.setQueryData(knowledgeKeys.page(other.id), other)
  cache.setQueryData(knowledgeKeys.itemAccess(page.id), result)
  cache.setQueryData(knowledgeKeys.pageDirectory(page.id), true)
  const paths: string[] = []
  mock.method(globalThis, 'fetch', async (url: string) => {
    paths.push(url)
    return new Response('{}', { status: 404 })
  })
  await retireArchivedKnowledgeSpace(cache, page.spaceId)
  const api = createApiClient({ baseUrl: 'http://localhost', token: 'test' })
  await refreshKnowledgeDirectory(cache, api, { kind: 'knowledge-space', id: page.spaceId })
  await refreshKnowledgeDirectory(cache, api, { kind: 'knowledge-page', id: page.id, spaceId: page.spaceId })
  assert.deepEqual(paths, [])
  assert.deepEqual(cache.getQueryData<{ shared: unknown[] }>(knowledgeKeys.root)?.shared, [otherRoot])
  assert.equal(cache.getQueryData(knowledgeKeys.space(page.spaceId)), null)
  assert.deepEqual(cache.getQueryData(knowledgeKeys.pageSummaries(page.spaceId)), [])
  assert.equal(cache.getQueryData(knowledgeKeys.page(page.id)), null)
  assert.equal(cache.getQueryData(knowledgeKeys.itemAccess(page.id)), null)
  assert.equal(cache.getQueryData(knowledgeKeys.pageDirectory(page.id)), false)
  assert.deepEqual(cache.getQueryData(knowledgeKeys.pageSummaries(other.spaceId)), [other])
  assert.deepEqual(cache.getQueryData(knowledgeKeys.page(other.id)), other)
}))

test('rename/create/move/delete repair only loaded tree rows and preserve editor content', () => withCache(cache => {
  const child = { ...page, id: id(7), title: 'Plan', parentPageId: page.id }
  const other = { ...page, id: id(8), title: 'Other' }
  cache.setQueryData(knowledgeKeys.pageSummaries(id(2)), [page, child, other])
  cache.setQueryData(knowledgeKeys.page(page.id), { ...page, latestVersion: { body: 'unsaved editor bytes' } })
  cacheKnowledgePage(cache, page.id, { ...result, page: { ...page, title: 'New Roadmap' } })
  let rows = cache.getQueryData<typeof page[]>(knowledgeKeys.pageSummaries(id(2)))!
  assert.equal(rows[0].title, 'New Roadmap')
  assert.deepEqual(rows[0].childPageIds, [child.id])
  assert.equal(cache.getQueryData<{ latestVersion: { body: string } }>(knowledgeKeys.page(page.id))?.latestVersion.body,
    'unsaved editor bytes')
  cacheKnowledgePage(cache, child.id, { ...result, page: { ...child, parentPageId: null } })
  rows = cache.getQueryData<typeof page[]>(knowledgeKeys.pageSummaries(id(2)))!
  assert.deepEqual(rows[0].childPageIds, [])
  cacheKnowledgePage(cache, id(9), { ...result, page: { ...page, id: id(9), title: 'Added elsewhere' } })
  assert.equal(cache.getQueryData<typeof page[]>(knowledgeKeys.pageSummaries(id(2)))!.length, 4)
  cacheKnowledgePage(cache, id(9), null)
  assert.equal(cache.getQueryData<typeof page[]>(knowledgeKeys.pageSummaries(id(2)))!.length, 3)
  assert.equal(cache.getQueryState(knowledgeKeys.pageSummaries(id(2)))?.isInvalidated, false)
}))

for (const change of ['metadata', 'revision', 'version'] as const) {
  const changed = change !== 'metadata'
  test(`a live directory event ${changed ? 'refreshes a changed document body (' + change + ')' : 'preserves a body after metadata-only changes'}`,
    () => withCache(async cache => {
      const version = { id: id(10), pageId: page.id, versionNumber: 1, body: null, bodyRef: null,
        attachmentId: null, sourceContentHash: null, authorType: 'user' as const, authorId: id(5),
        changeComment: null, createdAt: time }
      const summary = { ...page, kind: 'document' as const, latestVersion: version }
      const nextVersion = change === 'version' ? { ...version, id: id(11), versionNumber: 2 }
        : change === 'revision' ? { ...version, draftRevision: 1 } : version
      const directory = { ...result, page: { ...summary, revision: 2, title: 'Current title', latestVersion: nextVersion } }
      cache.setQueryData(knowledgeKeys.pageSummaries(page.spaceId), [summary])
      cache.setQueryData(knowledgeKeys.page(page.id), { ...summary, latestVersion: { ...version, body: 'Cached body' } })
      cache.setQueryData(knowledgeKeys.page(id(12)), page)
      cache.setQueryData(knowledgeKeys.versions(page.id), [version])
      let reads = 0
      const observer = new QueryObserver(cache, { queryKey: knowledgeKeys.page(page.id), staleTime: Infinity,
        queryFn: async () => {
          reads += 1
          assert.equal(cache.getQueryData<typeof summary>(knowledgeKeys.page(page.id))?.revision, 1)
          return { ...summary, revision: 2, latestVersion: { ...nextVersion, body: 'New body' } }
        } })
      const unsubscribe = observer.subscribe(() => undefined)
      mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ data: directory })))
      try {
        await refreshKnowledgeDirectory(cache, createApiClient({ baseUrl: 'http://localhost', token: 'test' }), {
          kind: 'knowledge-page', id: page.id, spaceId: page.spaceId,
        })
        assert.equal(reads, changed ? 1 : 0)
        assert.equal(cache.getQueryData<typeof summary>(knowledgeKeys.page(page.id))?.revision, 2)
        assert.equal(cache.getQueryData<typeof summary>(knowledgeKeys.page(page.id))?.latestVersion?.body,
          changed ? 'New body' : 'Cached body')
        assert.equal(cache.getQueryState(knowledgeKeys.versions(page.id))?.isInvalidated, changed)
        assert.equal(cache.getQueryState(knowledgeKeys.pageSummaries(page.spaceId))?.isInvalidated, false)
        assert.equal(cache.getQueryState(knowledgeKeys.page(id(12)))?.isInvalidated, false)
      } finally { unsubscribe() }
    }))
}

test('a personal-page share cannot insert a row into an ordinary space or another shared subtree', () => withCache(cache => {
  cache.setQueryData(knowledgeKeys.pageSummaries(id(2)), [])
  cache.setQueryData(knowledgeKeys.sharedSubtree(id(2), id(20)), [])
  cacheKnowledgePage(cache, page.id, { ...result, listInSpace: false })
  assert.deepEqual(cache.getQueryData(knowledgeKeys.pageSummaries(id(2))), [])
  assert.deepEqual(cache.getQueryData(knowledgeKeys.sharedSubtree(id(2), id(20))), [])
}))

test('coalesced subscribers read one exact summary and discard replies after a team switch', () => withCache(async cache => {
  const api = createApiClient({ baseUrl: 'http://localhost', token: 'test' })
  let finish!: (value: Response) => void
  const paths: string[] = []
  let notifyStarted!: () => void
  const started = new Promise<void>(resolve => { notifyStarted = resolve })
  mock.method(globalThis, 'fetch', (url: string) => {
    paths.push(url)
    notifyStarted()
    return new Promise<Response>(resolve => { finish = resolve })
  })
  cache.setQueryData(knowledgeKeys.pageSummaries(id(2)), [page])
  const event = { kind: 'knowledge-page' as const, id: page.id, spaceId: page.spaceId }
  const one = refreshKnowledgeDirectory(cache, api, event)
  const two = refreshKnowledgeDirectory(cache, api, event)
  assert.equal(one, two)
  await started
  admitted(id(22))
  finish(new Response(JSON.stringify({ data: { ...result, page: { ...page, title: 'Forbidden late name' } } })))
  await one
  assert.deepEqual(paths, [`http://localhost/api/v1/knowledge/directory/pages/${page.id}`])
  assert.equal(cache.getQueryData<typeof page[]>(knowledgeKeys.pageSummaries(id(2)))![0].title, page.title)
}))

test('a folder move repairs descendant home paths and private subtree revocation clears its rows', () => withCache(cache => {
  const child = { ...page, id: id(7), title: 'Plan', kind: 'document' as const, parentPageId: page.id }
  const home = { ...result.home, parentPath: [{ id: id(20), title: 'Old parent' }, { id: page.id, title: page.title }] }
  const virtual = { id: child.id, title: child.title, home }
  cache.setQueryData(knowledgeKeys.latest(), { pages: [{ data: [virtual] }], pageParams: [undefined] })
  cache.setQueryData(knowledgeKeys.sharedSubtree(id(2),page.id), [page,child])
  cacheKnowledgePage(cache,page.id,{ ...result, home: { ...result.home,
    parentPath: [{ id: id(21), title: 'New parent' }] } })
  const latest = cache.getQueryData<{ pages: { data: typeof virtual[] }[] }>(knowledgeKeys.latest())!
  assert.deepEqual(latest.pages[0].data[0].home.parentPath.map(parent => parent.id),[id(21),page.id])
  cacheKnowledgePage(cache,page.id,null)
  assert.deepEqual(cache.getQueryData(knowledgeKeys.sharedSubtree(id(2),page.id)),[])
}))

test('a notification waits for the initial tree read and then replaces only its exact row', () => withCache(async cache => {
  let finishInitial!: (rows: typeof page[]) => void
  const initial = cache.fetchQuery({ queryKey: knowledgeKeys.pageSummaries(page.spaceId),
    queryFn: () => new Promise<typeof page[]>(resolve => { finishInitial = resolve }),
  })
  let reads = 0
  mock.method(globalThis, 'fetch', async () => {
    reads += 1
    return new Response(JSON.stringify({ data: { ...result, page: { ...page, title: 'Current after initial read' } } }))
  })
  const api = createApiClient({ baseUrl: 'http://localhost', token: 'test' })
  const refresh = refreshKnowledgeDirectory(cache, api, { kind: 'knowledge-page', id: page.id, spaceId: page.spaceId })
  assert.equal(reads,0)
  finishInitial([page])
  await initial
  await refresh
  assert.equal(reads,1)
  assert.equal(cache.getQueryData<typeof page[]>(knowledgeKeys.pageSummaries(page.spaceId))![0].title,
    'Current after initial read')
  assert.equal(cache.getQueryState(knowledgeKeys.pageSummaries(page.spaceId))?.isInvalidated,false)
}))


test('folder metadata updates the cached Get Info location of its loaded descendants', () => withCache(cache => {
  const info = childInfo()
  cache.setQueryData(knowledgeKeys.pageInfo(info.id), info)
  cacheKnowledgePage(cache, page.id, { ...result, page: { ...page, title: 'Renamed folder' } })
  assert.equal(cache.getQueryData<typeof info>(knowledgeKeys.pageInfo(info.id))?.home.parentPath[0].title,
    'Renamed folder')
}))

test('space denial rechecks only loaded pages and retains independently granted page shares', () => withCache(async cache => {
  cache.setQueryData(knowledgeKeys.sharedSubtree(page.spaceId, page.id), [page])
  cache.setQueryData(knowledgeKeys.page(page.id), { ...page, latestVersion: { body: 'Independently shared body' } })
  const paths: string[] = []
  mock.method(globalThis, 'fetch', async (url: string) => {
    paths.push(url)
    return url.includes('/directory/spaces/') ? new Response('{}', { status: 403 })
      : new Response(JSON.stringify({ data: { ...result, listInSpace: false } }))
  })
  const api = createApiClient({ baseUrl: 'http://localhost', token: 'test' })
  await refreshKnowledgeDirectory(cache, api, { kind: 'knowledge-space', id: page.spaceId })
  assert.deepEqual(paths, [`http://localhost/api/v1/knowledge/directory/spaces/${page.spaceId}`,
    `http://localhost/api/v1/knowledge/directory/pages/${page.id}`])
  assert.equal(cache.getQueryData<typeof page[]>(knowledgeKeys.sharedSubtree(page.spaceId, page.id))?.[0].id, page.id)
  assert.equal(cache.getQueryData<{ latestVersion: { body: string } }>(knowledgeKeys.page(page.id))?.latestVersion.body,
    'Independently shared body')
  assert.equal(cache.getQueryData(knowledgeKeys.pageDirectory(page.id)),true)
}))


test('revoking a shared folder retires the already loaded descendant body and rechecks its grant', () => withCache(async cache => {
  const child = { ...page, id: id(7), parentPageId: page.id, kind: 'document' as const }
  cache.setQueryData(knowledgeKeys.sharedSubtree(page.spaceId, page.id), [page,child])
  cache.setQueryData(knowledgeKeys.page(child.id), { ...child, latestVersion: { body: 'Private body' } })
  const paths: string[] = []
  mock.method(globalThis, 'fetch', async (url: string) => {
    paths.push(url)
    return new Response('{}', { status: 403 })
  })
  const api = createApiClient({ baseUrl: 'http://localhost', token: 'test' })
  await refreshKnowledgeDirectory(cache, api, { kind: 'knowledge-page', id: page.id, spaceId: page.spaceId })
  assert.deepEqual(paths, [`http://localhost/api/v1/knowledge/directory/pages/${page.id}`,
    `http://localhost/api/v1/knowledge/directory/pages/${child.id}`])
  assert.equal(cache.getQueryData(knowledgeKeys.page(child.id)),null)
  assert.deepEqual(cache.getQueryData(knowledgeKeys.sharedSubtree(page.spaceId, page.id)),[])
}))


test('a folder event settles an initial descendant Get Info read before repairing its location', () => withCache(async cache => {
  const info = childInfo()
  let finish!: (value: typeof info) => void
  const initial = cache.fetchQuery({ queryKey: knowledgeKeys.pageInfo(info.id),
    queryFn: () => new Promise<typeof info>(resolve => { finish = resolve }),
  })
  let reads = 0
  mock.method(globalThis, 'fetch', async () => {
    reads += 1
    return new Response(JSON.stringify({ data: { ...result, page: { ...page, title: 'Current folder caption' } } }))
  })
  const api = createApiClient({ baseUrl: 'http://localhost', token: 'test' })
  const refresh = refreshKnowledgeDirectory(cache, api, { kind: 'knowledge-page', id: page.id, spaceId: page.spaceId })
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(reads,0)
  finish(info)
  await initial
  await refresh
  assert.equal(cache.getQueryData<typeof info>(knowledgeKeys.pageInfo(info.id))?.home.parentPath[0].title,
    'Current folder caption')
}))


test('a delayed committed writer result reads current metadata without reloading a directory', () => withCache(async cache => {
  cache.setQueryData(knowledgeKeys.pageSummaries(page.spaceId), [page])
  cache.setQueryData(knowledgeKeys.page(page.id), { ...page, latestVersion: { body: 'Open editor body' } })
  const paths: string[] = []
  mock.method(globalThis, 'fetch', async (url: string) => {
    paths.push(url)
    return new Response(JSON.stringify({ data: { ...result, page: { ...page, title: 'Newer remote title' } } }))
  })
  const api = createApiClient({ baseUrl: 'http://localhost', token: 'test' })
  const delayed = { ...page, title: 'Delayed HTTP writer title' }
  await refreshWrittenKnowledgePage(cache, api, delayed)
  assert.equal(cache.getQueryData<typeof page[]>(knowledgeKeys.pageSummaries(page.spaceId))?.[0].title,'Newer remote title')
  assert.deepEqual(paths,[`http://localhost/api/v1/knowledge/directory/pages/${page.id}`])
  assert.equal(cache.getQueryState(knowledgeKeys.pageSummaries(page.spaceId))?.isInvalidated,false)
  assert.equal(cache.getQueryState(knowledgeKeys.page(page.id))?.isInvalidated,false)
}))

test('committed content stays successful after a failed display read and refreshes only its document', () => withCache(async cache => {
  cache.setQueryData(knowledgeKeys.pageSummaries(page.spaceId), [page])
  cache.setQueryData(knowledgeKeys.page(page.id), page)
  cache.setQueryData(knowledgeKeys.versions(page.id), [])
  mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 503 }))
  const api = createApiClient({ baseUrl: 'http://localhost', token: 'test' })
  await assert.doesNotReject(refreshWrittenKnowledgePage(cache, api, page, true))
  assert.equal(cache.getQueryState(knowledgeKeys.page(page.id))?.isInvalidated,true)
  assert.equal(cache.getQueryState(knowledgeKeys.versions(page.id))?.isInvalidated,true)
  assert.equal(cache.getQueryState(knowledgeKeys.pageSummaries(page.spaceId))?.isInvalidated,false)
}))

test('a mounted shared document tracks the current item grant independently of the space list', () => {
  const cache = new QueryClient()
  const key = knowledgeKeys.itemAccess(page.id)
  const share = { ...result, listInSpace: false, canEditSharedPage: false }
  cache.setQueryData(key, share)
  cache.setQueryData(knowledgeKeys.pageSummaries(page.spaceId), [])
  cacheKnowledgePage(cache, page.id, { ...share, canEditSharedPage: true })
  assert.equal(cache.getQueryData<KnowledgeDirectoryPage>(key)?.canEditSharedPage, true)
  assert.deepEqual(cache.getQueryData(knowledgeKeys.pageSummaries(page.spaceId)), [])
  cacheKnowledgePage(cache, page.id, null)
  assert.equal(cache.getQueryData(key), null)
  cache.clear()
})

test('archiving a page retires it locally and absorbs its realtime echo without firing a 404 directory fetch', () => withCache(async cache => {
  const child = { ...page, id: id(7), kind: 'document' as const, parentPageId: page.id, title: 'Child doc' }
  cache.setQueryData(knowledgeKeys.pageSummaries(page.spaceId), [page, child])
  cache.setQueryData(knowledgeKeys.page(page.id), page)
  cache.setQueryData(knowledgeKeys.page(child.id), child)

  const paths: string[] = []
  mock.method(globalThis, 'fetch', async (url: string) => {
    paths.push(url)
    return new Response('{}', { status: 404 })
  })

  await retireArchivedKnowledgePage(cache, { id: page.id, spaceId: page.spaceId })
  assert.deepEqual(paths, [])
  assert.deepEqual(cache.getQueryData(knowledgeKeys.pageSummaries(page.spaceId)), [])
  assert.equal(cache.getQueryData(knowledgeKeys.page(page.id)), null)
  assert.equal(cache.getQueryData(knowledgeKeys.page(child.id)), null)

  const api = createApiClient({ baseUrl: 'http://localhost', token: 'test' })
  await refreshKnowledgeDirectory(cache, api, { kind: 'knowledge-page', id: page.id, spaceId: page.spaceId })
  await refreshWrittenKnowledgePage(cache, api, { id: page.id, spaceId: page.spaceId, status: 'archived' })
  assert.deepEqual(paths, [])
}))
