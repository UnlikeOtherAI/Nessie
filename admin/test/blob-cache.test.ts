import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BLOB_CACHE_CAPACITY,
  BLOB_CACHE_MAX_BYTES,
  BLOB_CACHE_SINGLE_MAX_BYTES,
  blobCacheBytes,
  blobCacheKey,
  blobCacheSize,
  clearBlobCache,
  evictUnreferencedBlobs,
  peekBlobUrl,
  pendingBlobReadCount,
  readBlobOnce,
  releaseBlobUrl,
  retainBlobUrl,
  setBlobCacheRevoke,
  storeBlobUrl,
} from '../src/lib/blob-cache.js'

// Step 10 of docs/done/2026-09-01-navigation-motion-system.md (§4.10),
// docs/navigation/overview.md §"Arriving with content".
//
// A `blob:` URL is a document-lifetime resource: dropping the last reference
// without revoking leaks the bytes for the life of the tab, and revoking one an
// <img> still points at renders as a broken image. So the cache revokes only on
// eviction, and only what nobody holds.

const withRevokeLog = (body: (revoked: string[]) => void): void => {
  const revoked: string[] = []
  const previous = setBlobCacheRevoke((url) => revoked.push(url))
  try {
    clearBlobCache()
    body(revoked)
  } finally {
    clearBlobCache()
    setBlobCacheRevoke(previous)
  }
}

test('a miss becomes a hit, and the hit is the same URL', () => {
  withRevokeLog(() => {
    const key = blobCacheKey('/api/attachments/att-1')
    assert.equal(retainBlobUrl(key), null, 'nothing cached yet')

    assert.equal(storeBlobUrl(key, 'blob:one'), 'blob:one')
    assert.equal(peekBlobUrl(key), 'blob:one', 'readable before the effect retains it')
    assert.equal(retainBlobUrl(key), 'blob:one', 'a second mount reuses the bytes')
  })
})

test('the pinned MIME is part of identity — the same path re-typed is a different blob', () => {
  assert.notEqual(
    blobCacheKey('/api/attachments/att-1'),
    blobCacheKey('/api/attachments/att-1', 'application/pdf'),
  )
})

test('a second writer for one key keeps the cached URL and revokes the loser', () => {
  withRevokeLog((revoked) => {
    const key = blobCacheKey('/api/attachments/att-2')
    storeBlobUrl(key, 'blob:first')
    assert.equal(storeBlobUrl(key, 'blob:second'), 'blob:first', 'the DOM sees one URL per key')
    assert.deepEqual(revoked, ['blob:second'])
  })
})

test('eviction revokes, and only what nobody is holding', () => {
  withRevokeLog((revoked) => {
    // Fill to capacity, releasing each so every entry is evictable.
    for (let index = 0; index < BLOB_CACHE_CAPACITY; index += 1) {
      const key = blobCacheKey(`/api/attachments/att-${index}`)
      storeBlobUrl(key, `blob:${index}`)
      releaseBlobUrl(key)
    }
    assert.equal(blobCacheSize(), BLOB_CACHE_CAPACITY)
    assert.deepEqual(revoked, [], 'nothing is revoked while under capacity')

    // A hit refreshes recency, so entry 0 is no longer the oldest.
    assert.equal(retainBlobUrl(blobCacheKey('/api/attachments/att-0')), 'blob:0')
    releaseBlobUrl(blobCacheKey('/api/attachments/att-0'))

    storeBlobUrl(blobCacheKey('/api/attachments/overflow'), 'blob:overflow')
    assert.deepEqual(revoked, ['blob:1'], 'the least recently used entry goes')
    assert.equal(peekBlobUrl(blobCacheKey('/api/attachments/att-1')), null)
    assert.equal(peekBlobUrl(blobCacheKey('/api/attachments/att-0')), 'blob:0')
    assert.equal(blobCacheSize(), BLOB_CACHE_CAPACITY)
  })
})

test('an entry a mounted component still points at is skipped, never revoked', () => {
  withRevokeLog((revoked) => {
    // One held entry (the reference from `storeBlobUrl` is never released),
    // then a full cache of releasable ones on top of it.
    const held = blobCacheKey('/api/attachments/held')
    storeBlobUrl(held, 'blob:held')
    for (let index = 0; index < BLOB_CACHE_CAPACITY; index += 1) {
      const key = blobCacheKey(`/api/attachments/spare-${index}`)
      storeBlobUrl(key, `blob:spare-${index}`)
      releaseBlobUrl(key)
    }

    assert.ok(!revoked.includes('blob:held'), 'a referenced URL is never revoked')
    assert.equal(peekBlobUrl(held), 'blob:held', 'and it is still readable')
    assert.deepEqual(revoked, ['blob:spare-0'])
  })
})

test('clearing revokes everything — the bytes belonged to the session that ended', () => {
  withRevokeLog((revoked) => {
    storeBlobUrl(blobCacheKey('/api/attachments/a'), 'blob:a')
    storeBlobUrl(blobCacheKey('/api/attachments/b'), 'blob:b')
    clearBlobCache()
    assert.deepEqual(revoked.sort(), ['blob:a', 'blob:b'])
    assert.equal(blobCacheSize(), 0)
    assert.equal(peekBlobUrl(blobCacheKey('/api/attachments/a')), null)
  })
})

test('mounts that miss at once share one read until it settles', async () => {
  clearBlobCache()
  const key = blobCacheKey('/api/v1/identity/users/u-1/avatar')
  let reads = 0
  let finish: (blob: Blob) => void = () => undefined
  const read = () => {
    reads += 1
    return new Promise<Blob>((resolve) => { finish = resolve })
  }
  const first = readBlobOnce(key, read)
  const second = readBlobOnce(key, read)
  const third = readBlobOnce(key, read)
  assert.equal(reads, 1, 'three mounts, one request')
  assert.equal(pendingBlobReadCount(), 1)
  const blob = new Blob(['face'])
  finish(blob)
  assert.deepEqual(await Promise.all([first, second, third]), [blob, blob, blob])
  assert.equal(pendingBlobReadCount(), 0, 'a settled read is forgotten')
  void readBlobOnce(key, read).catch(() => undefined)
  assert.equal(reads, 2, 'a later miss reads again')
  clearBlobCache()
})

test('a failed read is shared, then forgotten so the next miss retries', async () => {
  clearBlobCache()
  const key = blobCacheKey('/api/v1/identity/users/u-2/avatar')
  let reads = 0
  const read = () => {
    reads += 1
    return Promise.reject(new Error('401'))
  }
  await Promise.allSettled([readBlobOnce(key, read), readBlobOnce(key, read)])
  assert.equal(reads, 1)
  assert.equal(pendingBlobReadCount(), 0)
  await readBlobOnce(key, read).catch(() => undefined)
  assert.equal(reads, 2)
})

test('evicts unreferenced entries when byte budget is exceeded', () => {
  withRevokeLog((revoked) => {
    const chunk = BLOB_CACHE_SINGLE_MAX_BYTES
    const count = Math.floor(BLOB_CACHE_MAX_BYTES / chunk) + 1
    const keys = Array.from({ length: count }, (_, i) => blobCacheKey('/api/attachments/byte-' + i))
    for (let i = 0; i < keys.length; i += 1) {
      storeBlobUrl(keys[i], `blob:byte-${i}`, chunk)
      releaseBlobUrl(keys[i])
    }
    assert.deepEqual(revoked, ['blob:byte-0'])
    assert.equal(blobCacheSize(), count - 1)
    assert.ok(blobCacheBytes() <= BLOB_CACHE_MAX_BYTES)
  })
})

test('revokes oversized blobs immediately on release', () => {
  withRevokeLog((revoked) => {
    const key = blobCacheKey('/api/attachments/big-pdf')
    storeBlobUrl(key, 'blob:big-pdf', BLOB_CACHE_SINGLE_MAX_BYTES + 1024)
    assert.equal(peekBlobUrl(key), 'blob:big-pdf')
    releaseBlobUrl(key)
    assert.deepEqual(revoked, ['blob:big-pdf'])
    assert.equal(blobCacheSize(), 0)
    assert.equal(blobCacheBytes(), 0)
  })
})

test('evictUnreferencedBlobs frees idle entries while keeping mounted refs alive', () => {
  withRevokeLog((revoked) => {
    const held = blobCacheKey('/api/attachments/held-pressure')
    const idle = blobCacheKey('/api/attachments/idle-pressure')
    storeBlobUrl(held, 'blob:held-pressure', 1024)
    storeBlobUrl(idle, 'blob:idle-pressure', 2048)
    releaseBlobUrl(idle)
    evictUnreferencedBlobs()
    assert.deepEqual(revoked, ['blob:idle-pressure'])
    assert.equal(peekBlobUrl(held), 'blob:held-pressure')
    assert.equal(peekBlobUrl(idle), null)
    assert.equal(blobCacheBytes(), 1024)
  })
})
