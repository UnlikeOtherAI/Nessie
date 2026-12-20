import assert from 'node:assert/strict'
import test from 'node:test'

import {
  lastLoadedNativeAvatar,
  loadNativeAvatar,
  nativeAvatarRefreshGeneration,
  requestNativeAvatarRefresh,
  resetNativeAvatarCache,
  subscribeNativeAvatarRefresh,
} from './native-avatar-source'

const URL = 'https://authentication.example/teams/design/avatar?size=128'

type Reply = { body: Uint8Array | string; etag?: string; status?: number; type?: string }

const fakeFetch = (replies: Reply[]) => {
  const sent: Record<string, string>[] = []
  const fetchImpl = async (_url: string, init: { headers: Record<string, string> }) => {
    sent.push(init.headers)
    const reply = replies.shift()
    assert.ok(reply, 'unexpected avatar request')
    const status = reply.status ?? 200
    const headers = new Headers({
      ...(reply.type ? { 'content-type': reply.type } : {}),
      ...(reply.etag ? { etag: reply.etag } : {}),
    })
    const bytes = typeof reply.body === 'string' ? new TextEncoder().encode(reply.body) : reply.body
    return {
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
      headers,
      ok: status >= 200 && status < 300,
      status,
      text: async () => new TextDecoder().decode(bytes),
    }
  }
  return { fetchImpl, sent }
}

test('a replaced avatar at the same URL is reloaded, not served from cache', async () => {
  resetNativeAvatarCache()
  const { fetchImpl, sent } = fakeFetch([
    { body: new Uint8Array([1, 2, 3]), etag: '"old"', type: 'image/png' },
    { body: new Uint8Array([4, 5, 6]), etag: '"new"', type: 'image/png' },
  ])

  const first = await loadNativeAvatar(URL, { fetchImpl })
  assert.deepEqual(first, { kind: 'raster', uri: 'data:image/png;base64,AQID', fit: 'cover' })
  // The first request still carries If-None-Match: it is what makes React
  // Native's iOS networking bypass the stale local URL cache.
  assert.ok(sent[0]?.['If-None-Match'])
  assert.notEqual(sent[0]?.['If-None-Match'], '"old"')

  const second = await loadNativeAvatar(URL, { fetchImpl })
  assert.equal(sent[1]?.['If-None-Match'], '"old"')
  assert.deepEqual(second, { kind: 'raster', uri: 'data:image/png;base64,BAUG', fit: 'cover' })
  assert.deepEqual(lastLoadedNativeAvatar(URL), second)
})

test('an unchanged avatar answers 304 and keeps the picture already loaded', async () => {
  resetNativeAvatarCache()
  const { fetchImpl } = fakeFetch([
    { body: '<svg xmlns="http://www.w3.org/2000/svg"/>', etag: '"svg"', type: 'image/svg+xml' },
    { body: '', status: 304 },
  ])

  const first = await loadNativeAvatar(URL, { fetchImpl })
  assert.equal(first.kind, 'svg')
  assert.deepEqual(await loadNativeAvatar(URL, { fetchImpl }), first)
})

test('a failed or empty response rejects so the caller can keep its picture', async () => {
  resetNativeAvatarCache()
  const { fetchImpl } = fakeFetch([
    { body: '', status: 304 },
    { body: '', status: 500 },
    { body: new Uint8Array(), type: 'image/png' },
  ])
  await assert.rejects(loadNativeAvatar(URL, { fetchImpl }))
  await assert.rejects(loadNativeAvatar(URL, { fetchImpl }))
  await assert.rejects(loadNativeAvatar(URL, { fetchImpl }))
  assert.equal(lastLoadedNativeAvatar(URL), null)
})

test('a refresh request notifies subscribers and advances the generation', () => {
  let calls = 0
  const before = nativeAvatarRefreshGeneration()
  const unsubscribe = subscribeNativeAvatarRefresh(() => {
    calls += 1
  })
  requestNativeAvatarRefresh()
  unsubscribe()
  requestNativeAvatarRefresh()
  assert.equal(calls, 1)
  assert.equal(nativeAvatarRefreshGeneration(), before + 2)
})

test('a bounded wide theme PNG preserves its proportions directly without fetching or accepting active content', async () => {
  const uri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAABCAYAAAD5PA/NAAAAC0lEQVR4nGP4jwYAh4kP8cFwXsMAAAAASUVORK5CYII='
  const fetchImpl = (() => { throw new Error('Theme PNG must not use the network') }) as typeof fetch
  assert.deepEqual(await loadNativeAvatar(uri, { fetchImpl }), { kind: 'raster', uri, fit: 'contain' })
  await assert.rejects(loadNativeAvatar('data:image/svg+xml;base64,PHN2Zy8+', { fetchImpl }))
  await assert.rejects(loadNativeAvatar(`data:image/png;base64,iVBORw0KGgo${'A'.repeat(50_000)}`, { fetchImpl }))
})

test('personal UOA pictures accept the WebView byte relay without the theme-mark PNG restriction', async () => {
  const fetchImpl = (() => { throw new Error('Inline account pictures must not refetch credentials') }) as typeof fetch
  for (const type of ['jpeg', 'webp', 'png']) {
    const uri = `data:image/${type};base64,AQID`
    assert.deepEqual(await loadNativeAvatar(uri, { fetchImpl, purpose: 'person' }),
      { kind: 'raster', uri, fit: 'cover' })
  }
  const xml = '<svg xmlns="http://www.w3.org/2000/svg"><text>Ž</text></svg>'
  const uri = `data:image/svg+xml;base64,${Buffer.from(xml).toString('base64')}`
  assert.deepEqual(await loadNativeAvatar(uri, { fetchImpl, purpose: 'person' }), { kind: 'svg', xml })
  assert.deepEqual(await loadNativeAvatar(uri.replace(';base64,', ';charset=utf-8;base64,'), { purpose: 'person' }),
    { kind: 'svg', xml })
  const photo = `data:image/jpeg;base64,${'A'.repeat(400_000)}`
  assert.deepEqual(await loadNativeAvatar(photo, { purpose: 'person' }), { kind: 'raster', uri: photo, fit: 'cover' })
  await assert.rejects(loadNativeAvatar('data:text/html;base64,PHNjcmlwdC8+', { purpose: 'person' }))
  await assert.rejects(loadNativeAvatar(`data:image/jpeg;base64,${'A'.repeat(7_000_000)}`, { purpose: 'person' }))
})

test('the team picker shows inline team images with their original proportions', async () => {
  const uri = 'data:image/jpeg;base64,AQID'
  assert.deepEqual(await loadNativeAvatar(uri, { purpose: 'team' }), { kind: 'raster', uri, fit: 'contain' })
})

test('bounds the fetched avatar cache to an LRU cap', async () => {
  resetNativeAvatarCache()
  const { fetchImpl } = fakeFetch(Array.from({ length: 20 }, () => ({ body: new Uint8Array([1]) })))
  for (let i = 0; i < 20; i += 1) {
    await loadNativeAvatar(`https://auth.example/avatar/${i}`, { fetchImpl })
  }
  assert.equal(lastLoadedNativeAvatar('https://auth.example/avatar/0'), null)
  assert.ok(lastLoadedNativeAvatar('https://auth.example/avatar/19'))
  resetNativeAvatarCache()
})

test('a memory warning prevents in-flight photos from refilling the cache', async () => {
  resetNativeAvatarCache()
  const { fetchImpl } = fakeFetch([{ body: new Uint8Array([1]) }])
  const pending = loadNativeAvatar(URL, { fetchImpl })
  resetNativeAvatarCache()
  assert.equal((await pending).kind, 'raster')
  assert.equal(lastLoadedNativeAvatar(URL), null)
})

test('an unchanged avatar is retained when a less recent one can be evicted', async () => {
  resetNativeAvatarCache()
  const picture = { body: new Uint8Array([1]), etag: '"one"' }
  const { fetchImpl } = fakeFetch([...Array.from({ length: 16 }, () => picture),
    { body: '', status: 304 }, picture])
  for (let i = 0; i < 16; i++) await loadNativeAvatar(URL + i, { fetchImpl })
  const previous = lastLoadedNativeAvatar(URL + 0)
  const unchanged = loadNativeAvatar(URL + 0, { fetchImpl })
  await loadNativeAvatar(URL + 16, { fetchImpl })
  assert.equal(await unchanged, previous)
  assert.equal(lastLoadedNativeAvatar(URL + 0), previous)
  assert.equal(lastLoadedNativeAvatar(URL + 1), null)
  resetNativeAvatarCache()
})
