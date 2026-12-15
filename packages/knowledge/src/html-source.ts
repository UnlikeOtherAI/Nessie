import { isUtf8 } from 'node:buffer'
import { MIMEType } from 'node:util'

/** What reading an uploaded file's bytes needs from file storage. */
export type HtmlSourceStore = {
  openStream: (attachmentId: string, organizationId: string) => Promise<{
    attachment: { filename: string; mime: string; sizeBytes: unknown }
    stream: AsyncIterable<unknown> & { destroy: () => unknown }
  } | null>
}

export type HtmlSourceRefusal = 'unavailable' | 'too_large' | 'not_utf8_html' | 'length_mismatch'

export type HtmlSource = {
  bytes: Buffer
  filename: string
  mime: string
  /** Where the text starts: after a UTF-8 byte order mark, when the file has one. */
  textStart: number
}

const BYTE_ORDER_MARK = Buffer.from([0xef, 0xbb, 0xbf])

/** A document page that holds an uploaded HTML file. */
export const isHtmlFilePage = (page: { kind: string; title: string }): boolean =>
  page.kind === 'file' && /\.html?$/iu.test(page.title)

/**
 * The original bytes of an uploaded UTF-8 HTML file. An edit to its text saves
 * every byte outside the edit unchanged, so any other encoding is refused
 * rather than converted.
 */
export const readHtmlSource = async (
  store: HtmlSourceStore, attachmentId: string, organizationId: string, maxBytes: number,
): Promise<HtmlSource | { refused: HtmlSourceRefusal }> => {
  const source = await store.openStream(attachmentId, organizationId)
  if (!source) return { refused: 'unavailable' }
  try {
    const size = Number(source.attachment.sizeBytes)
    if (!Number.isSafeInteger(size) || size < 0 || size > maxBytes) return { refused: 'too_large' }
    let type: MIMEType
    try { type = new MIMEType(source.attachment.mime) } catch { return { refused: 'not_utf8_html' } }
    const { filename, mime } = source.attachment
    const extractedHtml = type.essence === 'application/octet-stream' && /\.html?$/i.test(filename)
    const charset = type.params.get('charset')?.toLowerCase()
    if ((!extractedHtml && type.essence !== 'text/html') || (charset && charset !== 'utf-8')) {
      return { refused: 'not_utf8_html' }
    }
    const bytes = Buffer.alloc(size)
    let written = 0
    for await (const chunk of source.stream) {
      const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
      if (part.length > size - written) return { refused: 'length_mismatch' }
      part.copy(bytes, written)
      written += part.length
    }
    if (written !== size) return { refused: 'length_mismatch' }
    if (!isUtf8(bytes) || bytes.includes(0)) return { refused: 'not_utf8_html' }
    const header = bytes.subarray(0, 1024).toString('latin1')
    for (const declaration of header.matchAll(/<meta\s[^>]*?\bcharset\s*=\s*["']?([^\s"'/>;]+)/gi)) {
      if (declaration[1]!.toLowerCase() !== 'utf-8') return { refused: 'not_utf8_html' }
    }
    return { bytes, filename, mime, textStart: bytes.subarray(0, 3).equals(BYTE_ORDER_MARK) ? 3 : 0 }
  } finally { source.stream.destroy() }
}
