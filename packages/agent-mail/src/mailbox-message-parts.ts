import type { ImapSession } from './imap.js'
import { imapAttachmentParts, type ImapBodyPart } from './imap-bodystructure.js'
import { decodeImapTransferEncoding } from './imap-transfer-encoding.js'
import {
  DEFAULT_FOLDER,
  MAX_ATTACHMENTS,
  withImap,
  type MailboxClientOptions,
  type MailboxEndpoints,
} from './mailbox-client.js'

/**
 * One file part of a message: its bytes, or why there are none. `missing`:
 * the message has no part at that position any more; `too_large`: the part
 * is over the caller's bound and was not read.
 */
export type MailboxMessagePart =
  | { index: number; status: 'read'; filename: string | null; contentType: string; content: Buffer }
  | { index: number; status: 'missing' | 'too_large' }

/**
 * A connected mailbox answers in literals of at most 1,000,000 bytes, so a
 * part is read in ranges below that and joined before it is decoded.
 */
const RANGE_BYTES = 900_000

/** A base64 part's encoded size can exceed its decoded size by a third, plus line breaks. */
const encodedBound = (maxBytes: number): number => Math.ceil((maxBytes * 4) / 3) + Math.ceil(maxBytes / 38) + 1024

const readWholeSection = async (
  session: ImapSession,
  uid: number,
  part: ImapBodyPart,
  limit: number,
): Promise<Buffer | null> => {
  const chunks: Buffer[] = []
  let read = 0
  for (;;) {
    const chunk = await session.fetchBodySection(uid, part.section, RANGE_BYTES, read)
    if (!chunk || chunk.byteLength === 0) break
    chunks.push(chunk)
    read += chunk.byteLength
    if (read > limit) return null
    if (chunk.byteLength < RANGE_BYTES) break
  }
  return Buffer.concat(chunks)
}

/**
 * The file parts at `indexes` of one message, by its UID, in the order the
 * mailbox reader lists a message's attachments (inline images included).
 * `null` when the folder's UIDVALIDITY changed since the UID was read, or the
 * message is gone: its UIDs no longer name it. Nothing is marked read.
 */
export const readMailboxMessageParts = async (
  endpoints: MailboxEndpoints,
  input: {
    folder?: string; uid: number; uidValidity: number | null; indexes: readonly number[]; maxBytes: number
    /**
     * The MIME section of the one requested file, when the caller already has it.
     * It wins over the position; an unknown section falls back to `indexes`.
     */
    partId?: string
  },
  options: MailboxClientOptions,
): Promise<MailboxMessagePart[] | null> => withImap(endpoints, options, async (session) => {
  const selected = await session.selectFolder(input.folder?.trim() || DEFAULT_FOLDER)
  if (input.uidValidity !== null && selected.uidValidity !== input.uidValidity) return null
  const [structure] = await session.fetchBodyStructures([input.uid])
  if (!structure) return null
  const parts = imapAttachmentParts(structure.bodyStructure).slice(0, MAX_ATTACHMENTS)
  const limit = encodedBound(input.maxBytes)
  const result: MailboxMessagePart[] = []
  const named = input.indexes.length === 1 && input.partId
    ? parts.find((candidate) => candidate.section === input.partId) : undefined
  for (const index of input.indexes) {
    const part = named ?? parts[index]
    if (!part) {
      result.push({ index, status: 'missing' })
      continue
    }
    const raw = part.bytes > limit ? null : await readWholeSection(session, input.uid, part, limit)
    if (raw?.byteLength === 0) {
      result.push({ index, status: 'missing' })
      continue
    }
    const content = raw ? decodeImapTransferEncoding(raw, part.encoding) : null
    if (!content || content.byteLength > input.maxBytes) {
      result.push({ index, status: 'too_large' })
      continue
    }
    result.push({ index, status: 'read', filename: part.filename, contentType: part.contentType, content })
  }
  return result
})
