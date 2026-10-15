import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import type { MeResponse } from '@nessie/schemas'
import {
  createReadQueryCache, READ_CACHE_KEY, READ_CACHE_MAX_AGE, READ_CACHE_MAX_CHARS,
  sanitizeStoredReadSnapshots,
} from '../src/lib/read-query-cache.js'
import { projectCachedRead, readCacheScope } from '../src/providers/read-cache-policy.js'
import { projectKeys } from '../src/facades/projects/keys.js'
import { threadKeys } from '../src/facades/threads/keys.js'
import { taskKeys } from '../src/facades/tasks/keys.js'
import { agentKeys } from '../src/facades/agents/keys.js'
import { SIDEBAR_TREE_PAGE_SIZE } from '../src/components/features/agents/conversations/sidebar-tree-window.js'
import { favoriteKeys } from '../src/facades/favorites/keys.js'
import { userKeys } from '../src/facades/users/keys.js'
import { organizationKeys } from '../src/facades/organization/keys.js'
import { teamKeys } from '../src/facades/team/keys.js'
import { channelKeys } from '../src/facades/channels/keys.js'
import { boardSourceKeys } from '../src/facades/board-sources/keys.js'
import { callKeys } from '../src/facades/calls/keys.js'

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
const humanTicket = () => ({
  id: project.id, organizationId: project.id, projectId: project.id, boardId: project.id,
  iterationId: null, storyPoints: null, fieldValues: {}, externalLink: null, agentId: null,
  parentTaskId: null, type: null, runId: null, status: 'inbox', priority: 'medium',
  dueDate: null, archivedAt: null, title: 'Ask Canonical person about delivery', purpose: null, detail: null,
  assigneeUserId: project.id, assigneeAgentId: null, assigneeName: 'Canonical person',
  ownerUserId: project.id, ownerName: 'Canonical owner', createdByUserId: project.id, labels: [],
  commentCount: 0, attachmentCount: 0, viewerCanEdit: true,
  createdAt: project.createdAt, updatedAt: project.createdAt, columnId: null, position: null,
})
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

test('legacy profile snapshots in other scopes are sanitized without activating them or touching drafts', () => {
  const values = new Map<string, string>()
  const snapshot = JSON.stringify({ version: 1, scope: 'old-account', entries: [
    { key: projectKeys.all, data: [project], updatedAt: NOW },
    ...[userKeys.all, organizationKeys.current, teamKeys.all, channelKeys.all, projectKeys.directory]
      .map((key) => ({ key, data: { displayName: 'UOA identity', teamName: 'UOA team' }, updatedAt: NOW })),
  ] })
  const other = `nessie.content.v1:other-account:${READ_CACHE_KEY}`
  values.set(other, snapshot)
  values.set(READ_CACHE_KEY, snapshot)
  const corrupt = `nessie.content.v1:corrupt:${READ_CACHE_KEY}`
  values.set(corrupt, '{')
  values.set('nessie.content.v1:other-account:draft', 'Authored words containing a person name')
  const storage = {
    get length() { return values.size },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
    clear: () => { values.clear() },
  }
  sanitizeStoredReadSnapshots(storage, projectCachedRead)
  for (const key of [other, READ_CACHE_KEY]) {
    const raw = values.get(key)!
    assert.ok(!raw.includes('UOA identity'))
    assert.ok(!raw.includes('UOA team'))
    assert.deepEqual(JSON.parse(raw).entries, [{ key: projectKeys.all, data: [project], updatedAt: NOW }])
  }
  assert.equal(values.has(corrupt), false)
  assert.equal(values.get('nessie.content.v1:other-account:draft'), 'Authored words containing a person name')
  const { cache, queryClient } = harness(storage)
  assert.equal(queryClient.getQueryData(projectKeys.all), undefined, 'foreign scope was never admitted')
  cache.stop()
  queryClient.clear()
})

test('activation rewrites a legacy snapshot before rendering its product-only entries', () => {
  const storage = save()
  const snapshot = JSON.parse(storage.getItem(READ_CACHE_KEY)!)
  snapshot.entries.push({ key: userKeys.all, data: [{ displayName: 'Obsolete person' }], updatedAt: NOW })
  storage.setItem(READ_CACHE_KEY, JSON.stringify(snapshot))
  const { cache, queryClient } = harness(storage)
  assert.ok(!storage.getItem(READ_CACHE_KEY)!.includes('Obsolete person'))
  assert.deepEqual(queryClient.getQueryData(projectKeys.all), [project])
  assert.equal(queryClient.getQueryData(userKeys.all), undefined)
  cache.stop()
  queryClient.clear()
})

test('product agents and cards keep authored content but discard resolved human display fields', () => {
  const id = project.id
  const timestamp = project.createdAt
  const agent = { id, name: 'CTO', role: 'Chief technology officer', status: 'idle', visibility: 'team',
    lastActivityAt: timestamp, todosEnabled: false, createdAt: timestamp, updatedAt: timestamp,
    channelIds: [], ownerUserId: id, owner: { displayName: 'Canonical person', avatarUrl: null } }
  const agents = projectCachedRead(agentKeys.all, [agent]) as Array<typeof agent>
  assert.equal(agents[0]?.name, 'CTO')
  assert.equal(agents[0]?.ownerUserId, id)
  assert.equal(agents[0]?.owner, undefined)
  const task = humanTicket()
  const projectCards = (tasks: unknown[]) => projectCachedRead(taskKeys.forBoard(id, id), { tasks, truncated: false })
  const cards = projectCards([task]) as { tasks: Array<typeof task> }
  assert.equal(cards.tasks[0]?.title, task.title, 'human-authored product text is unchanged')
  assert.equal(cards.tasks[0]?.assigneeName, null)
  assert.equal(cards.tasks[0]?.ownerName, null)
  const delegated = projectCards([{ ...task, assigneeUserId: null, assigneeAgentId: id, assigneeDelegated: true }])
  assert.ok(!JSON.stringify(delegated).includes('"assigneeName":"Canonical person"'))
  const productAgent = projectCards([{ ...task, assigneeUserId: null, assigneeAgentId: id, assigneeName: 'CTO' }])
  assert.ok(JSON.stringify(productAgent).includes('"assigneeName":"CTO"'))
})

test('ticket metadata is redacted and source-owner reads are excluded from serialization and legacy hydration', () => {
  const ticket = humanTicket(), source = { id: 'source', connectionOwnerDisplayName: 'Canonical source owner' }
  const boardKey = taskKeys.forBoard(project.id, project.id)
  const sources = [projectKeys.sources(project.id), projectKeys.source(project.id, 'source'),
    boardSourceKeys.connections, taskKeys.presented(project.id)]
  const { cache, queryClient, storage } = harness()
  const board = { tasks: [ticket], truncated: false }
  queryClient.setQueryData(boardKey, board, { updatedAt: NOW })
  for (const key of sources) queryClient.setQueryData(key, source, { updatedAt: NOW })
  cache.flush()
  const saved = JSON.parse(storage.getItem(READ_CACHE_KEY)!)
  assert.equal(saved.entries.length, 1)
  assert.equal(saved.entries[0].data.tasks[0].assigneeName, null)
  assert.equal(saved.entries[0].data.tasks[0].ownerName, null)
  assert.equal(saved.entries[0].data.tasks[0].title, ticket.title)
  assert.equal(storage.getItem(READ_CACHE_KEY)!.includes('Canonical source owner'), false)
  assert.equal(queryClient.getQueryData(boardKey), board, 'Serialization does not mutate admitted product data')
  cache.stop(); queryClient.clear()
  storage.setItem(READ_CACHE_KEY, JSON.stringify({ version: 1, scope: 'account-a', entries: [
    { key: boardKey, data: board, updatedAt: NOW },
    ...sources.map((key) => ({ key, data: source, updatedAt: NOW })),
  ] }))
  const restored = harness(storage)
  const admitted = restored.queryClient.getQueryData<{ tasks: Array<typeof ticket> }>(boardKey)!.tasks[0]!
  assert.equal(admitted.assigneeName, null)
  assert.equal(admitted.ownerName, null)
  assert.equal(admitted.assigneeUserId, ticket.assigneeUserId)
  assert.equal(admitted.ownerUserId, ticket.ownerUserId)
  assert.equal(admitted.title, ticket.title)
  assert.equal(admitted.updatedAt, ticket.updatedAt)
  for (const key of sources) assert.equal(restored.queryClient.getQueryData(key), undefined)
  assert.equal(storage.getItem(READ_CACHE_KEY)!.includes('Canonical source owner'), false)
  restored.cache.stop(); restored.queryClient.clear()
})

test('call people remain in memory and legacy call hydration cannot replace an admitted read', () => {
  const { cache, queryClient, storage } = harness(save())
  const key = callKeys.forChannel('channel')
  const call = { id: 'call', channelId: 'channel', channelName: 'Product room',
    startedById: 'person', startedByDisplayName: 'Canonical caller',
    invites: [{ userId: 'invitee', displayName: 'Canonical invitee' }],
    participants: [{ userId: 'participant', displayName: 'Canonical participant' }] }
  queryClient.setQueryData(key, call, { updatedAt: NOW })
  cache.flush()
  assert.equal(storage.getItem(READ_CACHE_KEY)!.includes('Canonical caller'), false)
  assert.equal(storage.getItem(READ_CACHE_KEY)!.includes('Canonical invitee'), false)
  assert.equal(storage.getItem(READ_CACHE_KEY)!.includes('Canonical participant'), false)
  assert.equal(queryClient.getQueryData(key), call)
  cache.stop()
  storage.setItem(READ_CACHE_KEY, JSON.stringify({ version: 1, scope: 'account-a', entries: [
    { key, data: call, updatedAt: NOW },
  ] }))
  const current = { ...call, startedByDisplayName: null, invites: [], participants: [] }
  const fresh = client()
  fresh.setQueryData(key, current, { updatedAt: NOW })
  const restored = createReadQueryCache({ queryClient: fresh, storage: () => storage,
    project: projectCachedRead, now: () => NOW })
  restored.activate('account-a')
  assert.equal(fresh.getQueryData(key), current)
  assert.equal(storage.getItem(READ_CACHE_KEY)!.includes('Canonical caller'), false)
  restored.stop(); fresh.clear(); queryClient.clear()
})

test('a live cache scope change cannot persist the previous entitlement content under the new scope', () => {
  const { queryClient, cache, storage } = harness()
  queryClient.setQueryData(projectKeys.all, [project], { updatedAt: NOW })
  cache.flush()
  cache.activate('reduced-role')
  assert.equal(queryClient.getQueryData(projectKeys.all), undefined)
  cache.flush()
  const snapshot = JSON.parse(storage.getItem(READ_CACHE_KEY) ?? '{}')
  assert.equal(snapshot.scope, 'reduced-role')
  assert.deepEqual(snapshot.entries, [])
  cache.stop()
  queryClient.clear()
})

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

test('message feed, single, reply and activity records keep canonical authors only in live memory', () => {
  const { cache, queryClient, storage } = harness()
  const message = { id: 'message', userId: 'stable-author', threadId: 'room', role: 'user',
    content: 'Product history remains intact', createdAt: '2026-10-15T00:00:00Z',
    author: { id: 'stable-author', displayName: 'Canonical current name', avatarAvailable: true,
      avatarUrl: 'https://canonical.example/avatar.png', avatarAttachmentId: 'canonical-attachment' } }
  const pages = { pages: [{ data: [message], meta: { hasMore: false, nextCursor: null } }], pageParams: [undefined] }
  const entries = [
    [threadKeys.messages('room'), pages],
    [threadKeys.message('room', 'message'), { message }],
    [threadKeys.repliesOf('room', 'root'), pages],
    [threadKeys.activity(), { pages: [{ items: [{ root: message, latestReply: message,
      rootMessageId: message.id, threadId: message.threadId, unread: true }] }], pageParams: [undefined] }],
  ] as const
  queryClient.setQueryData(projectKeys.all, [project], { updatedAt: NOW })
  for (const [key, data] of entries) queryClient.setQueryData(key, data, { updatedAt: NOW })
  cache.flush()
  const raw = storage.getItem(READ_CACHE_KEY)!
  assert.equal(JSON.parse(raw).entries.length, 1, 'The existing policy persists no message bodies')
  for (const forbidden of ['Canonical current name', 'canonical.example', 'canonical-attachment', 'stable-author']) {
    assert.equal(raw.includes(forbidden), false)
  }
  for (const [key, data] of entries) assert.equal(queryClient.getQueryData(key), data,
    'Serialization must not rewrite or remove product history, content, timestamps or stable IDs in memory')
  assert.equal(message.author.displayName, 'Canonical current name')
  cache.stop(); queryClient.clear()
})

test('unsupported legacy message snapshots cannot replace current product history or restore author profiles', () => {
  const storage = createStore(), queryClient = client()
  const key = threadKeys.messages('room')
  const current = { pages: [{ data: [{ id: 'message', userId: 'stable-author',
    content: 'Current product history', createdAt: '2026-10-15T00:00:00Z',
    author: { id: 'stable-author', displayName: null, avatarAvailable: false } }] }], pageParams: [undefined] }
  const old = { pages: [{ data: [{ ...current.pages[0]!.data[0]!, author: {
    id: 'stable-author', displayName: 'Old mirrored name', avatarUrl: 'https://mirror.example/photo.png',
  } }] }], pageParams: [null] }
  storage.setItem(READ_CACHE_KEY, JSON.stringify({ version: 1, scope: 'account-a', entries: [
    { key, data: old, updatedAt: NOW }, { key: projectKeys.all, data: [project], updatedAt: NOW },
  ] }))
  queryClient.setQueryData(key, current, { updatedAt: NOW })
  const cache = createReadQueryCache({
    queryClient, storage: () => storage, project: projectCachedRead, now: () => NOW,
  })
  cache.activate('account-a')
  assert.equal(queryClient.getQueryData(key), current, 'Current admitted product history is preserved')
  assert.deepEqual(queryClient.getQueryData(projectKeys.all), [project])
  const raw = storage.getItem(READ_CACHE_KEY)!
  assert.equal(raw.includes('Old mirrored name'), false)
  assert.equal(raw.includes('mirror.example'), false)
  assert.equal(current.pages[0]!.data[0]!.author.id, 'stable-author')
  assert.equal(current.pages[0]!.data[0]!.author.displayName, null)
  cache.stop(); queryClient.clear()
})

test('enriched DM list/single records never serialize and legacy hydration cannot replace admitted people', () => {
  const storage = save(), queryClient = client()
  const room = { id: 'dm', label: 'Žofie Černá 🍵', type: 'dm', dmUserId: 'peer',
    directMessageParticipants: [{ userId: 'peer', displayName: 'Canonical DM person', avatarAvailable: true }],
    personalAssistantPresences: [{ id: 'binding', agentId: 'agent', principalUserId: 'peer',
      displayName: 'Canonical PA', mentionName: 'Canonical token' }] }
  const entries = [[channelKeys.all, [room]], [channelKeys.detail('dm'), room]] as const
  const cache = createReadQueryCache({
    queryClient, storage: () => storage, project: projectCachedRead, now: () => NOW,
  })
  cache.activate('account-a')
  for (const [key, data] of entries) queryClient.setQueryData(key, data, { updatedAt: NOW })
  cache.flush()
  const raw = storage.getItem(READ_CACHE_KEY)!
  for (const forbidden of ['Canonical DM person', 'Canonical PA', 'Canonical token', 'avatarAvailable', 'binding']) {
    assert.equal(raw.includes(forbidden), false)
  }
  cache.stop()
  storage.setItem(READ_CACHE_KEY, JSON.stringify({ version: 1, scope: 'account-a', entries: entries.map(([key, data]) =>
    ({ key, data, updatedAt: NOW })) }))
  const current = { ...room, label: 'Direct Message', directMessageParticipants: [
    { userId: 'peer', displayName: null, avatarAvailable: false }] }
  queryClient.setQueryData(channelKeys.all, [current], { updatedAt: NOW })
  queryClient.setQueryData(channelKeys.detail('dm'), current, { updatedAt: NOW })
  // TanStack may structurally share the value at insertion, before hydration.
  const admittedList = queryClient.getQueryData(channelKeys.all)
  const admittedSingle = queryClient.getQueryData(channelKeys.detail('dm'))
  const restored = createReadQueryCache({
    queryClient, storage: () => storage, project: projectCachedRead, now: () => NOW,
  })
  restored.activate('account-a')
  assert.equal(queryClient.getQueryData(channelKeys.all), admittedList)
  assert.equal(queryClient.getQueryData(channelKeys.detail('dm')), admittedSingle)
  assert.deepEqual(admittedList, [current])
  assert.deepEqual(admittedSingle, current)
  assert.equal(storage.getItem(READ_CACHE_KEY)!.includes('Canonical DM person'), false)
  assert.equal(current.directMessageParticipants[0]?.userId, 'peer')
  restored.stop(); queryClient.clear()
})

test('an agent DM\'s conversations restore by name only, as the first page of the same list', () => {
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
  const sidebarKey = agentKeys.roomConversations(agentId, channelId, SIDEBAR_TREE_PAGE_SIZE)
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
  assert.equal(restored.pages[0]?.data[0]?.lastMessagePreview, null)
  assert.equal(restored.pages[0]?.data[0]?.activeRun, null)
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
    assert.equal(JSON.parse(storage.getItem(READ_CACHE_KEY)!).entries.length, status === 500 ? 1 : 0)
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
  cache.flush()
  assert.equal(storage.getItem(READ_CACHE_KEY), null)
  assert.deepEqual(queryClient.getQueryData(projectKeys.all), [project])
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
  assert.notEqual(readCacheScope('https://server-a', { ...me, user: { ...me.user, roleIds: ['owner'] } }), scope)
})
