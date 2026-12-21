import assert from 'node:assert/strict'
import test from 'node:test'
import type { ApiClient } from '../src/lib/api-client'
import { activateTeamContent, readTeamContentContext, retireTeamContent } from '../src/lib/team-content-context'
import { createSenderActivityReader } from '../src/facades/comms/sender-activity'
import { threadMessagesInfiniteQueryOptions } from '../src/facades/threads/queries'
import { QueryClient } from '@tanstack/react-query'

const prepare = (respond: (ids: string[]) => unknown) => {
  activateTeamContent({ apiOrigin: 'http://fixture', userId: 'person', organizationId: 'org', teamId: 'A' })
  const requests: string[][] = []
  const api = { get: async (path: string) => {
    const url = new URL(path, 'http://fixture')
    assert.equal(url.pathname, '/api/v1/comms/conversations/anchor/sender/activity')
    assert.equal(url.searchParams.get('identityId'), 'sender')
    assert.equal(url.searchParams.get('endpointId'), 'channel')
    const ids = url.searchParams.get('threadIds')!.split(',')
    requests.push(ids)
    return respond(ids)
  } } as unknown as ApiClient
  const read = createSenderActivityReader(api, readTeamContentContext(), 'anchor', 'sender', 'channel')
  return { api, requests, read }
}

const pages = (ids: string[]) => ({
  pages: [...ids].reverse().map(threadId => ({ threadId, page: { data: [{ threadId }] } })),
})

test('sender reads bound and join first pages, preserve order and start fresh on the next refresh', async () => {
  const { requests, read } = prepare(pages)
  const ids = Array.from({ length: 47 }, (_, i) => String(i))
  const results = await Promise.all(ids.map(read))
  assert.deepEqual(results.map(row => row.data[0]?.threadId), ids)
  assert.deepEqual(requests.map(group => group.length), [20, 20, 7])
  await Promise.all([read('1'), read('1'), read('2')])
  assert.deepEqual(requests.at(-1), ['1', '2'])
})

test('an omitted thread never borrows another page and the next read recovers after a failure', async () => {
  let fail = true
  const { read } = prepare(ids => {
    if (fail) throw new Error('unavailable')
    return pages(ids.filter(id => id !== 'missing'))
  })
  await assert.rejects(read('a'), /unavailable/)
  fail = false
  const [page] = await Promise.all([read('a'), assert.rejects(read('missing'), /unavailable/)])
  assert.equal(page.data[0]?.threadId, 'a')
})

test('retiring the team fences a queued read and an in-flight response', async () => {
  const queued = prepare(pages)
  const response = queued.read('a')
  retireTeamContent()
  await assert.rejects(response, { name: 'AbortError' })
  assert.equal(queued.requests.length, 0)
  const running = prepare(ids => { retireTeamContent(); return pages(ids) })
  await assert.rejects(running.read('b'), { name: 'AbortError' })
  assert.equal(running.requests.length, 1)
})

test('a sender thread uses the same cache and older cursor as the direct conversation', async () => {
  const { api, read, requests } = prepare(() => ({
    pages: [{ threadId: 'first', page: { data: [], meta: { hasMore: true, nextCursor: 'older' } } }],
  }))
  const calls: string[] = []
  const client = new QueryClient()
  const getPage = async (path: string) => { calls.push(path); return { data: [] } }
  const options = threadMessagesInfiniteQueryOptions({ ...api, getPage } as ApiClient, 'first', undefined, read)
  const result = await client.fetchInfiniteQuery({ ...options, pages: 2 })
  assert.equal(requests.length, 1)
  assert.deepEqual(calls, ['/api/v1/messaging/threads/first/messages?before=older'])
  assert.deepEqual(result.pageParams, [undefined, 'older'])
  assert.deepEqual(client.getQueryData(threadMessagesInfiniteQueryOptions(api, 'first').queryKey), result)
  client.clear()
})
