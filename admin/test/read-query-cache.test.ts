import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import type { MeResponse } from '@nessie/schemas'
import {
  createReadQueryCache, purgeAllReadCacheKeys, purgeLegacyReadCacheKeys,
  READ_CACHE_KEY, READ_CACHE_MAX_AGE, READ_CACHE_MAX_CHARS,
} from '../src/lib/read-query-cache.js'
import { projectCachedRead, readCacheScope, readCacheScopeForSession } from '../src/providers/read-cache-policy.js'
import { projectKeys } from '../src/facades/projects/keys.js'
import { threadKeys } from '../src/facades/threads/keys.js'
import { taskKeys } from '../src/facades/tasks/keys.js'
import { agentKeys } from '../src/facades/agents/keys.js'
import { SIDEBAR_TREE_PAGE_SIZE } from '../src/components/features/agents/conversations/sidebar-tree-window.js'
import { favoriteKeys } from '../src/facades/favorites/keys.js'

const createStore = () => {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  }
}
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
const NOW = 1_800_000_000_000
const project = {
  id: '11111111-1111-4111-8111-111111111111',
  organizationId: '22222222-2222-4222-8222-222222222222',
  name: 'Saved project', avatarEmoji: null, avatarAttachmentId: null,
  memberCount: 1, createdAt: '2026-09-26T00:00:00.000Z',
}
const harness = (storage = createStore(), now = NOW) => {
  const queryClient = client()
  const cache = createReadQueryCache({
    queryClient, storage: () => storage, project: projectCachedRead, now: () => now,
  })
  cache.start()
  cache.activate('account-a')
  return { queryClient, cache, storage }
}
const save = () => {
  const state = harness()
  state.queryClient.setQueryData(projectKeys.all, [project], { updatedAt: NOW })
  state.cache.stop()
  return state.storage
}

test('reload renders the exact cached project immediately and revalidates even Infinity-fresh reads', async () => {
  const { cache, queryClient } = harness(save())
  let resolve: ((data: typeof project[]) => void) | undefined
  const observer = new QueryObserver(queryClient, {
    queryKey: projectKeys.all,
    queryFn: () => new Promise<typeof project[]>((done) => { resolve = done }),
    staleTime: Infinity,
  })
  const unsubscribe = observer.subscribe(() => undefined)
  assert.deepEqual(observer.getCurrentResult().data, [project])
  assert.equal(observer.getCurrentResult().isLoading, false)
  assert.equal(observer.getCurrentResult().isFetching, true)
  resolve?.([{ ...project, name: 'Updated project' }])
  await new Promise((done) => setTimeout(done, 0))
  assert.equal(observer.getCurrentResult().data?.[0]?.name, 'Updated project')
  unsubscribe()
  cache.stop()
  queryClient.clear()
})

test('snapshots exclude private content, membership decisions and malformed records', () => {
  const { cache, queryClient, storage } = harness()
  queryClient.setQueryData(projectKeys.all, [project], { updatedAt: NOW })
  queryClient.setQueryData(projectKeys.members(project.id), [{ role: 'owner' }], { updatedAt: NOW })
  queryClient.setQueryData(threadKeys.messages('room'), { content: 'Private message' }, { updatedAt: NOW })
  queryClient.setQueryData(taskKeys.checklist('ticket'), { result: 'Private research' }, { updatedAt: NOW })
  queryClient.setQueryData(projectKeys.boards(project.id), [{ invalid: true }], { updatedAt: NOW })
  cache.stop()
  const raw = storage.getItem(READ_CACHE_KEY) ?? ''
  assert.equal(JSON.parse(raw).entries.length, 1)
  assert.ok(!raw.includes('Private'))
  queryClient.clear()
})

test('an agent DM\'s summary restores by name only, as the first page of the same list', () => {
  const agentId = '33333333-3333-4333-8333-333333333333'
  const channelId = '44444444-4444-4444-8444-444444444444'
  const conversation = {
    id: '55555555-5555-4555-8555-555555555555', agentId, title: 'Quarterly numbers',
    titleIsDefault: false, isGeneral: false,
    channel: { id: channelId, label: 'CTO', type: 'dm', systemChannelType: null, projectName: null },
    startedByUserId: null, lastActivityAt: '2026-09-26T00:00:00.000Z',
    lastMessagePreview: 'Private message body', unreadCount: 2,
    activeRun: {
      id: '66666666-6666-4666-8666-666666666666', status: 'running', startedAt: null, progressLine: 'Private progress',
    },
    lastRunOutcome: null, ticket: null, document: null, createdAt: '2026-09-26T00:00:00.000Z',
  }
  const sidebarKey = agentKeys.sidebarConversations(agentId, channelId, SIDEBAR_TREE_PAGE_SIZE)
  const pages = (page: number) => ({
    data: [conversation], meta: { hasMore: page === 0, nextCursor: page === 0 ? 'next' : null, prevCursor: null },
  })
  const first = harness()
  first.queryClient.setQueryData(sidebarKey, { pages: [pages(0), pages(1)], pageParams: [undefined, 'next'] },
    { updatedAt: NOW })
  first.queryClient.setQueryData(favoriteKeys.all, [
    { targetId: agentId, targetType: 'agent', createdAt: '2026-09-26T00:00:00.000Z' },
  ], { updatedAt: NOW })
  // Another agent-family read with a room-like shape that is not the list.
  first.queryClient.setQueryData(agentKeys.suggestions(agentId, channelId), { questions: ['Private idea'] },
    { updatedAt: NOW })
  // What a person typed into the DM column's search is theirs, not the menu's.
  const searchedKey = agentKeys.roomConversations(agentId, channelId, 30, 'Private search')
  first.queryClient.setQueryData(searchedKey, { pages: [pages(1)], pageParams: [undefined] }, { updatedAt: NOW })
  first.cache.stop()
  const raw = first.storage.getItem(READ_CACHE_KEY) ?? ''
  assert.ok(!raw.includes('Private'), 'no preview, progress line, suggestion or search reaches the disk')

  const reloaded = harness(first.storage)
  const restored = reloaded.queryClient.getQueryData(sidebarKey) as {
    pages: Array<{ data: Array<typeof conversation>, meta: unknown }>, pageParams: unknown[]
  }
  assert.equal(restored.pages.length, 1)
  assert.deepEqual(restored.pageParams, [undefined])
  assert.equal(restored.pages[0]?.data[0]?.title, 'Quarterly numbers')
  assert.equal(restored.pages[0]?.data[0]?.unreadCount, 2)
  assert.equal(restored.pages[0]?.data[0]?.lastMessagePreview, undefined)
  assert.equal(restored.pages[0]?.data[0]?.activeRun, undefined)
  assert.deepEqual(reloaded.queryClient.getQueryData(favoriteKeys.all),
    [{ targetId: agentId, targetType: 'agent', createdAt: '2026-09-26T00:00:00.000Z' }])
  reloaded.cache.stop()
  reloaded.queryClient.clear()
  first.queryClient.clear()
})

test('a different account, expired snapshot, future date, or malformed storage restores nothing', () => {
  for (const mode of ['account', 'expired', 'future', 'corrupt', 'version']) {
    const storage = save()
    const raw = JSON.parse(storage.getItem(READ_CACHE_KEY)!)
    if (mode === 'account') raw.scope = 'another-account'
    if (mode === 'future') raw.entries[0].updatedAt = NOW + 1
    if (mode === 'version') raw.version = 900
    storage.setItem(READ_CACHE_KEY, mode === 'corrupt' ? '{' : JSON.stringify(raw))
    const state = harness(storage, mode === 'expired' ? NOW + READ_CACHE_MAX_AGE : NOW)
    assert.equal(state.queryClient.getQueryData(projectKeys.all), undefined, mode)
    state.cache.stop()
    state.queryClient.clear()
  }
})

test('logout fences scheduled saves and late completions before clearing memory', () => {
  const { cache, queryClient, storage } = harness(save())
  queryClient.setQueryData(projectKeys.all, [project], { updatedAt: NOW })
  cache.clear()
  queryClient.setQueryData(projectKeys.all, [{ ...project, name: 'Late old response' }], { updatedAt: NOW })
  cache.flush()
  cache.stop()
  assert.equal(storage.getItem(READ_CACHE_KEY), null)
  queryClient.clear()
})

test('server denial removes stale content and its disk copy; a network failure preserves the last read', async () => {
  for (const status of [403, 404, 500]) {
    const { cache, queryClient, storage } = harness(save())
    await assert.rejects(queryClient.fetchQuery({
      queryKey: projectKeys.all,
      queryFn: () => Promise.reject(Object.assign(new Error('read failed'), { status })),
    }))
    assert.equal(queryClient.getQueryData(projectKeys.all) !== undefined, status === 500)
    cache.stop()
    const raw = storage.getItem(READ_CACHE_KEY)
    assert.equal(raw ? JSON.parse(raw).entries.length : 0, status === 500 ? 1 : 0)
    queryClient.clear()
  }
})

test('storage denial never prevents live query use', () => {
  const queryClient = client()
  const cache = createReadQueryCache({
    queryClient, project: projectCachedRead,
    storage: () => { throw new Error('storage denied') }, now: () => NOW,
  })
  cache.start()
  assert.doesNotThrow(() => cache.activate('account-a'))
  queryClient.setQueryData(projectKeys.all, [project], { updatedAt: NOW })
  assert.doesNotThrow(cache.stop)
  assert.deepEqual(queryClient.getQueryData(projectKeys.all), [project])
  queryClient.clear()
})

test('oversized entries cannot crowd smaller reads out of the bounded snapshot', () => {
  const { cache, queryClient, storage } = harness()
  queryClient.setQueryData(projectKeys.all, [{ ...project, description: 'x'.repeat(READ_CACHE_MAX_CHARS) }],
    { updatedAt: NOW })
  queryClient.setQueryData(projectKeys.boards(project.id), [], { updatedAt: NOW })
  cache.stop()
  const raw = storage.getItem(READ_CACHE_KEY)!
  assert.ok(raw.length <= READ_CACHE_MAX_CHARS)
  assert.deepEqual(JSON.parse(raw).entries.map((entry: { key: unknown }) => entry.key),
    [projectKeys.boards(project.id)])
  queryClient.clear()
})

test('quota failure removes the old snapshot while memory remains usable', () => {
  const storage = save()
  const queryClient = client()
  const cache = createReadQueryCache({
    queryClient, now: () => NOW, project: projectCachedRead,
    storage: () => ({ ...storage, setItem: () => { throw new Error('quota exceeded') } }),
  })
  cache.activate('account-a')
  queryClient.setQueryData(projectKeys.all, [{ ...project, name: 'Changed before quota failure' }], { updatedAt: NOW })
  cache.flush()
  assert.equal(storage.getItem(READ_CACHE_KEY), null)
  assert.equal((queryClient.getQueryData(projectKeys.all) as typeof project[])[0]?.name, 'Changed before quota failure')
  cache.stop()
  queryClient.clear()
})

test('scope follows server, person, tenant and entitlements, but ignores token rotation and display names', () => {
  const me = {
    user: { id: 'person', roleIds: ['member'], superAdmin: false, displayName: 'First' },
    context: { organizationId: 'org', projectId: 'project', teamId: 'team' },
    memberships: [{ organizationId: 'org', role: 'member', projects: [] }],
  } as unknown as MeResponse
  const scope = readCacheScope('https://server-a', me)
  assert.equal(readCacheScope('https://server-a', { ...me, user: { ...me.user, displayName: 'Renamed' } }), scope)
  assert.notEqual(readCacheScope('https://server-b', me), scope)
  assert.notEqual(readCacheScope('https://server-a', { ...me, user: { ...me.user, id: 'other' as never } }), scope)
  assert.notEqual(readCacheScope('https://server-a', { ...me, context: { ...me.context, teamId: 'other' as never } }), scope)
  assert.equal(readCacheScope('https://server-a', { ...me, user: { ...me.user, roleIds: ['owner'] } }), scope)
})

test('bound activation purges prior sensitive read snapshots and preserves product drafts', () => {
  const bound = {
    user: { id: 'person', roleIds: ['member'], superAdmin: false, displayName: 'First' },
    context: { organizationId: 'org', projectId: 'project', teamId: 'team' },
    auth: { providerId: 'uoa', providerType: 'uoa' }, memberships: [{ organizationId: 'org', role: 'member', projects: [] }],
  } as unknown as MeResponse
  const local = {
    user: { id: 'local-person', roleIds: ['member'], superAdmin: false },
    context: { organizationId: 'local-org', projectId: 'local-project', teamId: 'local-team' },
    auth: { providerId: 'local', providerType: 'local-bootstrap' },
    memberships: [{ organizationId: 'local-org', role: 'member', projects: [] }],
  } as unknown as MeResponse
  const localKey = `nessie.content.v1:local-scope:${READ_CACHE_KEY}`
  const localSnapshot = JSON.stringify({
    version: 2,
    scope: readCacheScopeForSession('https://server-a', local),
    entries: [],
  })
  const unknownSnapshot = (scope: string) => JSON.stringify({
    version: 2,
    scope: JSON.stringify(['unproven-install', scope]),
    entries: [],
  })
  assert.equal(readCacheScopeForSession('https://server-a', bound), '')
  const values = new Map<string, string>([
    ['nessie.read-cache.v1', 'legacy profile snapshot'],
    ['nessie.content.v1:inactive-a:nessie.read-cache.v1', 'inactive legacy role snapshot'],
    ['nessie.content.v1:inactive-b:nessie.read-cache.v1', 'inactive legacy profile snapshot'],
    [`nessie.content.v1:inactive-a:${READ_CACHE_KEY}`, unknownSnapshot('inactive-a')],
    [`nessie.content.v1:inactive-b:${READ_CACHE_KEY}`, unknownSnapshot('inactive-b')],
    [`nessie.content.v1:inactive-c:${READ_CACHE_KEY}`, 'malformed old read snapshot'],
    [localKey, localSnapshot],
    ['nessie.content.v1:inactive-a:nessie.draft.v1', 'person-authored draft'],
  ])
  const storage = { get length() { return values.size },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) } }
  purgeLegacyReadCacheKeys(storage)
  assert.equal(values.has('nessie.content.v1:inactive-a:nessie.read-cache.v1'), false)
  assert.equal(values.has('nessie.content.v1:inactive-b:nessie.read-cache.v1'), false)
  assert.equal(values.has('nessie.content.v1:inactive-a:nessie.draft.v1'), true)
  const queryClient = client()
  const cache = createReadQueryCache({ queryClient, storage: () => storage,
    project: projectCachedRead, purgeLegacy: () => purgeLegacyReadCacheKeys(storage),
    purgeAll: () => purgeAllReadCacheKeys(storage), now: () => NOW })
  cache.activate(readCacheScopeForSession('https://server-a', bound))
  assert.equal(values.has(`nessie.content.v1:inactive-a:${READ_CACHE_KEY}`), false,
    'a valid v2 snapshot without local-install provenance is removed at bound activation')
  assert.equal(values.has(`nessie.content.v1:inactive-b:${READ_CACHE_KEY}`), false,
    'the same purge covers another inactive account scope immediately')
  assert.equal(values.has(`nessie.content.v1:inactive-c:${READ_CACHE_KEY}`), false,
    'malformed v2 snapshots are removed at bound activation')
  cache.activate(readCacheScopeForSession('https://server-a', bound))
  assert.equal(values.has('nessie.read-cache.v1'), false)
  assert.equal(values.has(`nessie.content.v1:inactive-a:${READ_CACHE_KEY}`), false,
    'an old v2 snapshot without provenance is not trusted')
  assert.equal(values.has(localKey), false,
    'an authority switch removes even an explicitly local snapshot')
  cache.clear()
  assert.equal(values.has(localKey), false)
  assert.equal(values.has(READ_CACHE_KEY), false)
  assert.equal(values.has('nessie.content.v1:inactive-a:nessie.draft.v1'), true)
  cache.stop()
  queryClient.clear()
})

test('local read snapshots remain scoped by the local entitlement grant', () => {
  const me = {
    user: { id: 'person', roleIds: ['member'], superAdmin: false },
    context: { organizationId: 'org', projectId: 'project', teamId: 'team' },
    auth: { providerId: 'local', providerType: 'local-bootstrap' },
    memberships: [{ organizationId: 'org', role: 'member', projects: [] }],
  } as unknown as MeResponse
  const scope = readCacheScopeForSession('https://server-a', me)
  assert.ok(scope.startsWith('["local-install"'), 'canonical local mode gets a persistent read scope')
  assert.notEqual(readCacheScopeForSession('https://server-a', {
    ...me, user: { ...me.user, roleIds: ['owner'] },
  }), scope)
  assert.notEqual(readCacheScopeForSession('https://server-a', {
    ...me, user: { ...me.user, superAdmin: true },
  }), scope)
})

test('a proven local install restores its selected-team safe read snapshot after reload', () => {
  const me = {
    user: { id: 'local-person', roleIds: ['member'], superAdmin: false },
    context: { organizationId: 'local-org', projectId: 'local-project', teamId: 'local-team' },
    auth: { providerId: 'local', providerType: 'local-bootstrap' },
    memberships: [{ organizationId: 'local-org', role: 'member', projects: [] }],
  } as unknown as MeResponse
  const scope = readCacheScopeForSession('https://server-a', me)
  const storage = createStore()
  const first = client()
  const writer = createReadQueryCache({ queryClient: first, storage: () => storage,
    project: projectCachedRead, now: () => NOW })
  writer.activate(scope)
  first.setQueryData(projectKeys.all, [project], { updatedAt: NOW })
  writer.stop()

  const second = client()
  const reader = createReadQueryCache({ queryClient: second, storage: () => storage,
    project: projectCachedRead, now: () => NOW })
  reader.activate(readCacheScopeForSession('https://server-a', me))
  assert.deepEqual(second.getQueryData(projectKeys.all), [project])
  reader.stop()
  first.clear()
  second.clear()
})

test('retiring a query state before any authority was admitted keeps saved local reads available', () => {
  const storage = save()
  const queryClient = client()
  const cache = createReadQueryCache({ queryClient, storage: () => storage,
    project: projectCachedRead, purgeAll: () => purgeAllReadCacheKeys(storage), now: () => NOW })
  cache.clear()
  assert.ok(storage.getItem(READ_CACHE_KEY), 'an initial empty-context cleanup is not an authority switch')
  cache.stop()
  queryClient.clear()
})

test('only the canonical local-bootstrap provider grants disk persistence', () => {
  const base = {
    user: { id: 'person', roleIds: ['member'], superAdmin: false },
    context: { organizationId: 'org', projectId: 'project', teamId: 'team' },
    auth: { providerId: 'local', providerType: 'local-bootstrap' },
    memberships: [{ organizationId: 'org', role: 'member', projects: [] }],
  } as unknown as MeResponse
  const supported = ['oidc', 'saml', 'uoa', 'custom'] as const
  for (const providerType of supported) {
    assert.equal(readCacheScopeForSession('https://server-a', {
      ...base, auth: { providerId: providerType, providerType },
    }), '', `${providerType} must not get a persistent read scope`)
  }
  assert.equal(readCacheScopeForSession('https://server-a', {
    ...base, auth: { providerId: 'custom-local', providerType: 'local-bootstrap' },
  }), '', 'a noncanonical local provider id is not proof of local mode')
  assert.equal(readCacheScopeForSession('https://server-a', {
    ...base, auth: { providerId: 'local', providerType: 'unknown' },
  } as unknown as MeResponse), '', 'unknown provider provenance fails closed')
  assert.equal(readCacheScopeForSession('https://server-a', {
    ...base, auth: undefined,
  } as unknown as MeResponse), '', 'missing provider provenance fails closed')
})

test('authority changes immediately purge every prior scoped v1/v2 read snapshot, keeping drafts', () => {
  const values = new Map<string, string>([
    ['nessie.read-cache.v1', 'legacy'],
    ['nessie.content.v1:old-team:nessie.read-cache.v1', 'legacy scoped'],
    ['nessie.content.v1:old-team:nessie.read-cache.v2', JSON.stringify({ version: 2, scope: 'old', entries: [] })],
    ['nessie.content.v1:older-team:nessie.read-cache.v2', 'malformed'],
    ['nessie.content.v1:old-team:nessie.draft.v1', 'person-authored draft'],
  ])
  const storage = {
    get length() { return values.size },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) } }
  const queryClient = client()
  const cache = createReadQueryCache({ queryClient, storage: () => storage,
    project: projectCachedRead, purgeAll: () => purgeAllReadCacheKeys(storage), now: () => NOW })
  cache.activate('prior-local-scope')
  cache.activate('')
  assert.deepEqual(
    [...values.keys()], ['nessie.content.v1:old-team:nessie.draft.v1'],
  )
  cache.stop()
  queryClient.clear()
})

test('fresh local admission retains only its selected-team snapshot, then retires it on a scope switch', () => {
  const me = {
    user: { id: 'local-person', roleIds: ['member'], superAdmin: false },
    context: { organizationId: 'local-org', projectId: 'local-project', teamId: 'local-team' },
    auth: { providerId: 'local', providerType: 'local-bootstrap' },
    memberships: [{ organizationId: 'local-org', role: 'member', projects: [] }],
  } as unknown as MeResponse
  const scope = readCacheScopeForSession('https://server-a', me)
  const currentKey = 'nessie.content.v1:local-team:nessie.read-cache.v2'
  const values = new Map<string, string>([
    ['nessie.content.v1:old-team:nessie.read-cache.v1', 'legacy'],
    ['nessie.content.v1:old-team:nessie.read-cache.v2', 'prior account'],
    [currentKey, JSON.stringify({ version: 2, scope, entries: [
      { key: projectKeys.all, data: [project], updatedAt: NOW },
    ] })],
  ])
  const inventory = {
    get length() { return values.size },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  }
  const queryClient = client()
  const cache = createReadQueryCache({
    queryClient,
    storage: () => ({
      getItem: () => values.get(currentKey) ?? null,
      setItem: (_key, value) => { values.set(currentKey, value) },
      removeItem: (key) => { if (key === READ_CACHE_KEY) values.delete(currentKey) },
    }),
    project: projectCachedRead,
    purgeAll: (preserveCurrentScope) => purgeAllReadCacheKeys(
      inventory, preserveCurrentScope ? currentKey : undefined,
    ),
    now: () => NOW,
  })
  cache.activate(scope)
  assert.deepEqual([...values.keys()], [currentKey], 'fresh admission removes every other sensitive snapshot')
  assert.deepEqual(queryClient.getQueryData(projectKeys.all), [project], 'current selected-team snapshot remains usable')
  cache.activate('another-authority-scope')
  assert.equal(values.size, 0, 'a later authority switch removes the previously retained local snapshot')
  cache.stop()
  queryClient.clear()
})
