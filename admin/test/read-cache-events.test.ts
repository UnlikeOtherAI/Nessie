import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { agentKeys } from '../src/facades/agents/keys'
import { projectKeys } from '../src/facades/projects/keys'
import { taskKeys } from '../src/facades/tasks/keys'
import { invalidateTicketRuleReads } from '../src/facades/ticket-work/realtime'
import { triggerKeys } from '../src/facades/triggers/keys'
import { patchOptimisticTaskStatus, rollbackOptimisticTaskStatus } from '../src/facades/tasks/optimistic-task-status'
import { deniedReadFamilies, projectCachedRead } from '../src/providers/read-cache-policy'
import {
  createReadQueryCache, purgeLegacyReadSnapshots, READ_CACHE_KEY, READ_CACHE_MAX_AGE, READ_CACHE_VERSION,
} from '../src/lib/read-query-cache'

const NOW = 1_800_000_000_000

test('a second session refreshes open ticket-rule reads on the board nudge without polling', async () => {
  const writer = new QueryClient()
  const reader = new QueryClient()
  const keys = [
    taskKeys.work('ticket'), taskKeys.boardWork('project', 'board'),
    triggerKeys.detail('trigger'), agentKeys.triggers('agent'),
  ]
  const otherBoard = taskKeys.boardWork('another-project', 'other-board')
  let ruleStatus = 'active'
  const unsubscribe = [...keys, otherBoard].map(queryKey => {
    reader.setQueryData(queryKey, 'active')
    return new QueryObserver(reader, { queryKey, queryFn: async () => ruleStatus, staleTime: Infinity })
      .subscribe(() => {})
  })
  try {
    for (const status of ['paused', 'removed']) {
      ruleStatus = status
      writer.setQueryData(triggerKeys.detail('trigger'), status)
      assert.notEqual(reader.getQueryData(triggerKeys.detail('trigger')), status)
      await invalidateTicketRuleReads(reader, { projectId: 'project', ticketRulesChanged: true })
      for (const key of keys) assert.equal(reader.getQueryData(key), status)
      assert.equal(reader.getQueryData(otherBoard), 'active')
    }
  } finally {
    unsubscribe.forEach(stop => stop())
    reader.clear()
    writer.clear()
  }
})
const product = { id: '11111111-1111-4111-8111-111111111111', name: 'Delivery',
  organizationId: '22222222-2222-4222-8222-222222222222', avatarEmoji: null,
  avatarAttachmentId: null, memberCount: 1, createdAt: '2026-10-16T12:00:00.000Z' }
const card = { id: product.id, organizationId: product.organizationId, projectId: product.id, boardId: product.id,
  iterationId: null, parentTaskId: null, type: null, status: 'inbox', priority: 'medium', dueDate: null,
  archivedAt: null, title: 'Saved transition ticket', assigneeUserId: null, assigneeAgentId: null, ownerUserId: null,
  labels: [], commentCount: 0, attachmentCount: 0, createdAt: product.createdAt, updatedAt: product.createdAt,
  columnId: product.id, position: 0 }
const harness = () => {
  const values = new Map<string, string>()
  let writes = 0
  let now = NOW
  const storage = { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { writes++; values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) } }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const cache = createReadQueryCache({ queryClient: client, storage: () => storage,
    project: projectCachedRead, deniedFamilies: deniedReadFamilies, now: () => now })
  cache.activate('opaque-authority'); cache.start()
  return { client, cache, values, storage, writes: () => writes, advance: (by: number) => { now += by },
    put: (name = 'Delivery') => client.setQueryData(projectKeys.all, [{ ...product, name }], { updatedAt: now }) }
}

test('1,000 unrelated events and 1,000 unchanged eligible reads write zero snapshot bytes', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = harness()
  try {
    for (let i = 0; i < 1_000; i++) h.client.setQueryData(['unrelated', i], { content: `private ${i}` })
    t.mock.timers.tick(1_001)
    h.cache.flush()
    assert.equal(h.writes(), 0, 'unrelated events never create an empty file')
    h.put(); h.cache.flush()
    const writes = h.writes()
    const before = h.values.get(READ_CACHE_KEY)
    for (let i = 0; i < 1_000; i++) { h.advance(1); h.put() }
    t.mock.timers.tick(1_001)
    h.cache.flush()
    assert.equal(h.writes(), writes)
    assert.equal(h.values.get(READ_CACHE_KEY), before)
    h.advance(READ_CACHE_MAX_AGE / 2)
    h.put(); h.cache.flush()
    assert.equal(h.writes(), writes + 1, 'an unchanged fresh read renews its age before expiry')
    assert.equal(JSON.parse(h.values.get(READ_CACHE_KEY)!).entries[0].updatedAt, NOW + 1_000 + READ_CACHE_MAX_AGE / 2)
  } finally { h.cache.stop(); h.client.clear() }
})

test('optimistic values stay off disk while a mutation is pending', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = harness()
  let release!: () => void
  const pending = new Promise<void>((done) => { release = done })
  try {
    h.put(); h.cache.flush()
    const before = h.values.get(READ_CACHE_KEY)
    const mutation = h.client.getMutationCache().build(h.client, { mutationFn: () => pending })
    const execution = mutation.execute(undefined)
    await Promise.resolve()
    h.put('Optimistic product'); h.cache.flush()
    t.mock.timers.tick(1_001)
    assert.equal(h.values.get(READ_CACHE_KEY), before)
    release(); await execution
    h.put('Confirmed product'); h.cache.flush()
    assert(h.values.get(READ_CACHE_KEY)?.includes('Confirmed product'))
    assert(!h.values.get(READ_CACHE_KEY)?.includes('Optimistic product'))
  } finally { release(); h.cache.stop(); h.client.clear() }
})

test('server-confirmed navigation can be saved during an unrelated pending mutation and on exit', async t => {
  t.mock.method(Date, 'now', () => NOW)
  const h = harness()
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  const mutation = h.client.getMutationCache().build(h.client, { mutationFn: () => pending })
  const execution = mutation.execute(undefined)
  try {
    await h.client.fetchQuery({ queryKey: projectKeys.all, queryFn: async () => [product] })
    h.cache.stop()
    assert(h.values.get(READ_CACHE_KEY)?.includes(product.name))
    assert.equal(h.client.isMutating(), 1)
  } finally { release(); await execution; h.client.clear() }
})

test('a saved projection inherits its canonical server receipt while another mutation is pending', async t => {
  t.mock.method(Date, 'now', () => NOW)
  const h = harness()
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  const execution = h.client.getMutationCache().build(h.client, { mutationFn: () => pending }).execute(undefined)
  const source = agentKeys.all
  const key = agentKeys.menu('visible')
  const agent = { id: product.id, name: 'Saved assistant', role: 'Assistant', channelIds: [] }
  h.client.setQueryDefaults(key, { meta: { savedReadSource: source } })
  try {
    await h.client.fetchQuery({ queryKey: source, queryFn: async () => [agent] })
    h.client.setQueryData(key, [agent], { updatedAt: h.client.getQueryState(source)!.dataUpdatedAt })
    h.cache.stop()
    assert(h.values.get(READ_CACHE_KEY)?.includes(agent.name))
  } finally { release(); await execution; h.client.clear() }
})

test('a canonical refusal clears its saved navigation children before another reload', async () => {
  for (const status of [401, 403, 404]) {
    const h = harness()
    const key = agentKeys.menu('visible')
    try {
      h.client.setQueryData(key, [{ id: product.id, name: 'CTO', role: 'Assistant', channelIds: [] }], { updatedAt: NOW })
      h.cache.flush()
      await assert.rejects(h.client.fetchQuery({ queryKey: agentKeys.all,
        queryFn: () => Promise.reject(Object.assign(new Error('Refused'), { status })) }))
      assert.equal(h.client.getQueryData(key), undefined)
      assert(!h.values.get(READ_CACHE_KEY)?.includes('CTO'))
    } finally { h.cache.stop(); h.client.clear() }
  }
})

test('a refused member-only read preserves the project sidebar and board directory', async () => {
  const h = harness()
  const boards = projectKeys.boards(product.id)
  try {
    h.put()
    h.client.setQueryData(boards, [], { updatedAt: NOW })
    h.cache.flush()
    const parts = [projectKeys.members(product.id), projectKeys.sources(product.id), projectKeys.types(product.id)]
    for (const key of parts) {
      h.client.setQueryData(key, ['previous response'], { updatedAt: 1 })
      await assert.rejects(h.client.fetchQuery({ queryKey: key,
        queryFn: async () => { throw Object.assign(new Error('Not found'), { status: 404 }) } }))
      assert.equal(h.client.getQueryData(key), undefined)
      assert.deepEqual(h.client.getQueryData(projectKeys.all), [product])
      assert.deepEqual(h.client.getQueryData(boards), [])
      assert(h.values.get(READ_CACHE_KEY)?.includes(product.name))
    }
  } finally { h.cache.stop(); h.client.clear() }
})

test('an availability 404 cannot erase a successful conversation summary read', async () => {
  const h = harness()
  const agentId = product.id
  const channelId = '33333333-3333-4333-8333-333333333333'
  const summaryKey = agentKeys.sidebarConversations(agentId, channelId, 15)
  const availabilityKey = agentKeys.availability(agentId, 'admitted-generation')
  const summary = { id: '44444444-4444-4444-8444-444444444444', agentId,
    title: 'A conversation that loaded', titleIsDefault: false, source: null, isGeneral: false,
    channel: { id: channelId, label: 'Personal Assistant', type: 'dm',
      systemChannelType: 'personal_assistant', projectName: null },
    lastActivityAt: product.createdAt, unreadCount: 0, ticket: null, document: null,
    createdAt: product.createdAt }
  const page = { pages: [{ data: [summary], meta: { hasMore: false,
    nextCursor: null, prevCursor: null } }], pageParams: [undefined] }
  try {
    h.client.setQueryData(summaryKey, page, { updatedAt: NOW })
    h.cache.flush()
    assert(h.values.get(READ_CACHE_KEY)?.includes(summary.title))

    await assert.rejects(h.client.fetchQuery({ queryKey: availabilityKey,
      queryFn: () => Promise.reject(Object.assign(new Error('Not found'), { status: 404 })) }))

    assert.deepEqual(h.client.getQueryData(summaryKey), page)
    assert(h.values.get(READ_CACHE_KEY)?.includes(summary.title),
      'a failed availability poll must not remove the restored conversation list')
  } finally { h.cache.stop(); h.client.clear() }
})

test('a refused telephone-voice read retires that panel, never the open agent page', async () => {
  // Its key is `['agents', 'telephone-voice', \u2026]`, so it fell through to every
  // `['agents', \u2026]` query: the PA's Settings rendered, then its own record was
  // retired and the page said the agent could not be found.
  const h = harness()
  const agentId = product.id
  const detailKey = agentKeys.detail(agentId, 'admitted-generation')
  const record = { id: agentId, name: 'Personal Assistant' }
  try {
    h.client.setQueryData(detailKey, record, { updatedAt: NOW })
    for (const status of [403, 404]) {
      const voiceKey = agentKeys.telephoneVoiceChoice(agentId, 'admitted-generation')
      await assert.rejects(h.client.fetchQuery({ queryKey: voiceKey,
        queryFn: () => Promise.reject(Object.assign(new Error('Refused'), { status })) }))
      assert.deepEqual(h.client.getQueryData(detailKey), record)
    }
  } finally { h.cache.stop(); h.client.clear() }
})

test('one agent\u2019s refused status read retires that read, never the list or the menu', async () => {
  // The server once answered 404 for `/api/v1/agents/:id/status` while its
  // authorization lookup was slow; `deniedReadFamilies` then retired every
  // `['agents', …]` query, and the sidebar's agents vanished right after they
  // had loaded. The refused read goes; the list and its menu projection
  // stay, and so do the agent's other reads and another agent's.
  for (const status of [403, 404]) {
    const h = harness()
    const gone = product.id
    const other = '55555555-5555-4555-8555-555555555555'
    const menuKey = agentKeys.menu('visible')
    const rows = [
      { id: gone, name: 'CTO', role: 'Assistant', channelIds: [] },
      { id: other, name: 'CFO', role: 'Assistant', channelIds: [] },
    ]
    try {
      h.client.setQueryData(agentKeys.all, rows, { updatedAt: NOW })
      h.client.setQueryData(menuKey, rows, { updatedAt: NOW })
      h.client.setQueryData(agentKeys.activity(gone), { items: [] }, { updatedAt: NOW })
      h.client.setQueryData(agentKeys.activity(other), { items: [] }, { updatedAt: NOW })
      h.cache.flush()
      await assert.rejects(h.client.fetchQuery({ queryKey: agentKeys.status(gone),
        queryFn: () => Promise.reject(Object.assign(new Error('Refused'), { status })) }))
      assert.deepEqual(h.client.getQueryData(agentKeys.all), rows, 'the list keeps its rows')
      assert.deepEqual(h.client.getQueryData(menuKey), rows, 'and the menu its projection')
      assert(h.values.get(READ_CACHE_KEY)?.includes('CTO'), 'the saved menu is not discarded')
      assert.deepEqual(h.client.getQueryData(agentKeys.activity(gone)), { items: [] }, 'the agent keeps its other reads')
      assert.equal(h.client.getQueryState(agentKeys.status(gone))?.status, 'error', 'the refused read says it failed')
      assert.deepEqual(h.client.getQueryData(agentKeys.activity(other)), { items: [] }, 'another agent\u2019s stay')
    } finally { h.cache.stop(); h.client.clear() }
  }
})

test('scope replacement cancels old reads and cannot re-save the old generation', async () => {
  const h = harness()
  let release!: (value: typeof product[]) => void
  try {
    h.put(); h.cache.flush()
    await h.client.invalidateQueries({ queryKey: projectKeys.all })
    const pending = h.client.fetchQuery({ queryKey: projectKeys.all,
      queryFn: () => new Promise<typeof product[]>((done) => { release = done }) }).catch(() => undefined)
    h.cache.activate('replacement-authority')
    release([{ ...product, name: 'Late old product' }]); await pending
    h.cache.flush()
    assert.equal(h.client.getQueryData(projectKeys.all), undefined)
    assert(!h.values.get(READ_CACHE_KEY)?.includes('Late old product'))
    h.put('New team product'); h.cache.flush()
    assert(h.values.get(READ_CACHE_KEY)?.includes('replacement-authority'))
  } finally { h.cache.stop(); h.client.clear() }
})

test('denial removes the disk file during a pending mutation, including parameterized parents', async () => {
  for (const status of [401, 403, 404, 500]) {
    const h = harness()
    let release!: () => void
    const barrier = new Promise<void>((done) => { release = done })
    try {
      h.client.setQueryData(agentKeys.menu('visible'), [
        { id: product.id, name: 'CTO', role: 'Assistant', channelIds: [] },
      ], { updatedAt: NOW })
      h.cache.flush()
      const mutation = h.client.getMutationCache().build(h.client, { mutationFn: () => barrier })
      const pending = mutation.execute(undefined)
      await Promise.resolve()
      await assert.rejects(h.client.fetchQuery({ queryKey: [...agentKeys.all, 'list', '{}', null, 'forward', 25],
        queryFn: () => Promise.reject(Object.assign(new Error('Refused'), { status })) }))
      assert.equal(h.values.has(READ_CACHE_KEY), status === 500,
        'known-refused bytes cannot survive until mutation settlement')
      const immediate = new QueryClient()
      const restored = createReadQueryCache({ queryClient: immediate, storage: () => h.storage,
        project: projectCachedRead, deniedFamilies: deniedReadFamilies, now: () => NOW })
      restored.activate('opaque-authority')
      assert.equal(Boolean(immediate.getQueryData(agentKeys.menu('visible'))), status === 500)
      restored.clear(); immediate.clear()
      release(); await pending
    } finally { release(); h.cache.stop(); h.client.clear() }
  }
})

test('old versions never revive, and current files are sanitized synchronously', () => {
  const h = harness()
  h.cache.clear()
  try {
    for (const version of [1, 999, READ_CACHE_VERSION]) {
      const entry = { key: projectKeys.all, data: [{ ...product, owner: { displayName: 'FORBIDDEN_SENTINEL' } }], updatedAt: NOW }
      h.storage.setItem(READ_CACHE_KEY, JSON.stringify({ version, scope: 'opaque-authority', entries: [entry] }))
      h.cache.activate('opaque-authority')
      assert.equal(Boolean(h.client.getQueryData(projectKeys.all)), version === READ_CACHE_VERSION)
      assert(!h.values.get(READ_CACHE_KEY)?.includes('FORBIDDEN_SENTINEL'))
      h.cache.clear(); h.client.clear()
    }
  } finally { h.cache.stop(); h.client.clear() }
})

test('a same-team refusal fences in-flight family reads; an explicit fresh retry can recover', async () => {
  for (const status of [403, 404]) {
    const h = harness()
    const agent = { id: product.id, name: 'Old agent', role: 'Assistant', channelIds: [] }
    let release!: (value: typeof agent[]) => void
    try {
      h.client.setQueryData(agentKeys.menu('all'), [agent], { updatedAt: NOW })
      h.cache.flush()
      const late = h.client.fetchQuery({ queryKey: agentKeys.allScopes,
        queryFn: () => new Promise<typeof agent[]>((done) => { release = done }) }).catch(() => undefined)
      await assert.rejects(h.client.fetchQuery({ queryKey: agentKeys.all,
        queryFn: () => Promise.reject(Object.assign(new Error('Refused'), { status })) }))
      release([agent]); await late
      h.cache.flush()
      assert.equal(h.client.getQueryData(agentKeys.allScopes), undefined)
      assert.equal(h.client.getQueryData(agentKeys.menu('all')), undefined)
      assert(!h.values.get(READ_CACHE_KEY)?.includes('Old agent'))
      const immediate = new QueryClient()
      const cache = createReadQueryCache({ queryClient: immediate, storage: () => h.storage,
        project: projectCachedRead, now: () => NOW })
      cache.activate('opaque-authority')
      assert.equal(immediate.getQueryData(agentKeys.menu('all')), undefined)
      cache.stop(); immediate.clear()
      const retry = await h.client.fetchQuery({ queryKey: agentKeys.allScopes,
        queryFn: async () => [{ ...agent, name: 'Freshly authorized agent' }] })
      h.client.setQueryData(agentKeys.menu('all'), retry, { updatedAt: NOW })
      h.cache.flush()
      assert(h.values.get(READ_CACHE_KEY)?.includes('Freshly authorized agent'))
    } finally { h.cache.stop(); h.client.clear() }
  }
})

test('legacy unscoped and every team file are purged without deleting other local state', () => {
  const values = new Map([
    ['nessie.read-cache.v1', 'FORBIDDEN_SENTINEL'],
    ['nessie.content.v1:team-a:nessie.read-cache.v1', 'FORBIDDEN_SENTINEL'],
    ['nessie.content.v1:team-b:nessie.read-cache.v1', 'FORBIDDEN_SENTINEL'],
    ['nessie.admin.token', 'opaque-session'], ['nessie.draft:one', 'draft words'],
  ])
  purgeLegacyReadSnapshots({ get length() { return values.size },
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => { values.delete(key) },
  } as Storage)
  assert.deepEqual([...values.keys()], ['nessie.admin.token', 'nessie.draft:one'])
})

test('task rollback owns only patched arrays and yields to newer deeply-equal successes or query replacements', async () => {
  const client = new QueryClient()
  const key = taskKeys.forProject(product.id)
  const original = [{ id: card.id, status: 'inbox' }]
  try {
    client.setQueryData(key, original)
    client.setQueryData(taskKeys.forBoard(product.id, product.id), { tasks: [card] })
    client.setQueryData(taskKeys.boardCards(product.id, product.id), { tasks: [card] })
    const ordinary = patchOptimisticTaskStatus(client, card.id, 'done')
    assert.equal(ordinary.length, 1, 'untouched board/card objects never become rollback snapshots')
    rollbackOptimisticTaskStatus(client, ordinary)
    assert.deepEqual(client.getQueryData(key), original, 'ordinary failed mutations still roll back')
    const pending = patchOptimisticTaskStatus(client, card.id, 'done')
    const optimistic = client.getQueryData(key)
    await client.fetchQuery({ queryKey: key, queryFn: async () => [{ id: card.id, status: 'done' }] })
    assert.equal(client.getQueryData(key), optimistic, 'structural sharing deliberately keeps data identity')
    rollbackOptimisticTaskStatus(client, pending)
    assert.deepEqual(client.getQueryData(key), [{ id: card.id, status: 'done' }], 'a newer success wins')
    const replaced = patchOptimisticTaskStatus(client, card.id, 'review')
    client.removeQueries({ queryKey: key, exact: true })
    client.setQueryData(key, [{ id: card.id, status: 'review' }])
    rollbackOptimisticTaskStatus(client, replaced)
    assert.deepEqual(client.getQueryData(key), [{ id: card.id, status: 'review' }], 'a replacement query wins')
  } finally { client.clear() }
})

test('failed transition callbacks respect refusals, aggregates and transient reads through settlement/reload', async () => {
  for (const status of [403, 404, 500]) {
    const h = harness()
    const fullKey = taskKeys.forBoard(product.id, product.id)
    const cardsKey = taskKeys.boardCards(product.id, product.id)
    const otherId = '33333333-3333-4333-8333-333333333333'
    const otherCard = { ...card, id: otherId, projectId: otherId, title: 'Other project ticket' }
    const otherKey = taskKeys.boardCards(otherId, otherId)
    const arrayKeys = [taskKeys.forProject(product.id), taskKeys.forProject(),
      taskKeys.listed(card.id), taskKeys.ticketSearch('delivery')]
    const refused = status !== 500
    let rejectMutation!: (error: Error) => void
    try {
      const envelope = { tasks: [card], truncated: false, epics: [] }
      h.client.setQueryData(fullKey, envelope, { updatedAt: NOW })
      h.client.setQueryData(cardsKey, envelope, { updatedAt: NOW })
      for (const key of arrayKeys) h.client.setQueryData(key, [card], { updatedAt: NOW })
      h.client.setQueryData(otherKey, { ...envelope, tasks: [otherCard] }, { updatedAt: NOW })
      h.client.setQueryData(taskKeys.forProject(otherId), [otherCard], { updatedAt: NOW })
      h.cache.flush()
      assert(h.values.get(READ_CACHE_KEY)?.includes(card.title))
      const mutation = h.client.getMutationCache().build(h.client, {
        mutationFn: () => new Promise<never>((_resolve, reject) => { rejectMutation = reject }),
        onMutate: () => patchOptimisticTaskStatus(h.client, card.id, 'done'),
        onError: (_error, _input, receipts) => rollbackOptimisticTaskStatus(h.client, receipts ?? []),
        onSettled: () => h.client.invalidateQueries({ queryKey: taskKeys.all }),
      })
      const pending = mutation.execute(undefined).catch(() => undefined)
      while (!rejectMutation) await Promise.resolve()
      // Snapshot ages use the injected clock; force the actual canonical
      // refetch rather than letting QueryClient treat that future stamp as fresh.
      await h.client.invalidateQueries({ queryKey: fullKey, exact: true, refetchType: 'none' })
      await assert.rejects(h.client.fetchQuery({ queryKey: fullKey,
        queryFn: async () => { throw Object.assign(new Error('Refused'), { status }) } }))
      rejectMutation(new Error('Transition rejected')); await pending
      let rejectRead!: (error: Error) => void
      const refresh = h.client.fetchQuery({ queryKey: fullKey,
        queryFn: () => new Promise<never>((_resolve, reject) => { rejectRead = reject }) })
      const failedRefresh = assert.rejects(refresh)
      while (!rejectRead) await Promise.resolve()
      h.cache.flush()
      assert.equal(Boolean(h.client.getQueryData(cardsKey)), !refused,
        'held settlement refresh cannot revive refused cards; transient reads retain them')
      assert.equal(Boolean(h.values.get(READ_CACHE_KEY)?.includes(card.title)), !refused)
      assert.deepEqual(h.client.getQueryData(otherKey), { ...envelope, tasks: [otherCard] },
        'a different project keeps its independent saved cards')
      assert(h.values.get(READ_CACHE_KEY)?.includes(otherCard.title))
      assert.deepEqual(h.client.getQueryData(taskKeys.forProject(otherId)), [otherCard])
      rejectRead(Object.assign(new Error('Unavailable'), { status: 503 })); await failedRefresh
      h.cache.flush()
      for (const key of [fullKey, cardsKey, ...arrayKeys]) {
        const expected = refused ? undefined : key === fullKey || key === cardsKey ? envelope : [card]
        assert.deepEqual(h.client.getQueryData(key), expected,
          'only refusals retire content; transient reads preserve ordinary rollback')
      }
      assert.equal(Boolean(h.values.get(READ_CACHE_KEY)?.includes(card.title)), !refused)
      const immediate = new QueryClient()
      const restored = createReadQueryCache({ queryClient: immediate, storage: () => h.storage,
        project: projectCachedRead, now: () => NOW })
      restored.activate('opaque-authority')
      assert.equal(Boolean(immediate.getQueryData(cardsKey)), !refused, 'reload follows refusal vs transient semantics')
      restored.stop(); immediate.clear()
    } finally { h.cache.stop(); h.client.clear() }
  }
})
