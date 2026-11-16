import { unreadDirectMessageRefresh } from '../src/facades/threads/unread-direct-message-refresh.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { createCoalescedRefresh, createCoalescedQueryRefresh } from '../src/facades/realtime/coalesced-refresh.js'
import { threadKeys } from '../src/facades/threads/keys.js'

const observedUnreadList = async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  let requests = 0
  let release: () => void = () => undefined
  const observer = new QueryObserver(client, {
    queryKey: threadKeys.unreadDirectMessages,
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
  await client.getQueryCache().find({ queryKey: threadKeys.unreadDirectMessages })?.promise
  requests = 0
  return { client, requests: () => requests, release: () => release(), close: () => { unsubscribe(); client.clear() } }
}

test('a burst of 25 live events refreshes the unread list at most twice, and last after the last event', async () => {
  const list = await observedUnreadList()
  try {
    const refresh = createCoalescedRefresh(
      () => list.client.invalidateQueries({ queryKey: threadKeys.unreadDirectMessages }))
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
      void list.client.invalidateQueries({ queryKey: threadKeys.unreadDirectMessages })
    }
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(list.requests(), 25)
  } finally { list.close() }
})


test('a live event lets an existing read finish and then starts a fresh read without cancellation', async () => {
  const list = await observedUnreadList()
  try {
    void list.client.invalidateQueries({ queryKey: threadKeys.unreadDirectMessages })
    const refresh = createCoalescedQueryRefresh(list.client, { queryKey: threadKeys.unreadDirectMessages })
    refresh()
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(list.requests(), 1, 'the existing read is neither cancelled nor replaced')
    list.release()
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(list.requests(), 2, 'a fresh read starts after the event')
    list.release()
  } finally { list.close() }
})


test('event and read-acknowledgement subscribers share one unread refresher per client', async () => {
  const list = await observedUnreadList()
  try {
    const fromEvent = unreadDirectMessageRefresh(list.client)
    const fromRead = unreadDirectMessageRefresh(list.client)
    assert.equal(fromRead, fromEvent)
    for (let index = 0; index < 25; index += 1) (index % 2 ? fromRead : fromEvent)()
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(list.requests(), 1)
    list.release()
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(list.requests(), 2)
    list.release()
  } finally { list.close() }
})
