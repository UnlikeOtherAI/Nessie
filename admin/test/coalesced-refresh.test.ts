import { refreshMessageReads } from '../src/facades/channels/message-refresh.js'
import { channelKeys } from '../src/facades/channels/keys.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { createCoalescedRefresh, refreshLiveQueries } from '../src/facades/realtime/coalesced-refresh.js'
import { threadKeys } from '../src/facades/threads/keys.js'
import { retireTeamContent } from '../src/lib/team-content-context.js'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

const observedUnreadList = async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  let requests = 0
  let release: () => void = () => undefined
  const observer = new QueryObserver(client, {
    queryKey: threadKeys.unreadMessages,
    queryFn: async ({ signal }) => {
      requests += 1
      // A cancelled read has already reached the server; the request is counted when it starts.
      await new Promise<void>((resolve) => { release = resolve; signal.addEventListener('abort', () => resolve()) })
      return []
    },
  })
  const unsubscribe = observer.subscribe(() => undefined)
  await new Promise(resolve => setTimeout(resolve, 0))
  release()
  await client.getQueryCache().find({ queryKey: threadKeys.unreadMessages })?.promise
  requests = 0
  return { client, requests: () => requests, release: () => release(), close: () => { unsubscribe(); client.clear() } }
}

test('a burst of 25 live events refreshes the unread list at most twice, and last after the last event', async () => {
  const list = await observedUnreadList()
  try {
    const refresh = createCoalescedRefresh(
      () => list.client.invalidateQueries({ queryKey: threadKeys.unreadMessages }))
    for (let event = 0; event < 25; event += 1) refresh()
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(list.requests(), 1, 'events during a read wait for it')
    list.release()
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(list.requests(), 2, 'one trailing read starts after the burst')
    list.release()
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(list.requests(), 2)
    refresh()
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(list.requests(), 3, 'a later event refreshes again')
    list.release()
  } finally { list.close() }
})

test('invalidating once per event is what sent 25 identical requests', async () => {
  const list = await observedUnreadList()
  try {
    for (let event = 0; event < 25; event += 1) {
      void list.client.invalidateQueries({ queryKey: threadKeys.unreadMessages })
    }
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(list.requests(), 25)
  } finally { list.close() }
})

test('overlapping live filters share both the active read and its trailing read per client', async () => {
  const lists = await Promise.all([observedUnreadList(), observedUnreadList()])
  try {
    for (const list of lists) {
      for (let i = 0; i < 25; i += 1) {
        refreshLiveQueries(list.client, { queryKey: threadKeys.unreadMessages })
        refreshLiveQueries(list.client, { predicate: (query) => query.queryKey[0] === 'threads' })
      }
      assert.equal(list.requests(), 1)
    }
    lists[0].release()
    await tick()
    assert.deepEqual(lists.map((list) => list.requests()), [2, 1])
    for (const list of lists) list.release()
    await tick()
    assert.deepEqual(lists.map((list) => list.requests()), [2, 2])
    lists[1].release()
    await tick()
    assert.deepEqual(lists.map((list) => list.requests()), [2, 2])
  } finally { for (const list of lists) list.close() }
})

test('a hint during initial loading is reconciled after the response, even if the first load failed', async () => {
  for (const fail of [false, true]) {
    const client = new QueryClient()
    const key = threadKeys.unreadMessagesInChannel('one')
    const inactive = threadKeys.unreadMessagesInChannel('two')
    client.setQueryData(inactive, 0)
    let release!: () => void
    let requests = 0
    const observer = new QueryObserver(client, {
      queryKey: key,
      retry: false,
      queryFn: async () => {
        if (++requests === 1) {
          await new Promise<void>((resolve) => { release = resolve })
          if (fail) throw new Error('offline')
          return 1
        }
        return 2
      },
    })
    const close = observer.subscribe(() => undefined)
    try {
      refreshLiveQueries(client, { queryKey: threadKeys.unreadMessages })
      refreshLiveQueries(client, { queryKey: key, exact: true })
      assert.equal(requests, 1)
      assert.equal(client.getQueryState(inactive)?.isInvalidated, true)
      release()
      await tick()
      assert.equal(client.getQueryData(key), 2)
      assert.equal(requests, 2)
      assert.equal(client.getQueryData(inactive), 0)
    } finally { close(); client.clear() }
  }
})

test('a cancelled or retired read never reopens a query', async () => {
  for (const action of ['cancel', 'retire', 'remove']) {
    const list = await observedUnreadList()
    const filters = { queryKey: threadKeys.unreadMessages }
    try {
      refreshLiveQueries(list.client, filters)
      refreshLiveQueries(list.client, filters)
      if (action === 'cancel') await list.client.cancelQueries(filters)
      if (action === 'retire') retireTeamContent()
      if (action === 'remove') {
        list.client.removeQueries(filters)
        list.client.setQueryData(filters.queryKey, [])
      }
      list.release()
      await tick()
      assert.equal(list.requests(), 1, action)
      if (action === 'remove') assert.equal(list.client.getQueryState(filters.queryKey)?.isInvalidated, false)
    } finally { list.close() }
  }
})

test('the socket and notification stream share the same in-flight message, but the next one still wins', async () => {
  const list = await observedUnreadList()
  const refresh = (id: string) => refreshLiveQueries(list.client, { queryKey: threadKeys.unreadMessages }, id)
  try {
    refresh('one')
    refresh('one')
    list.release()
    await tick()
    assert.equal(list.requests(), 1)
    refresh('two')
    refresh('three')
    refresh('two')
    assert.equal(list.requests(), 2)
    list.release()
    await tick()
    assert.equal(list.requests(), 3)
    list.release()
    await tick()
    refresh('three')
    assert.equal(list.requests(), 4, 'a later replay can repair a stale or failed cache')
    list.release()
  } finally { list.close() }
})

test('message reads refresh only the matching room, shared totals and open feed', () => {
  const client = new QueryClient()
  const shared = [channelKeys.all, channelKeys.inboxUnread, channelKeys.inboxThreads(), channelKeys.navigation]
  const room = (id: string) => [channelKeys.files(id), channelKeys.detail(id), channelKeys.messageSearch(id, 'query')]
  const untouched = [channelKeys.locked, channelKeys.webhooks('one'), threadKeys.messages('other'), ...room('other')]
  const changed = [...shared, ...room('one'), threadKeys.messages('thread')]
  try {
    for (const key of [...untouched, ...changed]) client.setQueryData(key, 1)
    refreshMessageReads(client, { channelId: 'one', threadId: 'thread', messageId: 'message', role: 'user' }, true)
    for (const key of changed) assert.equal(client.getQueryState(key)?.isInvalidated, true, String(key))
    for (const key of untouched) assert.equal(client.getQueryState(key)?.isInvalidated, false, String(key))
    refreshMessageReads(client, { role: 'system', threadId: 'other' }, false)
    assert.equal(client.getQueryState(channelKeys.locked)?.isInvalidated, true, 'access notices refresh private rooms')
    assert.equal(client.getQueryState(threadKeys.messages('other'))?.isInvalidated, false, 'unopened feed')
    for (const key of room('other')) assert.equal(client.getQueryState(key)?.isInvalidated, true, String(key))
  } finally { client.clear() }
})
