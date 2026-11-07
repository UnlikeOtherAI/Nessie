import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { createApiClient } from '@nessie/client-core'
import { KnowledgePageSummarySchema } from '@nessie/schemas'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { refreshKnowledgeDirectory } from '../src/facades/knowledge/directory-realtime'
import { knowledgeKeys } from '../src/facades/knowledge/keys'
import { channelKeys } from '../src/facades/channels/keys'
import { userKeys } from '../src/facades/users/keys'
import { reconcileChannelDocuments } from '../src/facades/navigation-directory/recovery'

const id = (n: number) => `84000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const stamp = '2026-11-07T10:00:00.000Z'
const page = KnowledgePageSummarySchema.parse({ id: id(1), spaceId: id(2), title: 'Old title', kind: 'folder',
  summary: null, metadata: null, parentPageId: null, position: 0, status: 'draft', labels: [], latestVersion: null,
  publishedVersion: null, publishedVersionId: null, childPageIds: [], revision: 1, organizationId: id(3),
  projectId: id(4), visibility: 'project', sensitivityTier: 'normal', taskId: null, createdBy: id(5), deletedAt: null,
  createdAt: stamp, updatedAt: stamp, sourceRef: 'kb://test', visibilityReason: 'Allowed', policyChainTrace: [] })
const directory = { page: { ...page, title: 'Current title' }, listInSpace: true, shared: null,
  home: { spaceId: page.spaceId, spaceName: 'Documents', rootKind: 'project', projectId: id(4),
    projectName: 'Delivery', ownerAgentId: null, parentPath: [] } }
const event = { kind: 'knowledge-page' as const, id: page.id, spaceId: page.spaceId }
const admit = (teamId = id(6)) => activateTeamContent({ apiOrigin: 'http://localhost', userId: id(5),
  organizationId: id(3), teamId })
const client = () => new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
const response = () => new Response(JSON.stringify({ data: directory }))
const flush = () => new Promise<void>(resolve => setImmediate(resolve))

for (const switchTeam of [false, true]) test(`a failed metadata read ${switchTeam ? 'retires with its team' : 'recovers without another event'}`,
  async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const cache = client()
    admit()
    let reads = 0
    const fetch = t.mock.method(globalThis, 'fetch', async () => ++reads === 1
      ? new Response('{}', { status: 503 }) : response())
    const api = createApiClient({ baseUrl: 'http://localhost', token: 'fixture' })
    cache.setQueryData(knowledgeKeys.pageSummaries(page.spaceId), [page])
    try {
      await assert.rejects(refreshKnowledgeDirectory(cache, api, event))
      if (switchTeam) admit(id(7))
      t.mock.timers.tick(1_001)
      await flush()
      assert.equal(reads, switchTeam ? 1 : 2)
      assert.equal(cache.getQueryData<typeof page[]>(knowledgeKeys.pageSummaries(page.spaceId))![0].title,
        switchTeam ? 'Old title' : 'Current title')
      t.mock.timers.tick(60_000)
      await flush()
      assert.equal(reads, switchTeam ? 1 : 2, 'successful or retired work stops retrying')
    } finally { retireTeamContent(); cache.clear(); fetch.mock.restore() }
  })

test('retry and a new subscriber share the exact reader and its pending result', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const cache = client()
  admit()
  let reads = 0
  let finish!: (response: Response) => void
  t.mock.method(globalThis, 'fetch', () => ++reads === 1 ? Promise.resolve(new Response('{}', { status: 503 }))
    : new Promise<Response>(resolve => { finish = resolve }))
  const api = createApiClient({ baseUrl: 'http://localhost', token: 'fixture' })
  cache.setQueryData(knowledgeKeys.pageSummaries(page.spaceId), [page])
  try {
    await assert.rejects(refreshKnowledgeDirectory(cache, api, event))
    t.mock.timers.tick(1_001)
    await flush()
    const first = refreshKnowledgeDirectory(cache, api, event)
    const second = refreshKnowledgeDirectory(cache, api, event)
    assert.equal(first, second)
    finish(response())
    await first
    assert.equal(reads, 2)
  } finally { retireTeamContent(); cache.clear() }
})

test('reconnection refreshes mounted channel/docs reads and marks inactive content stale without touching people', async () => {
  const cache = client()
  admit()
  let channelReads = 0
  let documentReads = 0
  let peopleReads = 0
  const observers = [
    new QueryObserver(cache, { queryKey: channelKeys.all, staleTime: Infinity, initialData: [],
      queryFn: async () => { channelReads++; return [] } }),
    new QueryObserver(cache, {
      queryKey: knowledgeKeys.pageSummaries(page.spaceId), staleTime: Infinity, initialData: [page],
      queryFn: async () => { documentReads++; return [{ ...page, title: 'Current title' }] } }),
    new QueryObserver(cache, { queryKey: userKeys.all, staleTime: Infinity, initialData: [],
      queryFn: async () => { peopleReads++; return [] } }),
  ]
  const stops = observers.map(observer => observer.subscribe(() => undefined))
  cache.setQueryData(knowledgeKeys.page(id(8)), page)
  try {
    await reconcileChannelDocuments(cache)
    assert.equal(channelReads, 1)
    assert.equal(documentReads, 1)
    assert.equal(peopleReads, 0)
    assert.equal(cache.getQueryState(knowledgeKeys.page(id(8)))?.isInvalidated, true)
  } finally { stops.forEach(stop => stop()); retireTeamContent(); cache.clear() }
})
