import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'

import { cacheSavedChannelMute } from '../src/facades/channels/channel-cache'
import { channelKeys } from '../src/facades/channels/keys'
import type { ChannelRecord } from '../src/lib/api-client'

test('a background channel list or detail read cannot undo a confirmed notification choice', async () => {
  const cache = new QueryClient()
  const room = { id: 'design', muted: false } as ChannelRecord
  const other = { id: 'sales', muted: false } as ChannelRecord
  const detail = channelKeys.detail(room.id)
  const list = [room, other]
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  const reads = [channelKeys.all, channelKeys.archived, detail].map((queryKey) => {
    const previous = queryKey === detail ? room : list
    cache.setQueryData(queryKey, previous)
    return cache.fetchQuery({ queryKey, queryFn: async () => { await held; return previous } })
  })
  const finished = Promise.allSettled(reads)
  try {
    await cacheSavedChannelMute(cache, room.id, true)
    release()
    await finished
    const saved = { ...room, muted: true }
    assert.deepEqual(cache.getQueryData(detail), saved)
    for (const key of [channelKeys.all, channelKeys.archived]) {
      assert.deepEqual(cache.getQueryData(key), [saved, other])
    }

    // A newer full read still owns the value. Limited doors never acquire membership fields.
    cache.setQueryData(channelKeys.all, list)
    assert.deepEqual(cache.getQueryData(channelKeys.all), list)
    cache.setQueryData(detail, { access: 'limited' })
    await cacheSavedChannelMute(cache, room.id, false)
    assert.deepEqual(cache.getQueryData(detail), { access: 'limited' })
  } finally {
    release()
    cache.clear()
  }
})

test('an initial archived list receives the choice without blocking an open room', async () => {
  const cache = new QueryClient()
  const room = { id: 'sales', muted: false } as ChannelRecord
  cache.setQueryData(channelKeys.detail(room.id), room)
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  const initial = cache.fetchQuery({
    queryKey: channelKeys.archived,
    queryFn: async () => { await held; return [room] },
  })
  try {
    await cacheSavedChannelMute(cache, room.id, true)
    assert.deepEqual(cache.getQueryData(channelKeys.detail(room.id)), { ...room, muted: true })
    release()
    await initial
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(cache.getQueryData(channelKeys.archived), [{ ...room, muted: true }])
  } finally {
    release()
    cache.clear()
  }
})
