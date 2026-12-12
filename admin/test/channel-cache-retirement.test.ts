import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { channelKeys } from '../src/facades/channels/keys'
import { agentKeys } from '../src/facades/agents/keys'
import { createReadQueryCache, READ_CACHE_KEY } from '../src/lib/read-query-cache'
import { deniedReadFamilies, projectCachedRead, retireDeniedRead } from '../src/providers/read-cache-policy'
import { channels, agents } from '../e2e/read-cache/menu-fixture.mjs'

for (const status of [403, 404]) for (const saving of [false, true]) test(
  `one channel's ${status} retains unrelated menus${saving ? ' during a save' : ''}`, async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const store = new Map<string, string>()
  const cache = createReadQueryCache({ queryClient: client,
    project: projectCachedRead, deniedFamilies: deniedReadFamilies,
    retireDenied: key => retireDeniedRead(client, key), storage: () => ({ getItem: key => store.get(key) ?? null,
      setItem: (key, value) => { store.set(key, value) }, removeItem: key => { store.delete(key) } }) })
  cache.activate('person-team'); cache.start()
  let release: (() => void) | undefined
  let execution: Promise<unknown> | undefined
  try {
    client.setQueryData(channelKeys.all, channels)
    client.setQueryData(channelKeys.navigation, channels)
    client.setQueryData(channelKeys.agentNavigation, channels)
    client.setQueryData(agentKeys.menu('visible'), agents)
    const denied = channels[0]
    const unaffected = channels[1]
    const bound = agentKeys.sidebarConversations(agents[0].id, denied.id, 15)
    const other = agentKeys.sidebarConversations(agents[0].id, unaffected.id, 15)
    client.setQueryData(bound, { pages: [{ data: [] }], pageParams: [undefined] })
    client.setQueryData(other, { pages: [{ data: [] }], pageParams: [undefined] })
    cache.flush()
    if (saving) {
      execution = client.getMutationCache().build(client, {
        mutationFn: () => new Promise<void>(resolve => { release = resolve }),
      }).execute(undefined)
      while (!release) await Promise.resolve()
      client.setQueryData(channelKeys.navigation, channels.map(row => row.id === unaffected.id
        ? { ...row, name: 'Unfinished optimistic rename' } : row))
    }
    await assert.rejects(client.fetchQuery({ queryKey: channelKeys.detail(denied.id),
      queryFn: async () => { throw Object.assign(new Error('Refused'), { status }) } }))
    for (const key of [channelKeys.all, channelKeys.navigation, channelKeys.agentNavigation]) {
      const rows = client.getQueryData<{ id: string }[]>(key)!
      assert(rows.some(row => row.id === unaffected.id), `${key.join('/')} retains its other room`)
      assert(!rows.some(row => row.id === denied.id), `${key.join('/')} removes the refused room`)
    }
    assert.deepEqual(client.getQueryData(agentKeys.menu('visible')), agents)
    assert.equal(client.getQueryData(bound), undefined)
    assert(client.getQueryData(other))
    cache.flush()
    const entries = JSON.parse(store.get(READ_CACHE_KEY)!).entries as { key: unknown[]; data: unknown }[]
    const saved = entries.find(entry => entry.key[0] === 'channels' && entry.key[1] === 'navigation')
    assert(saved)
    assert(!(saved.data as { id: string }[]).some(row => row.id === denied.id))
    assert((saved.data as { id: string }[]).some(row => row.id === unaffected.id))
    if (saving) assert(!store.get(READ_CACHE_KEY)!.includes('Unfinished optimistic rename'))
    assert(entries.some(entry => entry.key[0] === 'agents' && entry.key[1] === 'menu'))
  } finally { cache.stop(); release?.(); await execution; client.clear() }
})

test('a refused channel search is not a refusal of any room', () => {
  const key = channelKeys.messageSearch('room', 'a search')
  assert.deepEqual(deniedReadFamilies(key), [key])
})
