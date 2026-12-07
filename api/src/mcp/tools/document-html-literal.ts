import { readHtmlSource, type HtmlSourceRefusal } from '@nessie/knowledge'
import type { McpToolContext } from '../tool-context.js'
import { MCP_ATTACHMENT_MAX_BYTES } from './task-activity.js'

const REFUSALS: Record<HtmlSourceRefusal, string> = {
  unavailable: 'The original document is unavailable.',
  too_large: 'Original document exceeds the 10 MiB MCP source limit.',
  not_utf8_html: 'Literal edits require a UTF-8 HTML file.',
  length_mismatch: 'Original file length differs from storage metadata.',
}

export async function locateHtmlLiteral(service: NonNullable<McpToolContext['fileService']>,
  attachmentId: string, organizationId: string, find: string) {
  const source = await readHtmlSource(service, attachmentId, organizationId, MCP_ATTACHMENT_MAX_BYTES)
  if ('refused' in source) return { error: REFUSALS[source.refused] } as const
  const { bytes } = source
  const literal = Buffer.from(find)
  const start = bytes.indexOf(literal, source.textStart)
  if (start < 0) return { error: 'Literal text was not found.' } as const
  const end = start + literal.length
  return { bytes, start, end, ambiguous: bytes.indexOf(literal, start + 1) >= 0 } as const
}
