import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { createLayerReads, refreshLayerReads } from '../src/navigation/layer-read-activity.js'

const fixture = async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  const counts = new Map<string, number>()
  const cleanup: (() => void)[] = []
  const observe = async (key: string, active = true) => {
    const options = { queryKey: ['layer-read', key], queryFn: async () => {
      counts.set(key, (counts.get(key) ?? 0) + 1)
      return key
    } }
    await client.fetchQuery(options)
    if (active) cleanup.push(new QueryObserver(client, options).subscribe(() => undefined))
  }
  for (const key of ['visible', 'sibling', 'global']) await observe(key)
  await observe('inactive', false)
  counts.clear()
  return { client, counts, cleanup: () => { for (const stop of cleanup) stop(); client.clear() } }
}

test('layer read registration retains one key until its last observer leaves', () => {
  const reads = createLayerReads()
  const first = reads.register(['tasks', 'project'])
  const second = reads.register(['tasks', 'project'])
  assert.deepEqual(reads.keys(), [['tasks', 'project']])
  first()
  assert.equal(reads.keys().length, 1)
  second()
  assert.deepEqual(reads.keys(), [])
})

test('partial registration preserves visible unadapted and global reads on the actual team client', async () => {
  const current = await fixture()
  const retired = await fixture()
  try {
    const reads = createLayerReads()
    reads.register(['layer-read', 'visible'])
    await refreshLayerReads(current.client, reads)
    assert.deepEqual([...current.counts.keys()].sort(), ['global', 'sibling', 'visible'])
    assert.equal(current.counts.has('inactive'), false)
    assert.deepEqual([...retired.counts], [], 'a static app client cannot stand in for the keyed team client')
  } finally { current.cleanup(); retired.cleanup() }
})

test('an unadapted page with no registrations still refreshes its active content', async () => {
  const f = await fixture()
  try {
    await refreshLayerReads(f.client, createLayerReads())
    assert.deepEqual([...f.counts.keys()].sort(), ['global', 'sibling', 'visible'])
    assert.equal(f.counts.has('inactive'), false)
  } finally { f.cleanup() }
})

test('pull joins an existing canonical fetch instead of aborting another observer', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  let finish!: () => void
  const held = new Promise<void>((resolve) => { finish = resolve })
  let reads = 0
  let aborted = false
  const options = { queryKey: ['shared'], queryFn: async ({ signal }: { signal: AbortSignal }) => {
    reads += 1
    signal.addEventListener('abort', () => { aborted = true }, { once: true })
    await held
    return 'current'
  } }
  const observer = new QueryObserver(client, options)
  const global = new QueryObserver(client, options)
  const stop = observer.subscribe(() => undefined)
  const stopGlobal = global.subscribe(() => undefined)
  try {
    const ownership = createLayerReads()
    ownership.register(['shared'])
    observer.setOptions({ ...options, enabled: false })
    const refreshing = refreshLayerReads(client, ownership)
    assert.equal(reads, 1)
    assert.equal(aborted, false)
    finish()
    await refreshing
    assert.equal(client.getQueryData(['shared']), 'current')
    assert.equal(reads, 1)
  } finally { finish(); stop(); stopGlobal(); client.clear() }
})
