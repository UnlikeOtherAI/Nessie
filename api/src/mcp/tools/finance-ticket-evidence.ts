import { createHash } from 'node:crypto'
import { z } from 'zod'
import { draftFailure, FinanceDraftError } from '../../services/finance-drafts/errors.js'
import { financeTool } from './finance-access.js'
import { MCP_ATTACHMENT_MAX_BYTES } from './task-activity.js'

const id = z.string().uuid().transform(value => value.toLowerCase())
const request = z.object({ ticketId: id, attachmentId: id }).strict()

const readSafely = async <T>(read: () => Promise<T>) => {
  try { return await read() }
  catch (error) {
    if (error instanceof FinanceDraftError) throw error
    return draftFailure(503, 'FINANCE_DRAFT_UNAVAILABLE')
  }
}

export const readFinanceTicketEvidenceFile = (session: Parameters<Parameters<typeof financeTool>[0]['run']>[0], raw: Record<string, unknown>) => {
  const { ticketId, attachmentId } = request.parse(raw)
  const source = { kind: 'ticket', id: ticketId } as const
  return readSafely(async () => {
    const { stream, attachment, recheck } = await session.finance.drafts()
      .evidenceFile(session.actor, source, attachmentId)
    session.beforeRelease(() => readSafely(recheck))
    const limit = BigInt(MCP_ATTACHMENT_MAX_BYTES)
    const chunks: Buffer[] = []
    let size = 0
    try {
      if (attachment.sizeBytes > limit)
        return { code: 'FINANCE_FILE_TOO_LARGE', error: 'This original exceeds the 10 MiB program limit.' }
      for await (const chunk of stream) {
        const bytes = Buffer.from(chunk as Buffer)
        size += bytes.length
        if (size > MCP_ATTACHMENT_MAX_BYTES) return draftFailure(503, 'FINANCE_DRAFT_UNAVAILABLE')
        chunks.push(bytes)
      }
    } finally { stream.destroy() }
    if (BigInt(size) !== attachment.sizeBytes) return draftFailure(503, 'FINANCE_DRAFT_UNAVAILABLE')
    const bytes = Buffer.concat(chunks, size)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    if (attachment.storedSha256 && attachment.storedSha256 !== 'sha256:' + sha256)
      return draftFailure(503, 'FINANCE_DRAFT_UNAVAILABLE')
    return { source, attachmentId, filename: attachment.filename, mime: attachment.mime,
      byteLength: size, sha256, base64: bytes.toString('base64') }
  })
}

export const financeTicketEvidenceTool = () => financeTool({
  name: 'nessie_finance_draft_evidence_file_get', title: 'Preview a ticket original for a draft', effect: 'read',
  description: 'Read a ticket file before linking it to a draft, with its bytes and SHA-256. '
    + 'Pass the exact ticket and attachment UUIDs. Requires Read Finance and Read boards, '
    + 'current access to the source, and a stored original up to 10 MiB.',
  inputSchema: request.shape, scopes: ['finance_read', 'boards_read'],
  run: (session, raw) => readFinanceTicketEvidenceFile(session, raw),
})
