import { useEffect, useState, useSyncExternalStore } from 'react'
import { getBaseUrl } from '../lib/api-client'
import {
  blobCacheKey, peekBlobUrl, readBlobOnce, releaseBlobUrl, retainBlobUrl, storeBlobUrl,
} from '../lib/blob-cache'
import { isCurrentTeamContent, readTeamContentContext, subscribeTeamContent } from '../lib/team-content-context'

export type AuthedBlobStatus = 'idle' | 'loading' | 'ready' | 'missing' | 'error'
export type AuthedBlobState = { status: AuthedBlobStatus; url: string | null }

class BlobReadFailure extends Error {
  constructor(readonly status: 'missing' | 'error') { super('Authenticated file read failed') }
}

/** One read and reference lifecycle for authenticated previews and inline images. */
export const useAuthedBlobFromPath = (
  path: string | null,
  token: string | null,
  mimeOverride?: string,
  avatarOverrideOnly = false,
): AuthedBlobState => {
  const context = useSyncExternalStore(subscribeTeamContent, readTeamContentContext, readTeamContentContext)
  const cacheKey = path ? blobCacheKey(path, avatarOverrideOnly ? `${mimeOverride ?? ''}:avatar-override` : mimeOverride) : null
  const requestKey = `${context.generation}:${cacheKey}:${token ?? ''}`
  const [resolved, setResolved] = useState<(AuthedBlobState & { requestKey: string }) | null>(null)

  useEffect(() => {
    if (!cacheKey || !path) return
    const publish = (state: AuthedBlobState) => setResolved({ ...state, requestKey })
    const cached = retainBlobUrl(cacheKey)
    if (cached) {
      publish({ status: 'ready', url: cached })
      return () => releaseBlobUrl(cacheKey)
    }
    let cancelled = false
    let held = false
    const headers = new Headers()
    if (token) headers.set('authorization', `Bearer ${token}`)
    // Token rotation may join a live read, but anonymous reads and retired
    // generations may never supply a replacement session's bytes.
    void readBlobOnce(`${context.generation}:${cacheKey}:${token ? 'authed' : 'anonymous'}`, async () => {
      const response = await fetch(`${getBaseUrl()}${path}`, { headers, signal: context.signal })
      if (!response.ok) throw new BlobReadFailure(response.status === 404 || response.status === 410 ? 'missing' : 'error')
      if (avatarOverrideOnly && response.headers.get('x-uoa-avatar-source') === 'generated') {
        throw new BlobReadFailure('error')
      }
      return response.blob()
    }).then(blob => {
      if (!isCurrentTeamContent(context)) return
      // A blob inherits the admin origin. Pin known safe types so an uploaded
      // HTML document cannot execute in a PDF preview's iframe.
      const typed = mimeOverride ? blob.slice(0, blob.size, mimeOverride) : blob
      const url = storeBlobUrl(cacheKey, URL.createObjectURL(typed))
      if (cancelled) { releaseBlobUrl(cacheKey); return }
      held = true
      publish({ status: 'ready', url })
    }).catch((error: unknown) => {
      if (!cancelled && isCurrentTeamContent(context)) {
        publish({ status: error instanceof BlobReadFailure ? error.status : 'error', url: null })
      }
    })
    return () => {
      cancelled = true
      if (held) releaseBlobUrl(cacheKey)
    }
  }, [avatarOverrideOnly, cacheKey, context, mimeOverride, path, requestKey, token])

  if (!cacheKey) return { status: 'idle', url: null }
  // A completed hit paints synchronously; the effect takes its reference.
  const cached = peekBlobUrl(cacheKey)
  if (cached) return { status: 'ready', url: cached }
  if (resolved?.requestKey === requestKey) return { status: resolved.status, url: resolved.url }
  return { status: 'loading', url: null }
}
