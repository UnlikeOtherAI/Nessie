// The barrel also evaluates Kelpie's ESM-only shared package export in mobile's CJS tests.
import { CustomThemeLogoDataUriSchema } from '@nessie/schemas/custom-theme'

/**
 * Loads the pictures the native chrome draws itself (the team mark and the
 * signed-in person) and keeps them current after an upload.
 *
 * Replacing a team avatar keeps its URL: UOA serves every version at
 * `/teams/:teamId/avatar?size=128`, marked `private, max-age=300`. The web app
 * cache-busts its own relay with `?v=<revision>`, but UOA's public route rejects
 * any query field it does not know, so the native chrome cannot do the same.
 * Instead every load revalidates against the server with `If-None-Match`, which
 * is also the one request header that makes React Native's iOS networking skip
 * the local URL cache (`RCTNetworking.mm`); without it the old image was served
 * from that cache indefinitely.
 *
 * The bytes that came back are drawn as a data URI rather than handed to
 * `<Image>` by URL, because the image loader keeps a second cache of its own
 * keyed by the same unchanged URL.
 */

export type AvatarImageSource =
  | { kind: 'fallback' }
  | { kind: 'raster'; uri: string; fit: 'contain' | 'cover' }
  | { kind: 'svg'; xml: string }

type CachedAvatar = { etag: string | null; source: AvatarImageSource }

type AvatarFetch = (
  url: string,
  init: { headers: Record<string, string>; signal?: AbortSignal },
) => Promise<Pick<Response, 'arrayBuffer' | 'headers' | 'ok' | 'status' | 'text'>>

// Sent before an ETag is known. It never matches, so the server always answers
// with the image, but its presence still bypasses the stale local cache.
const UNKNOWN_ETAG = '"nessie-native-avatar-unknown"'
// Match the authenticated avatar relay's 5 MiB response ceiling, including
// base64 expansion. A personal photo is not a small uploaded theme mark.
const MAX_ACCOUNT_PICTURE_BASE64 = 4 * Math.ceil(5 * 1024 * 1024 / 3)
const MAX_CACHED_AVATARS = 16
const MAX_CACHED_CHARACTERS = 4 * 1024 * 1024

const loaded = new Map<string, CachedAvatar>()
const inflight = new Map<string, Promise<AvatarImageSource>>()
const listeners = new Set<() => void>()
let refreshGeneration = 0
let cacheGeneration = 0

const cost = ({ source }: CachedAvatar) =>
  source.kind === 'raster' ? source.uri.length : source.kind === 'svg' ? source.xml.length : 0

const rememberAvatar = (url: string, entry: CachedAvatar): void => {
  if (loaded.has(url)) loaded.delete(url)
  if (cost(entry) > MAX_CACHED_CHARACTERS) return
  loaded.set(url, entry)
  let characters = Array.from(loaded.values()).reduce((total, avatar) => total + cost(avatar), 0)
  while (loaded.size > MAX_CACHED_AVATARS || characters > MAX_CACHED_CHARACTERS) {
    const oldest = loaded.keys().next().value
    if (oldest === undefined) break
    characters -= cost(loaded.get(oldest)!)
    loaded.delete(oldest)
  }
}

/** Ask every mounted native avatar to revalidate its picture. */
export const requestNativeAvatarRefresh = (): void => {
  refreshGeneration += 1
  for (const listener of listeners) listener()
}

export const subscribeNativeAvatarRefresh = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const nativeAvatarRefreshGeneration = (): number => refreshGeneration

/** The last picture loaded for a URL, so a remount paints it immediately. */
export const lastLoadedNativeAvatar = (url: string): AvatarImageSource | null =>
  loaded.get(url)?.source ?? null

const contentType = (headers: Headers): string =>
  headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? ''

const base64FromBytes = (buffer: ArrayBuffer): string => {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return btoa(binary)
}

export const loadNativeAvatar = async (
  url: string,
  options: { fetchImpl?: AvatarFetch; signal?: AbortSignal; purpose?: 'person' | 'team' | 'mark' } = {},
): Promise<AvatarImageSource> => {
  if (url.startsWith('data:')) {
    // Account pictures are authenticated UOA bytes relayed by the WebView.
    // They include JPEG, WebP and generated SVG, unlike uploaded theme marks.
    if (options.purpose === 'person' || options.purpose === 'team') {
      const match = /^data:(image\/(?:png|jpeg|webp|svg\+xml))(?:;charset=utf-8)?;base64,([A-Za-z0-9+/]+={0,2})$/
        .exec(url)
      if (!match || match[2].length > MAX_ACCOUNT_PICTURE_BASE64) throw new Error('Invalid inline account picture')
      if (match[1] === 'image/svg+xml') {
        const bytes = atob(match[2])
        const xml = decodeURIComponent(Array.from(bytes, (byte) =>
          `%${byte.charCodeAt(0).toString(16).padStart(2, '0')}`).join(''))
        if (!xml.trim()) throw new Error('Avatar SVG is empty')
        return { kind: 'svg', xml }
      }
      return { kind: 'raster', uri: url, fit: options.purpose === 'team' ? 'contain' : 'cover' }
    }
    const logo = CustomThemeLogoDataUriSchema.safeParse(url)
    if (!logo.success) throw new Error('Theme avatars require a bounded PNG data URI')
    return { kind: 'raster', uri: logo.data, fit: 'contain' }
  }
  const fetchImpl = options.fetchImpl ?? (fetch as unknown as AvatarFetch)
  const generation = cacheGeneration
  const previous = loaded.get(url)
  // Recency follows the lookup, independent of when revalidation finishes.
  if (previous) {
    loaded.delete(url)
    loaded.set(url, previous)
  }
  const canDeduplicate = !options.fetchImpl && !options.signal
  if (canDeduplicate) {
    const existing = inflight.get(url)
    if (existing) return existing
  }
  const run = async (): Promise<AvatarImageSource> => {
    const response = await fetchImpl(url, {
      headers: { 'If-None-Match': previous?.etag ?? UNKNOWN_ETAG },
      ...(options.signal ? { signal: options.signal } : {}),
    })
    if (response.status === 304 && previous) return previous.source
    if (!response.ok) throw new Error(`Avatar request failed: ${response.status}`)

    const type = contentType(response.headers)
    let source: AvatarImageSource
    if (type === 'image/svg+xml') {
      const xml = await response.text()
      if (!xml.trim()) throw new Error('Avatar SVG is empty')
      source = { kind: 'svg', xml }
    } else {
      const bytes = await response.arrayBuffer()
      if (bytes.byteLength === 0) throw new Error('Avatar image is empty')
      const mime = type.startsWith('image/') ? type : 'image/png'
      source = { kind: 'raster', uri: `data:${mime};base64,${base64FromBytes(bytes)}`, fit: 'cover' }
    }
    if (generation === cacheGeneration) rememberAvatar(url, { etag: response.headers.get('etag'), source })
    return source
  }
  if (!canDeduplicate) return run()
  const promise = run().finally(() => { if (inflight.get(url) === promise) inflight.delete(url) })
  inflight.set(url, promise)
  return promise
}

/** Forget every cached picture and invalidate pending cache writes. */
export const resetNativeAvatarCache = (): void => {
  cacheGeneration++
  loaded.clear()
  inflight.clear()
}
