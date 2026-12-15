import { safeFetch, type SafeFetchOptions } from '@nessie/runtime'
import { EXECUTOR_RESULT_IMAGE_MAX_BYTES, sniffExecutorImageMimeType } from '@nessie/schemas'

import type { UploadAssetInput } from './adapter.js'
import { SourceRejectedError } from './errors.js'
import { SOURCE_FETCH_TIMEOUT_MS, SOURCE_RESPONSE_LIMIT_BYTES } from './http.js'

const refused = () => new SourceRejectedError('ASSET_UPLOAD_REFUSED', 'The screenshot could not be uploaded.')

// Linear's documented upload metadata/content fields and the observed Google
// range field. New provider fields need a reviewed contract, not a namespace.
const UPLOAD_HEADERS = new Set([
  'content-type', 'cache-control', 'content-disposition', 'x-amz-meta-original-filename',
  'x-goog-content-length-range', 'x-amz-acl', 'x-goog-acl',
])
const SIGNED_QUERY_FIELDS = new Set([
  'googleaccessid', 'expires', 'signature',
  'x-goog-algorithm', 'x-goog-credential', 'x-goog-date', 'x-goog-expires', 'x-goog-signedheaders', 'x-goog-signature',
  'x-amz-algorithm', 'x-amz-credential', 'x-amz-date', 'x-amz-expires', 'x-amz-signedheaders', 'x-amz-signature',
  'x-amz-security-token',
])

const assertPrivateAcl = (key: string, value: string): void => {
  if (key === 'x-goog-acl' && value !== 'private') throw refused()
  if (key === 'x-amz-acl' && !['private', 'bucket-owner-full-control'].includes(value)) throw refused()
}

const assertSignedQueryField = (name: string, value: string): void => {
  if (!SIGNED_QUERY_FIELDS.has(name) || !value || value.length > 4096 || /[\x00-\x1f\x7f]/.test(value)) throw refused()
  if (name.endsWith('-algorithm') && value !== (name.startsWith('x-amz-') ? 'AWS4-HMAC-SHA256' : 'GOOG4-RSA-SHA256')
    && !(name.startsWith('x-goog-') && value === 'GOOG4-HMAC-SHA256')) throw refused()
  if (name.endsWith('-date') && !/^\d{8}T\d{6}Z$/.test(value)) throw refused()
  if (name.endsWith('-expires') && (!/^\d{1,6}$/.test(value) || Number(value) < 1 || Number(value) > 604800)) throw refused()
  if (name === 'expires' && (!/^\d{1,16}$/.test(value) || !Number.isSafeInteger(Number(value)))) throw refused()
  if (name.endsWith('-signedheaders')) {
    const names = value.split(';')
    if (!names.includes('host') || names.some((key) => key !== 'host' && !UPLOAD_HEADERS.has(key))
      || new Set(names).size !== names.length) throw refused()
  }
  if (name.endsWith('-signature') && !/^[a-f0-9]{64,1024}$/i.test(value)) throw refused()
}

/** Query admission includes signing fields only, never storage operations. */
export const privateAssetUploadUrl = (rawUrl: string, allowedHosts: readonly string[]): URL => {
  if (typeof rawUrl !== 'string' || rawUrl.length > 16_384) throw refused()
  let url: URL
  try { url = new URL(rawUrl) } catch { throw refused() }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash
    || (url.port && url.port !== '443') || url.hostname.length > 253) throw refused()
  if (!allowedHosts.includes(url.hostname)) {
    throw new SourceRejectedError('ASSET_UPLOAD_HOST_UNSUPPORTED',
      `The provider returned an unsupported upload host: ${url.hostname}.`)
  }
  const seen = new Set<string>()
  for (const [key, value] of url.searchParams) {
    const name = key.toLowerCase()
    if (seen.has(name) || seen.size >= 16) throw refused()
    seen.add(name)
    assertSignedQueryField(name, value)
  }
  return url
}

/** A declaration alone never makes arbitrary bytes an uploadable screenshot. */
export const assertUploadScreenshot = (asset: UploadAssetInput): void => {
  if (asset.bytes.byteLength === 0 || asset.bytes.byteLength > EXECUTOR_RESULT_IMAGE_MAX_BYTES
    || sniffExecutorImageMimeType(asset.bytes) !== asset.mime
    || !asset.filename.trim() || asset.filename.length > 255
    || /[/\\]/.test(asset.filename)
    || Array.from(asset.filename).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) throw refused()
}

/** Preserve signed fields verbatim; refuse plans that widen storage ACLs. */
export const privateAssetUploadHeaders = (
  entries: readonly { key: string; value: string }[],
  mime: string,
  size: number,
): Record<string, string> => {
  if (!Array.isArray(entries) || entries.length > 32) throw refused()
  const headers: Record<string, string> = {}
  const seen = new Set<string>()
  for (const header of entries) {
    if (typeof header.key !== 'string' || typeof header.value !== 'string'
      || !/^[a-z0-9-]+$/i.test(header.key) || /[\r\n]/.test(header.value)
      || header.value.length > 4096) throw refused()
    const key = header.key.toLowerCase()
    if (seen.has(key) || !UPLOAD_HEADERS.has(key)) throw refused()
    assertPrivateAcl(key, header.value)
    if (key === 'x-goog-content-length-range') {
      if (!/^\d{1,16},\d{1,16}$/.test(header.value)) throw refused()
      const [min, max] = header.value.split(',').map(Number)
      if (min === undefined || max === undefined || !Number.isSafeInteger(min) || !Number.isSafeInteger(max)
        || size < min || size > max) throw refused()
    }
    seen.add(key)
    headers[header.key] = header.value
  }
  if (!seen.has('content-type')) headers['Content-Type'] = mime
  if (!seen.has('cache-control')) headers['Cache-Control'] = 'private, max-age=31536000'
  try {
    if (new Headers(headers).get('content-type') !== mime) throw refused()
  } catch { throw refused() }
  return headers
}

export type SourceAssetUploadInput = {
  signal?: AbortSignal
  url: string
  allowedHosts: readonly string[]
  headers: Record<string, string>
  asset: UploadAssetInput
}

/**
 * The signed PUT's one network envelope. The signature stays in the URL;
 * account credentials never travel with it, and errors never echo that URL.
 * The optional transport seams exercise DNS pinning without a public server.
 */
export const sourceUploadAsset = async (
  input: SourceAssetUploadInput,
  transport?: Pick<SafeFetchOptions, 'resolveHost' | 'fetchImpl'>,
): Promise<void> => {
  assertUploadScreenshot(input.asset)
  try {
    const url = privateAssetUploadUrl(input.url, input.allowedHosts)
    const headers = new Headers(privateAssetUploadHeaders(
      Object.entries(input.headers).map(([key, value]) => ({ key, value })),
      input.asset.mime, input.asset.bytes.byteLength,
    ))
    headers.set('accept-encoding', 'identity')

    const controller = new AbortController()
    let cancelResponse: (() => Promise<void>) | undefined
    let timeout: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => {
        controller.abort()
        void cancelResponse?.().catch(() => undefined)
        reject(refused())
      }, SOURCE_FETCH_TIMEOUT_MS)
    })
    try {
      // Copy the exact bounded bytes before the first await. Mutating the caller's
      // buffer while DNS is resolving must not alter what the approved PUT sends.
      const body = Uint8Array.from(input.asset.bytes).buffer
      const upload = async () => {
        const response = await safeFetch(url, {
          method: 'PUT', headers, body,
          signal: input.signal ? AbortSignal.any([controller.signal, input.signal]) : controller.signal,
        }, { ...transport, credentialsPresent: true, maxRedirects: 0 })
        if (response.status < 200 || response.status >= 300) {
          await response.body?.cancel()
          throw refused()
        }
        const reader = response.body?.getReader()
        if (reader) cancelResponse = () => reader.cancel()
        let size = 0
        if (reader) {
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            size += value.byteLength
            if (size > SOURCE_RESPONSE_LIMIT_BYTES) { await reader.cancel(); throw refused() }
          }
        }
      }
      await Promise.race([upload(), deadline])
    } finally {
      if (timeout) clearTimeout(timeout)
    }
  } catch {
    throw refused()
  }
}
