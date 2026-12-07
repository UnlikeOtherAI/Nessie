import { isUtf8 } from 'node:buffer'
import { MIMEType } from 'node:util'
import type { McpToolContext } from '../tool-context.js'
import { MCP_ATTACHMENT_MAX_BYTES } from './task-activity.js'

export async function locateHtmlLiteral(service: NonNullable<McpToolContext['fileService']>,
  attachmentId: string, organizationId: string, find: string) {
  const source = await service.openStream(attachmentId, organizationId)
  if (!source) return { error: 'The original document is unavailable.' } as const
  try {
    const size = Number(source.attachment.sizeBytes)
    if (!Number.isSafeInteger(size) || size < 0 || size > MCP_ATTACHMENT_MAX_BYTES) {
      return { error: 'Original document exceeds the 10 MiB MCP source limit.' } as const
    }
    let type: MIMEType
    try { type = new MIMEType(source.attachment.mime) }
    catch { return { error: 'Literal edits require a UTF-8 HTML file.' } as const }
    const extractedHtml = type.essence === 'application/octet-stream' && /\.html?$/i.test(source.attachment.filename)
    const charset = type.params.get('charset')?.toLowerCase()
    if ((!extractedHtml && type.essence !== 'text/html') || (charset && charset !== 'utf-8')) {
      return { error: 'Literal edits require a UTF-8 HTML file.' } as const
    }
    const bytes = Buffer.alloc(size)
    let written = 0
    for await (const chunk of source.stream) {
      const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      if (part.length > size - written) return { error: 'Original file length differs from storage metadata.' } as const
      part.copy(bytes, written)
      written += part.length
    }
    if (written !== size) return { error: 'Original file length differs from storage metadata.' } as const
    if (!isUtf8(bytes) || bytes.includes(0)) return { error: 'Literal edits require a UTF-8 HTML file.' } as const
    const header = bytes.subarray(0, 1024).toString('latin1')
    for (const declaration of header.matchAll(/<meta\s[^>]*?\bcharset\s*=\s*["']?([^\s"'/>;]+)/gi)) {
      if (declaration[1]!.toLowerCase() !== 'utf-8') return { error: 'Literal edits require a UTF-8 HTML file.' } as const
    }
    const literal = Buffer.from(find)
    const start = bytes.indexOf(literal, bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])) ? 3 : 0)
    if (start < 0) return { error: 'Literal text was not found.' } as const
    const end = start + literal.length
    return { bytes, start, end, ambiguous: bytes.indexOf(literal, start + 1) >= 0 } as const
  } finally { source.stream.destroy() }
}
