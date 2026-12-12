import { readWebPage, type WebPage, type WebTransport } from '@deep/agent'
import { safeFetch } from './builtin-handlers/url-safety.js'
import { retainToolOriginalOutput } from './tool-original-output.js'
import { MAX_PREVIEW_LENGTH, MAX_TOOL_RESULT_CHARS } from './tool-util.js'

/**
 * A page answered with a non-2xx status. The status is a typed fact so a
 * caller can decide on it without reading the message; Deep Agent's
 * `readWebPage` passes a transport error on unchanged.
 */
export class WebPageStatusError extends Error {
  override readonly name = 'WebPageStatusError'

  constructor(readonly status: number) {
    super(`Web page returned HTTP ${status}.`)
  }
}

/** Keep Nessie's pinned, pooled transport; extraction and result semantics live in Deep Agent. */
export const nessieWebTransport: WebTransport = async (url, signal) => {
  const response = await safeFetch(url, { signal, headers: { 'user-agent': 'NessieWorker/0.0.0' } })
  if (!response.ok) {
    await response.body?.cancel()
    throw new WebPageStatusError(response.status)
  }
  const chunks: Uint8Array[] = []
  let bytes = 0
  let responseTruncated = false
  const reader = response.body?.getReader()
  try {
    while (reader) {
      const chunk = await reader.read()
      if (chunk.done) break
      const available = 512_000 - bytes
      chunks.push(chunk.value.subarray(0, available))
      bytes += Math.min(chunk.value.length, available)
      if (chunk.value.length > available) { responseTruncated = true; await reader.cancel(); break }
    }
  } finally { reader?.releaseLock() }
  return { url: response.url || url.href, status: response.status,
    contentType: response.headers.get('content-type') ?? 'text/html',
    body: Buffer.concat(chunks), responseTruncated }
}

export const readPublicWebPage = (url: string, signal?: AbortSignal): Promise<WebPage> =>
  readWebPage(url, { signal, transport: nessieWebTransport })

/** A valid JSON preview; full available evidence uses Nessie's existing context_view store. */
export const previewWebPage = (page: WebPage): string => {
  const source = { requestedUrl: page.requestedUrl, url: page.url, status: page.status,
    contentType: page.contentType, fetchedAt: page.fetchedAt, contentHash: page.contentHash,
    text: page.text, responseTruncated: page.responseTruncated }
  const full = JSON.stringify({ ...source, previewTruncated: false })
  if (full.length <= MAX_PREVIEW_LENGTH) return full
  retainToolOriginalOutput(full)
  let textLength = Math.min(page.text.length, MAX_PREVIEW_LENGTH)
  let preview = JSON.stringify({ ...source, text: page.text.slice(0, textLength), previewTruncated: true })
  while (preview.length > MAX_PREVIEW_LENGTH && textLength > 0) {
    textLength = Math.max(0, textLength - Math.max(1, preview.length - MAX_PREVIEW_LENGTH))
    preview = JSON.stringify({ ...source, text: page.text.slice(0, textLength), previewTruncated: true })
  }
  if (preview.length > MAX_TOOL_RESULT_CHARS) {
    throw new Error('Web source metadata exceeds the tool-result allowance.')
  }
  // Keep long URLs exact when they still fit the final tool-result allowance.
  return preview
}
