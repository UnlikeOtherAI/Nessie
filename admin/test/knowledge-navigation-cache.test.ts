import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { KnowledgePageSummarySchema } from '@nessie/schemas'
import { projectCachedRead } from '../src/providers/read-cache-policy'
import { createReadQueryCache, READ_CACHE_KEY } from '../src/lib/read-query-cache'
import { knowledgeKeys } from '../src/facades/knowledge/keys'
import { restoreKnowledgeRoot, restoreKnowledgePages, restoreKnowledgeSpace } from '../src/facades/knowledge/navigation-cache'
import { cacheKnowledgePage } from '../src/facades/knowledge/directory-cache'

const id = (n: number) => `84000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const at = '2026-11-07T10:00:00.000Z'
const forbidden = 'PRIVATE_CONTENT_AND_AUTHORITY_SENTINEL'
const space = { id: id(1), spaceId: id(1), name: 'Documents', organizationId: id(2), projectId: id(3),
  ownerAgentId: null, visibility: 'private', createdAt: at, updatedAt: at, projectName: 'Delivery',
  canWrite: true, canManageAccess: true, writeRestricted: false, createdBy: id(4),
  description: forbidden, metadata: { value: forbidden }, memberUserIds: [id(4)], memberAgentIds: [id(5)],
  sourceRef: forbidden, visibilityReason: forbidden, policyChainTrace: [forbidden] }
const page = KnowledgePageSummarySchema.parse({ id: id(6), spaceId: space.id, title: 'Quarterly plan',
  parentPageId: id(7), kind: 'document', summary: forbidden, metadata: { value: forbidden }, position: 0,
  status: 'draft', labels: [], latestVersion: null, publishedVersion: null, publishedVersionId: null,
  childPageIds: [], revision: 18, visibility: 'private', sensitivityTier: 'normal', taskId: null,
  organizationId: id(2), projectId: id(3), createdBy: id(4), deletedAt: null, createdAt: at, updatedAt: at,
  sourceRef: forbidden, visibilityReason: forbidden, policyChainTrace: [forbidden] })
const root = { myDocuments: space, projects: [{ projectId: id(3), projectName: 'Delivery', space }],
  agentHomes: [], shared: [space], agentHomesTruncated: false, sharedTruncated: false, sharedWithMeCount: 1 }

test('saved document navigation strips bodies, arbitrary metadata, revisions, memberships and permissions', () => {
  const values = [projectCachedRead(knowledgeKeys.rootNavigation, root),
    projectCachedRead(knowledgeKeys.spaceNavigation(space.id), space),
    projectCachedRead(knowledgeKeys.projectDocumentsNavigation(id(3)), space),
    projectCachedRead(knowledgeKeys.pageNavigation(space.id), [{ ...page,
      latestVersion: { body: forbidden }, publishedVersion: { body: forbidden } }])]
  for (const value of values) {
    assert.notEqual(value, undefined)
    const raw = JSON.stringify(value)
    assert(!raw.includes(forbidden))
    for (const key of ['canWrite', 'canManageAccess', 'memberUserIds', 'memberAgentIds', 'metadata',
      'latestVersion', 'publishedVersion', 'revision', 'sourceRef', 'visibilityReason', 'policyChainTrace']) {
      assert(!raw.includes(`"${key}"`), key)
    }
  }
  assert.equal(projectCachedRead(knowledgeKeys.root, root), undefined)
  assert.equal(projectCachedRead(knowledgeKeys.space(space.id), space), undefined)
  assert.equal(projectCachedRead(knowledgeKeys.pageSummaries(space.id), [page]), undefined)
  assert.equal(projectCachedRead(knowledgeKeys.page(page.id), page), undefined)
})

test('restored document snapshots cannot seed canonical queries or enable edits', () => {
  const values = new Map<string, string>()
  const storage = { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) } }
  const open = () => {
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
    const cache = createReadQueryCache({ queryClient: client, storage: () => storage, project: projectCachedRead })
    cache.activate('same-team'); cache.start()
    return { client, cache }
  }
  const first = open()
  first.client.setQueryData(knowledgeKeys.rootNavigation, root)
  first.client.setQueryData(knowledgeKeys.spaceNavigation(space.id), space)
  first.client.setQueryData(knowledgeKeys.pageNavigation(space.id), [page])
  first.cache.stop(); first.client.clear()
  const next = open()
  try {
    assert(next.client.getQueryData(knowledgeKeys.rootNavigation))
    assert.equal(next.client.getQueryData(knowledgeKeys.root), undefined)
    assert.equal(next.client.getQueryData(knowledgeKeys.space(space.id)), undefined)
    assert.equal(next.client.getQueryData(knowledgeKeys.pageSummaries(space.id)), undefined)
    const root = restoreKnowledgeRoot(next.client.getQueryData(knowledgeKeys.rootNavigation)!)
    const restoredSpace = restoreKnowledgeSpace(next.client.getQueryData(knowledgeKeys.spaceNavigation(space.id))!)!
    assert.equal(root.myDocuments.canWrite, false)
    assert.equal(restoredSpace.canManageAccess, false)
    const restored = restoreKnowledgePages(next.client.getQueryData(knowledgeKeys.pageNavigation(space.id))!)
    assert.equal(restored[0].title, page.title)
    assert.equal(restored[0].latestVersion, null)
    assert.equal(restored[0].metadata, null)
    assert.equal(restored[0].publishedReadOnly, true)
    assert(!values.get(READ_CACHE_KEY)?.includes(forbidden))
    next.cache.activate('other-team')
    assert.equal(next.client.getQueryData(knowledgeKeys.rootNavigation), undefined)
  } finally { next.cache.stop(); next.client.clear() }
})

test('virtual document snapshots retain one page and location, while shares and profiles remain live', () => {
  const virtual = { ...page, mime: null, sizeBytes: null, indexing: { state: 'not_applicable' },
    home: { spaceId: space.id, spaceName: space.name, rootKind: 'personal', projectId: id(3),
      projectName: 'Delivery', ownerAgentId: null, parentPath: [] },
    access: 'edit', sharedByUserId: id(4), sharedAt: at, author: { email: forbidden } }
  for (const key of [knowledgeKeys.latestNavigation(), knowledgeKeys.sharedNavigation]) {
    const value = projectCachedRead(key, { pages: [{ data: [virtual] }, { data: [virtual] }], pageParams: [undefined, 'next'] })
    assert(value && typeof value === 'object' && 'pages' in value)
    assert.equal((value.pages as unknown[]).length, 1)
    const raw = JSON.stringify(value)
    for (const field of [forbidden, '"access"', '"sharedByUserId"', '"metadata"', '"latestVersion"']) assert(!raw.includes(field))
    assert(raw.includes('Quarterly plan'))
  }
})

test('live shared-folder summaries keep entitled descendants and exclude other folder rows', () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
  const shared = knowledgeKeys.sharedPageSummaries(space.id, id(7))
  const saved = knowledgeKeys.pageNavigation(space.id, id(7))
  const home = { spaceId: space.id, spaceName: space.name, rootKind: 'personal' as const, projectId: id(3),
    projectName: 'Delivery', ownerAgentId: null, parentPath: [{ id: id(7), title: 'Shared folder' }] }
  try {
    for (const key of [shared, saved]) client.setQueryData(key, [page])
    cacheKnowledgePage(client, page.id, { page: { ...page, title: 'Renamed plan' }, home, listInSpace: false, shared: null })
    for (const key of [shared, saved]) assert.equal(client.getQueryData<typeof page[]>(key)![0].title, 'Renamed plan')
    const outside = { ...page, id: id(8), parentPageId: null }
    cacheKnowledgePage(client, outside.id, {
      page: outside, home: { ...home, parentPath: [] }, listInSpace: true, shared: null,
    })
    for (const key of [shared, saved]) {
      assert.deepEqual(client.getQueryData<typeof page[]>(key)!.map(row => row.id), [page.id])
    }
    cacheKnowledgePage(client, id(7), null)
    for (const key of [shared, saved]) assert.deepEqual(client.getQueryData(key), [])
  } finally { client.clear() }
})
