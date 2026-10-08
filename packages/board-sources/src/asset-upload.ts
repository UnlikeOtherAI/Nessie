import { safeFetch, type SafeFetchOptions } from '@nessie/runtime'
import { EXECUTOR_RESULT_IMAGE_MAX_BYTES, sniffExecutorImageMimeType } from '@nessie/schemas'

import type { UploadAssetInput } from './adapter.js'
import { SourceRejectedError } from './errors.js'
import { SOURCE_FETCH_TIMEOUT_MS, SOURCE_RESPONSE_LIMIT_BYTES } from './http.js'

const refused = () => new SourceRejectedError('ASSET_UPLOAD_REFUSED', 'The screenshot could not be uploaded.')

/** A declaration alone never makes arbitrary bytes an uploadable screenshot. */
export const assertUploadScreenshot = (asset: UploadAssetInput): void => {
  if (asset.bytes.byteLength === 0 || asset.bytes.byteLength > EXECUTOR_RESULT_IMAGE_MAX_BYTES
    || sniffExecutorImageMimeType(asset.bytes) !== asset.mime
    || !asset.filename.trim() || asset.filename.length > 255
    || /[/\\]/.test(asset.filename)
    || Array.from(asset.filename).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) throw refused()
}

export type SourceAssetUploadInput = {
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
    const url = new URL(input.url)
    if (url.protocol !== 'https:' || url.username || url.password || url.hash
      || (url.port && url.port !== '443') || !input.allowedHosts.includes(url.hostname)) throw refused()
    const headers = new Headers(input.headers)
    for (const key of headers.keys()) {
      if (['authorization', 'proxy-authorization', 'cookie', 'host', 'content-length', 'transfer-encoding']
        .includes(key)) {
        throw refused()
      }
    }
    if (headers.get('content-type') !== input.asset.mime) throw refused()
    const acl = headers.get('x-amz-acl')
    if (acl && !['private', 'bucket-owner-full-control'].includes(acl)) throw refused()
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
          method: 'PUT', headers, body, signal: controller.signal,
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
