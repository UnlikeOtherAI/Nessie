import type { MailDeliveryReason } from '@nessie/schemas'

import { failedRecipients, parseDeliveryReport, readDeliveryReportParts } from './delivery-report.js'
import { mailReasonFromStatus } from './delivery-reason.js'
import { ImapError, type ImapSession } from './imap.js'
import { imapSearchDate } from './mailbox-client.js'
import { normalizedMailboxFoldersFromSession } from './mailbox-folders.js'
import { parseInboundEmail } from './mime.js'

/** Mail that came back: the delivery-status notifications (RFC 3464) in the sender's own mailbox. */

export type ReturnedMail = {
  /** The message that came back, as `normalizeMessageId` spells it. */
  messageId: string
  address: string | null
  reason: MailDeliveryReason
  /** What the refusing server answered, in its own words: untrusted text. */
  detail: string | null
  reportedAt: Date
}

/** Reports arrive between two looks; more than this many leave the oldest to the next one. */
const MAX_NOTIFICATIONS = 200
/** One command's worth of messages. */
const NOTIFICATIONS_PER_READ = 50
/** How far back the newest mail is looked through on a server that cannot search by content type. */
const NEWEST_MESSAGES = 100

/** `smtp; 550 5.1.1 No such user` names the kind of answer first (RFC 3464 2.3.6); a reader wants the answer. */
const answerOf = (diagnostic: string | null): string | null =>
  diagnostic?.replace(/^[\w.+-]+[ \t]*;[ \t]*/, '') || null

type ReturnedMailSession = Pick<ImapSession,
  'capabilities' | 'run' | 'selectFolder' | 'searchUids' | 'fetchMessages' | 'fetchBodySection'>

const notificationUids = async (
  session: ReturnedMailSession, uidNext: number | null, since: Date,
): Promise<number[]> => {
  const found = await session.searchUids([
    `SINCE ${imapSearchDate(since)} HEADER CONTENT-TYPE `, { literal: 'delivery-status' },
  ])
  if (found.length > 0 || uidNext === null) return found.slice(0, MAX_NOTIFICATIONS)
  // Some servers index only a few headers and answer such a search with nothing.
  // The parts of the newest messages say the same thing without it.
  return session.searchUids([
    `UID ${Math.max(1, uidNext - NEWEST_MESSAGES)}:${uidNext} SINCE ${imapSearchDate(since)}`,
  ])
}

/**
 * Whether the message itself is a report (RFC 6522). A person's letter may carry
 * somebody else's report as an attachment, and is no news about what it answers.
 */
const isReport = (raw: Buffer): boolean =>
  /^content-type:[ \t]*multipart\/report\b/im.test(raw.toString('latin1').replace(/\r?\n[ \t]+/g, ' '))

/**
 * The email a report is about: the one it returns, and no other. One that
 * returns no headers names it in its own, where the last reference is the
 * message it answers and those before it are the conversation around it.
 */
const reportedMessage = (parts: Parameters<typeof parseDeliveryReport>[0],
  headers: { inReplyTo: string | null; references: readonly string[] }): string | null =>
  parseDeliveryReport(parts).originalMessageId ?? headers.inReplyTo ?? headers.references.at(-1) ?? null

/**
 * Every recipient the watched messages came back from, read from the inbox and
 * the junk folder: a notification has no sender to trust, and filters say so.
 */
export const readReturnedMail = async (
  session: ReturnedMailSession,
  input: { messageIds: ReadonlySet<string>; since: Date },
): Promise<ReturnedMail[]> => {
  if (input.messageIds.size === 0) return []
  // SINCE compares days in the server's own time zone.
  const since = new Date(input.since.getTime() - 24 * 60 * 60 * 1000)
  const folders = await normalizedMailboxFoldersFromSession(session, { counts: false })
  const junk = folders.find((folder) => folder.role === 'junk' && folder.selectable)?.id
  const returned: ReturnedMail[] = []
  for (const folder of ['INBOX', ...(junk ? [junk] : [])]) {
    let uidNext: number | null
    try {
      uidNext = (await session.selectFolder(folder)).uidNext
    } catch (error) {
      if (error instanceof ImapError && error.kind === 'not_found') continue
      throw error
    }
    const uids = await notificationUids(session, uidNext, since)
    for (let start = 0; start < uids.length; start += NOTIFICATIONS_PER_READ) {
      for (const message of await session.fetchMessages(uids.slice(start, start + NOTIFICATIONS_PER_READ))) {
        const parts = isReport(message.raw)
          ? await readDeliveryReportParts(session, message.uid, message.bodyStructure) : null
        if (!parts) continue
        const headers = await parseInboundEmail(message.raw)
        const about = reportedMessage(parts, headers)
        if (about === null || !input.messageIds.has(about)) continue
        for (const recipient of failedRecipients(parts.status)) {
          returned.push({
            address: recipient.address,
            detail: answerOf(recipient.diagnostic),
            messageId: about,
            reason: mailReasonFromStatus(recipient.status),
            reportedAt: new Date(message.internalDate ?? headers.date ?? Date.now()),
          })
        }
      }
    }
  }
  return returned
}
