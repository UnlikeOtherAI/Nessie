import assert from 'node:assert/strict'
import test from 'node:test'
import {
  SourceHttpError, SourceRateLimitedError, SourceResponseTooLargeError,
  type ConnectionContext, type SourceFetchInput, type SyncCheckpoint,
} from '@nessie/board-sources'
import { createTrelloAdapter } from '../src/adapter.js'
import type { TrelloTransport } from '../src/http.js'

const ctx = { connectionId: 'c', organizationId: 'o', ownerUserId: 'u', provider: 'trello', externalAccountId: 'm',
  externalTenantId: '', credential: { accessToken: 'member-token', scopes: [] } } as unknown as ConnectionContext
const board = { boardId: 'board-1' }
const lists = [{ id: 'list-1', name: 'To do', pos: 1 }]
const card = (id: number, dateLastActivity = '2026-09-02T00:00:00.000Z') => ({ id: String(id), idShort: id, name: 'x',
  desc: '', url: 'https://trello.com/c/a', closed: false, idList: 'list-1', labels: [], dateLastActivity })
const adapterFor = (cards: (input: SourceFetchInput) => unknown) => {
  const calls: SourceFetchInput[] = []
  const transport = { json: async (input: SourceFetchInput) => {
    calls.push(input)
    return new URL(input.url).pathname.endsWith('/lists') ? lists : cards(input)
  } } as unknown as TrelloTransport
  return { adapter: createTrelloAdapter({ apiKey: 'app-key', transport } as never), calls }
}
const limitOf = (input: SourceFetchInput) => Number(new URL(input.url).searchParams.get('limit'))
const fetchPage = (adapter: ReturnType<typeof createTrelloAdapter>, checkpoint: SyncCheckpoint) =>
  adapter.fetchPage(ctx, board, checkpoint, { syncWindowDays: 30 })

test('one card over the cap is an error after every smaller page was tried', async () => {
  const limits: number[] = []
  const { adapter } = adapterFor((input) => { limits.push(limitOf(input)); throw new SourceResponseTooLargeError(200) })
  await assert.rejects(fetchPage(adapter, { phase: 'initial' }), SourceResponseTooLargeError)
  assert.deepEqual(limits, [32, 16, 8, 4, 2, 1])
})

test('no other failure is retried with a smaller page', async () => {
  for (const failure of [new SourceRateLimitedError(5_000), new SourceHttpError(500, ''), new SourceResponseTooLargeError(502)]) {
    let reads = 0
    const { adapter } = adapterFor(() => { reads += 1; throw failure })
    await assert.rejects(fetchPage(adapter, { phase: 'initial' }), (error) => error === failure)
    assert.equal(reads, 1)
  }
})

// Trello IDs have a fixed width, so they also sort as text.
test('a board of many pages is read once, in order, without credentials in a URL', async () => {
  const all = Array.from({ length: 70 }, (_, index) => card(2_000 - index))
  const { adapter, calls } = adapterFor((input) => {
    const url = new URL(input.url)
    assert.equal(url.searchParams.get('sort'), '-id')
    const before = url.searchParams.get('before')
    return all.filter((item) => !before || Number(item.id) < Number(before)).slice(0, limitOf(input))
  })
  const started = Date.now()
  let checkpoint: SyncCheckpoint = { phase: 'initial' }
  const seen: string[] = []
  for (let page = 0; page < 10 && checkpoint.lane !== 'comments'; page += 1) {
    const next = await fetchPage(adapter, checkpoint)
    seen.push(...next.items.map((item) => item.externalId))
    assert.equal(next.hasMore, true)
    checkpoint = JSON.parse(JSON.stringify(next.checkpoint)) as SyncCheckpoint
  }
  assert.deepEqual(seen, all.map((item) => item.id))
  assert.equal(checkpoint.lane, 'comments')
  assert.equal(checkpoint.cursor, undefined)
  assert.ok(Date.parse(checkpoint.since!) <= started)
  for (const call of calls) {
    assert.doesNotMatch(call.url, /app-key|member-token/)
    assert.match(new Headers(call.headers).get('authorization') ?? '', /OAuth oauth_consumer_key="app-key", oauth_token="member-token"/)
  }
})
