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

type BlobCacheEntry = {
  refs: number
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
const pendingReads = new Map<string, {
  generation: string
  token: string | null
  promise: Promise<Blob>
}>()

/** Share only a currently pending read; failures and bytes are never cached here. */
export const shareBlobRead = (
  key: string,
  generation: string,
  token: string | null,
  read: () => Promise<Blob>,
): Promise<Blob> => {
  const pending = pendingReads.get(key)
  if (pending?.generation === generation && pending.token === token) return pending.promise
  const promise = Promise.resolve().then(read).finally(() => {
    // A token rotation or clear can replace this request before it settles.
    if (pendingReads.get(key)?.promise === promise) pendingReads.delete(key)
  })
  pendingReads.set(key, { generation, token, promise })
  return promise
}

export const blobCacheKey = (path: string, mime?: string): string =>
  JSON.stringify([readTeamContentContext().key, path, mime ?? null])

const evictIfOverCapacity = () => {
  if (entries.size <= BLOB_CACHE_CAPACITY) return
  for (const [key, entry] of entries) {
    if (entries.size <= BLOB_CACHE_CAPACITY) return
    // An entry a mounted component still points at is skipped rather than
    // revoked; it becomes evictable as soon as that component unmounts.
    if (entry.refs > 0) continue
    entries.delete(key)
    revoke(entry.url)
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
export const storeBlobUrl = (key: string, url: string): string => {
  const existing = entries.get(key)
  if (existing) {
    if (existing.url !== url) revoke(url)
    existing.refs += 1
    entries.delete(key)
    entries.set(key, existing)
    return existing.url
  }
  entries.set(key, { refs: 1, url })
  evictIfOverCapacity()
  return url
}

/** Drop one reference. The entry stays cached until it is evicted. */
export const releaseBlobUrl = (key: string): void => {
  const entry = entries.get(key)
  if (!entry) return
  entry.refs = Math.max(0, entry.refs - 1)
  evictIfOverCapacity()
}

/**
 * Revoke and forget everything. Called when the signed-in session ends: the
 * cached bytes were fetched with that session's token and must not outlive it.
 */
export const clearBlobCache = (): void => {
  pendingReads.clear()
  for (const entry of entries.values()) revoke(entry.url)
  entries.clear()
}

/** Test-only view of the cache's contents. */
export const blobCacheSize = (): number => entries.size
