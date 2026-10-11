import { safeFetch } from '@nessie/runtime'

/*
 * One customer file downloaded from a provider's media host for Clients
 * (docs/standards/clients-meta-channels.md → "Receiving"). Every download
 * goes through `safeFetch`, so each hop is resolved, pinned and re-checked
 * (docs/standards/egress.md), and is read under a byte bound so a hostile or
 * broken answer cannot exhaust memory.
 */

export type CommsMediaFailure = 'too_large' | 'gone' | 'unavailable'

/**
 * Why a file could not be read: `too_large` and `gone` (the host answered
 * that it does not have it, or not for us) will not change by asking again;
 * `unavailable` (a timeout, a 5xx, a broken connection) may.
 */
export class CommsMediaError extends Error {
  constructor(readonly reason: CommsMediaFailure) {
    super(`Clients media download failed: ${reason}`)
    this.name = 'CommsMediaError'
  }
}

export type CommsMediaFetch = typeof safeFetch

export type CommsMediaFile = { bytes: Buffer; contentType: string | null }

const TIMEOUT_MS = 60_000

/** The whole body, refused past `maxBytes` before it is all in memory. */
export const readCommsMediaBody = async (response: Response, maxBytes: number): Promise<Buffer> => {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined)
    throw new CommsMediaError('too_large')
  }
  if (!response.body) return Buffer.alloc(0)
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      size += next.value.byteLength
      if (size > maxBytes) {
        await reader.cancel().catch(() => undefined)
        throw new CommsMediaError('too_large')
      }
      chunks.push(next.value)
    }
  } catch (error) {
    if (error instanceof CommsMediaError) throw error
    throw new CommsMediaError('unavailable')
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks)
}

/** The failure an HTTP status is: a 4xx will answer the same again, anything else may not. */
export const commsMediaStatusFailure = (status: number): CommsMediaError =>
  new CommsMediaError(status >= 400 && status < 500 && status !== 408 && status !== 429 ? 'gone' : 'unavailable')

/**
 * Download a file from a capability URL — one that grants access by itself,
 * like Meta's CDN links or a signed media redirect — with no credential sent.
 */
export const downloadCommsMedia = async (
  url: string,
  input: { maxBytes: number; fetchImpl?: CommsMediaFetch },
): Promise<CommsMediaFile> => {
  if (!url.startsWith('https://')) throw new CommsMediaError('gone')
  let response: Response
  try {
    response = await (input.fetchImpl ?? safeFetch)(url, {
      headers: { 'accept-encoding': 'identity' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }, { maxRedirects: 3 })
  } catch {
    throw new CommsMediaError('unavailable')
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw commsMediaStatusFailure(response.status)
  }
  const bytes = await readCommsMediaBody(response, input.maxBytes)
  if (bytes.byteLength === 0) throw new CommsMediaError('gone')
  return { bytes, contentType: response.headers.get('content-type') }
}
