import { XERO_ATTACHMENT_MAX_BYTES } from './xero-request-policy.js'

/** Bound both buffered and chunked responses before comparing an attachment. */
export const readXeroAttachment = async (response: Response): Promise<Uint8Array | null> => {
  const length = response.headers.get('content-length')
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > XERO_ATTACHMENT_MAX_BYTES)) {
    await response.body?.cancel()
    return null
  }
  if (!response.body) return null
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > XERO_ATTACHMENT_MAX_BYTES) { await reader.cancel(); return null }
      chunks.push(value)
    }
  } catch {
    return null
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, size)
}
