import { useEffect, useState } from 'react'
import { isCurrentTeamContent, readTeamContentContext } from '../lib/team-content-context'
import { getBaseUrl } from '../lib/api-client'
import { useAuthedBlobFromPath } from './useAuthedBlob'
import { readTextPreview } from '../lib/bounded-text-preview'

// Fetch a download path with the bearer token and expose it as an object URL so
// authenticated previews work (a bare <img>/<iframe> src cannot send an auth
// header). Returns null while loading, on error, or when `path` is null.
//
// Bytes come from the shared blob cache (`lib/blob-cache.ts`), so a face that
// was on screen a second ago — a retained layer coming back, the same avatar in
// a second place — paints on the first frame instead of re-fetching. A cache
// hit is read synchronously during the initial render, never in an effect,
// which is what makes it show immediately rather than one paint late.
export const useAuthedObjectUrlFromPath = (
  path: string | null,
  token: string | null,
  mimeOverride?: string,
  avatarOverrideOnly = false,
): string | null => useAuthedObjectUrlStateFromPath(path, token, mimeOverride, avatarOverrideOnly).url

/** The same cached fetch, with failure distinguished from an in-flight read. */
export const useAuthedObjectUrlStateFromPath = (
  path: string | null,
  token: string | null,
  mimeOverride?: string,
  avatarOverrideOnly = false,
): { url: string | null; loading: boolean; error: boolean } => {
  const { status, url } = useAuthedBlobFromPath(path, token, mimeOverride, avatarOverrideOnly)
  return { url, loading: status === 'loading', error: status === 'error' || status === 'missing' }
}
export type AuthedTextState = {
  text: string | null
  truncated: boolean
  loading: boolean
  error: boolean
}

// Fetch a text file's content with the bearer token for an inline plain-text
// preview, capped so a huge "text" file can't lock the tab.
export const useAuthedTextFromPath = (
  path: string | null,
  token: string | null,
  maxBytes = 512 * 1024,
): AuthedTextState => {
  const [state, setState] = useState<AuthedTextState>({
    text: null,
    truncated: false,
    loading: Boolean(path),
    error: false,
  })
  useEffect(() => {
    if (!path) {
      setState({ text: null, truncated: false, loading: false, error: false })
      return
    }
    const context = readTeamContentContext()
    let cancelled = false
    setState({ text: null, truncated: false, loading: true, error: false })
    const request = new AbortController()
    const abort = () => request.abort()
    context.signal.addEventListener('abort', abort, { once: true })
    if (context.signal.aborted) request.abort()
    const headers = new Headers()
    if (token) headers.set('authorization', `Bearer ${token}`)
    fetch(`${getBaseUrl()}${path}`, { headers, signal: request.signal })
      .then((res) => readTextPreview(res, maxBytes))
      .then(({ text, truncated }) => {
        if (!cancelled && isCurrentTeamContent(context)) setState({ text, truncated, loading: false, error: false })
      })
      .catch(() => {
        if (!cancelled && isCurrentTeamContent(context)) {
          setState({ text: null, truncated: false, loading: false, error: true })
        }
      })
    return () => {
      cancelled = true
      context.signal.removeEventListener('abort', abort)
      request.abort()
    }
  }, [path, token, maxBytes])
  return state
}

// Authenticated image/preview by attachment id (chat attachments).
export const useAuthedObjectUrl = (id: string | null, token: string | null): string | null =>
  useAuthedObjectUrlFromPath(id ? `/api/attachments/${id}` : null, token)
