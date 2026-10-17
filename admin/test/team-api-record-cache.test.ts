import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { createReadQueryCache, READ_CACHE_KEY } from '../src/lib/read-query-cache.js'
import { projectCachedRead } from '../src/providers/read-cache-policy.js'
import { teamKeys } from '../src/facades/team/keys.js'

const record = {
  id: '0b6f1c2a-3d4e-4f50-8a61-72839a4b5c6d',
  name: 'Operations',
  memberCount: null,
  projectId: '1b6f1c2a-3d4e-4f50-8a61-72839a4b5c6d',
  callProvider: 'jitsi',
  createdAt: '2026-10-16T12:00:00.000Z',
  externallyManaged: true,
  callProviderAvailability: {
    google_meet: false,
    jitsi: true,
    microsoft_teams: false,
  },
}

const createStore = () => {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  }
}

const createCache = (storage: ReturnType<typeof createStore>) => {
  const queryClient = new QueryClient()
  const cache = createReadQueryCache({ queryClient, storage: () => storage, project: projectCachedRead })
  cache.start()
  cache.activate('team-api-contract')
  return { cache, queryClient }
}

test('team read cache preserves provider controls and locally owned labels', () => {
  const storage = createStore()
  const first = createCache(storage)
  first.queryClient.setQueryData(teamKeys.all, [record])
  first.cache.stop()

  const snapshot = JSON.parse(storage.getItem(READ_CACHE_KEY) ?? '{"entries":[]}') as {
    entries: Array<{ data: Array<Record<string, unknown>> }>
  }
  assert.equal(snapshot.entries[0]?.data[0]?.externallyManaged, true)
  assert.equal(snapshot.entries[0]?.data[0]?.name, record.name)
  assert.deepEqual(snapshot.entries[0]?.data[0]?.callProviderAvailability, record.callProviderAvailability)

  const restored = createCache(storage)
  assert.deepEqual(restored.queryClient.getQueryData(teamKeys.all), [record])
  restored.cache.stop()
  restored.queryClient.clear()
  first.queryClient.clear()
})
