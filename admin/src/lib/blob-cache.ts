import { readTeamContentContext } from './team-content-context'

/**
 * One in-memory cache of authed object URLs, behind `useAuthedObjectUrl`
 * (docs/navigation/overview.md §"Arriving with content").
 *
 * An authed image cannot be a plain `<img src>` — the bytes need an
 * `Authorization` header — so every avatar, app icon and attachment preview is
 * fetched into a blob and handed to the DOM as an `blob:` URL. Without a cache
 * that fetch happened on *every mount*: the same face in the sidebar, in the
 * message row and in the header was three requests and three decodes, and a
 * screen the stack retained re-fetched all of them the moment it came back.
 *
 * The cache is bounded and reference-counted, because a `blob:` URL is a
 * document-lifetime resource: dropping the last reference without revoking it
 * leaks the bytes for the life of the tab, and revoking one an `<img>` still
 * points at renders as a broken image. So an entry is revoked only when it is
 * evicted, and only an entry nobody holds may be evicted.
 *
 * Keyed by request path (plus the caller's pinned MIME, which changes the blob
 * that was built) and deliberately NOT by token: the bytes are already fetched
 * and stay valid across the 30-minute token rotation that used to re-fetch
 * every image on the screen. A session change is a different matter — the next
 * person must not read the previous one's cached bytes — so the auth session
 * clears the whole cache on sign-out.
 */

export const BLOB_CACHE_CAPACITY = 96
export const BLOB_CACHE_MAX_BYTES = 24 * 1024 * 1024
export const BLOB_CACHE_SINGLE_MAX_BYTES = 4 * 1024 * 1024

type BlobCacheEntry = {
  refs: number
  sizeBytes: number
  url: string
}

type RevokeFn = (url: string) => void

// `URL.revokeObjectURL` is read through a seam so a test can observe eviction
// without a DOM. Production never replaces it.
let revoke: RevokeFn = (url) => {
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url)
  }
}

/** Test seam. Returns the previous implementation so a test can restore it. */
export const setBlobCacheRevoke = (next: RevokeFn): RevokeFn => {
  const previous = revoke
  revoke = next
  return previous
}

// Insertion order is recency order: a hit deletes and re-sets its key, so the
// oldest live entry is always the first one the iterator yields.
const entries = new Map<string, BlobCacheEntry>()
let totalBytes = 0

export const blobCacheKey = (path: string, mime?: string): string =>
  JSON.stringify([readTeamContentContext().key, path, mime ?? null])

const deleteEntry = (key: string, entry: BlobCacheEntry) => {
  entries.delete(key)
  totalBytes = Math.max(0, totalBytes - entry.sizeBytes)
  revoke(entry.url)
}

const evictIfOverCapacity = () => {
  if (entries.size <= BLOB_CACHE_CAPACITY && totalBytes <= BLOB_CACHE_MAX_BYTES) return
  for (const [key, entry] of entries) {
    if (entries.size <= BLOB_CACHE_CAPACITY && totalBytes <= BLOB_CACHE_MAX_BYTES) return
    // An entry a mounted component still points at is skipped rather than
    // revoked; it becomes evictable as soon as that component unmounts.
    if (entry.refs > 0) continue
    deleteEntry(key, entry)
  }
}

/**
 * The cached URL for `key`, or null. A hit takes a reference and refreshes the
 * entry's recency, so the caller MUST pair it with `releaseBlobUrl`.
 */
export const retainBlobUrl = (key: string): string | null => {
  const entry = entries.get(key)
  if (!entry) return null
  entry.refs += 1
  entries.delete(key)
  entries.set(key, entry)
  return entry.url
}

/**
 * The cached URL for `key` without taking a reference or moving its recency.
 * For a render that needs the value before its effect can retain it; the effect
 * that follows is what keeps it alive.
 */
export const peekBlobUrl = (key: string): string | null => entries.get(key)?.url ?? null

/**
 * Record a freshly fetched object URL and take a reference to it. A second
 * writer for the same key (two components missing at once) keeps the entry that
 * is already cached and revokes the loser's URL, so the DOM only ever sees one
 * live URL per key.
 */
export const storeBlobUrl = (key: string, url: string, sizeBytes = 0): string => {
  const normalizedSize = Number.isFinite(sizeBytes) && sizeBytes > 0 ? sizeBytes : 0
  const existing = entries.get(key)
  if (existing) {
    if (existing.url !== url) revoke(url)
    if (existing.sizeBytes === 0 && normalizedSize > 0) {
      existing.sizeBytes = normalizedSize
      totalBytes += normalizedSize
    }
    existing.refs += 1
    entries.delete(key)
    entries.set(key, existing)
    return existing.url
  }
  entries.set(key, { refs: 1, sizeBytes: normalizedSize, url })
  totalBytes += normalizedSize
  evictIfOverCapacity()
  return url
}

/** Drop one reference. Oversized blobs (e.g. PDFs, videos) are revoked immediately when unreferenced. */
export const releaseBlobUrl = (key: string): void => {
  const entry = entries.get(key)
  if (!entry) return
  entry.refs = Math.max(0, entry.refs - 1)
  if (entry.refs === 0 && entry.sizeBytes > BLOB_CACHE_SINGLE_MAX_BYTES) {
    deleteEntry(key, entry)
    return
  }
  evictIfOverCapacity()
}

/** Evict every unreferenced blob immediately (called on a native memory warning). */
export const evictUnreferencedBlobs = (): void => {
  for (const [key, entry] of entries) {
    if (entry.refs > 0) continue
    deleteEntry(key, entry)
  }
}

// One network read per key at a time. Without it, a face that mounts in three
// places on one cold screen (sidebar, header, message row) missed three times
// and fetched three times, because the bytes land in `entries` only once a read
// finishes. The read is bound to the team-content signal, never to one mount,
// so one component unmounting cannot abort the read the others are waiting on.
const pending = new Map<string, Promise<Blob>>()

/**
 * Join the read already in flight for `key`, or start `read` as that read.
 * Each waiter still stores its own object URL through `storeBlobUrl`, which
 * keeps one live URL per key.
 */
export const readBlobOnce = (key: string, read: () => Promise<Blob>): Promise<Blob> => {
  const existing = pending.get(key)
  if (existing) return existing
  const request = read().finally(() => {
    if (pending.get(key) === request) pending.delete(key)
  })
  pending.set(key, request)
  return request
}

/** Test-only: how many reads are in flight. */
export const pendingBlobReadCount = (): number => pending.size

/**
 * Revoke and forget everything. Called when the signed-in session ends: the
 * cached bytes were fetched with that session's token and must not outlive it.
 */
export const clearBlobCache = (): void => {
  for (const entry of entries.values()) revoke(entry.url)
  entries.clear()
  totalBytes = 0
  pending.clear()
}

/** Test-only view of the cache's contents. */
export const blobCacheSize = (): number => entries.size
export const blobCacheBytes = (): number => totalBytes
