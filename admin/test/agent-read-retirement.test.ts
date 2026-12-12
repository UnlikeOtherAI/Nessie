import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { agentTodoKeys } from '../src/facades/agent-todos/keys'
import { agentKeys } from '../src/facades/agents/keys'
import { paginationKeys } from '../src/lib/query-keys'
import { createReadQueryCache, READ_CACHE_KEY } from '../src/lib/read-query-cache'
import { deniedReadFamilies, projectCachedRead, retireDeniedRead } from '../src/providers/read-cache-policy'

const NOW = 1_800_000_000_000
const agentId = '11111111-1111-4111-8111-111111111111'
const other = '55555555-5555-4555-8555-555555555555'
const detailKey = agentKeys.detail(agentId, 'admitted-generation')
const record = { id: agentId, name: 'Research assistant' }
const menu = [{ id: agentId, name: 'Research assistant', role: 'Assistant', channelIds: [] }]
const refusal = (status: number) => () => Promise.reject(Object.assign(new Error('Agent not found'), { status }))

/** Wired as `createTeamQueryState` wires the admin's own cache. */
const harness = () => {
  const values = new Map<string, string>()
  const storage = { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) } }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const cache = createReadQueryCache({ queryClient: client, storage: () => storage, project: projectCachedRead,
    deniedFamilies: deniedReadFamilies, retireDenied: key => retireDeniedRead(client, key), now: () => NOW })
  cache.activate('opaque-authority'); cache.start()
  client.setQueryData(agentKeys.all, [record], { updatedAt: NOW })
  client.setQueryData(agentKeys.menu('visible'), menu, { updatedAt: NOW })
  client.setQueryData(agentKeys.activity(agentId), { items: [] }, { updatedAt: NOW })
  client.setQueryData(agentKeys.skills(other), { mode: 'all_published' }, { updatedAt: NOW })
  cache.flush()
  return { client, values, close: () => { cache.stop(); client.clear() } }
}

test('a suggestions 404 preserves admitted conversation lists and a list refusal still clears them', async () => {
  const { client, close } = harness()
  try {
    const sidebar = agentKeys.sidebarConversations(agentId, 'room-id', 15)
    const room = agentKeys.roomConversations(agentId, 'room-id', 30)
    const suggestions = agentKeys.suggestions(agentId, 'room-id')
    const pages = { pages: [{ data: [] }], pageParams: [undefined] }
    client.setQueryData(sidebar, pages)
    client.setQueryData(room, pages)
    await assert.rejects(client.fetchQuery({ queryKey: suggestions, queryFn: refusal(404) }))
    for (const key of [sidebar, room]) {
      assert.equal(client.getQueryState(key)?.status, 'success')
      assert.deepEqual(client.getQueryData(key), pages)
    }
    assert.equal(client.getQueryState(suggestions)?.status, 'error')
    await assert.rejects(client.fetchQuery({ queryKey: room, queryFn: refusal(403) }))
    assert.equal(client.getQueryData(sidebar), undefined)
  } finally {
    close()
  }
})

test('a refused part of an agent leaves its record and its other parts, and asks for the record again', async () => {
  // Production, 2026-11-10: `/api/v1/agents/:id/skills` answered 404 for an agent
  // whose record had just loaded. The refusal retired the record with it, so
  // the page said the agent could not be found and every tab went with Skills.
  const parts = [
    agentKeys.skills(agentId), agentKeys.skillCategories(agentId),
    paginationKeys.page(agentKeys.skillCatalogue(agentId), '{}', undefined, 'forward', 20),
    agentKeys.documents(agentId), agentKeys.triggers(agentId),
    agentKeys.funding(agentId, 'team', 'admitted-generation'),
    agentTodoKeys.instances(agentId), agentTodoKeys.items(agentId), agentTodoKeys.templates(agentId),
  ]
  for (const status of [403, 404]) for (const part of parts) {
    const h = harness()
    const label = `${status} on ${JSON.stringify(part)}`
    try {
      h.client.setQueryData(detailKey, record, { updatedAt: NOW })
      await assert.rejects(h.client.fetchQuery({ queryKey: part, queryFn: refusal(status) }))
      assert.deepEqual(h.client.getQueryData(detailKey), record, `${label}: the record stays`)
      assert.equal(h.client.getQueryState(detailKey)?.status, 'success', `${label}: the page keeps its agent`)
      assert.deepEqual(h.client.getQueryData(agentKeys.activity(agentId)), { items: [] }, `${label}: other parts stay`)
      assert.deepEqual(h.client.getQueryData(agentKeys.all), [record], `${label}: the list stays`)
      assert.deepEqual(h.client.getQueryData(agentKeys.skills(other)), { mode: 'all_published' },
        `${label}: another agent is untouched`)
      assert.equal(h.client.getQueryState(part)?.status, 'error', `${label}: the part says it failed`)
      assert.equal(h.client.getQueryState(detailKey)?.isInvalidated, true, `${label}: the record is asked again`)
    } finally { h.close() }
  }
})

test('the record a refused part asks for again decides whether the agent is gone', async () => {
  // A person whose access really was withdrawn still loses the agent's reads
  // at once: the open page's record is fetched again, and its own refusal
  // retires the agent. An answer keeps the page, and only the part has failed.
  for (const gone of [false, true]) {
    const h = harness()
    let reads = 0
    const observer = new QueryObserver(h.client, { queryKey: detailKey, staleTime: Infinity, retry: false,
      queryFn: () => { reads++; return gone && reads > 1 ? refusal(404)() : Promise.resolve(record) } })
    const unsubscribe = observer.subscribe(() => undefined)
    try {
      await observer.refetch()
      await assert.rejects(h.client.fetchQuery({ queryKey: agentKeys.skills(agentId), queryFn: refusal(404) }))
      for (let tries = 0; tries < 100 && (reads < 2 || h.client.isFetching({ queryKey: detailKey }) > 0); tries++) {
        await new Promise(resolve => setTimeout(resolve, 5))
      }
      assert.equal(reads, 2, 'the open record is read once more')
      assert.deepEqual(h.client.getQueryData(detailKey), gone ? undefined : record)
      assert.deepEqual(h.client.getQueryData(agentKeys.activity(agentId)), gone ? undefined : { items: [] },
        gone ? 'a refused record retires that agent and its parts' : 'an answered record keeps them')
      assert.deepEqual(h.client.getQueryData(agentKeys.all), [record], 'the list is not a part of one agent')
    } finally { unsubscribe(); h.close() }
  }
})

test('a refused agent record or model-options read never retires the list or the menu', async () => {
  // Neither was a named part, so both fell through to every `['agents', ...]`
  // query: opening a link to an agent that was gone blanked the sidebar.
  const refused = [detailKey, agentKeys.modelOptions(agentId, 'admitted-generation'),
    agentKeys.modelOptions(undefined, null, true)]
  for (const status of [403, 404]) for (const key of refused) {
    const h = harness()
    try {
      await assert.rejects(h.client.fetchQuery({ queryKey: key, queryFn: refusal(status) }))
      assert.deepEqual(h.client.getQueryData(agentKeys.all), [record], 'the list keeps its rows')
      assert.deepEqual(h.client.getQueryData(agentKeys.menu('visible')), menu, 'and the menu its projection')
      assert(h.values.get(READ_CACHE_KEY)?.includes('Research assistant'), 'the saved menu is not discarded')
      // Only the record speaks for the agent: its refusal retires the agent's parts.
      assert.deepEqual(h.client.getQueryData(agentKeys.activity(agentId)),
        key === detailKey ? undefined : { items: [] })
      assert.deepEqual(h.client.getQueryData(agentKeys.skills(other)), { mode: 'all_published' })
    } finally { h.close() }
  }
})
