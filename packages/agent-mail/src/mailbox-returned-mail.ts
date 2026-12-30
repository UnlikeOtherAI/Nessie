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

const MAX_NOTIFICATIONS = 50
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
    const messages = await session.fetchMessages(await notificationUids(session, uidNext, since))
    for (const message of messages) {
      const parts = await readDeliveryReportParts(session, message.uid, message.bodyStructure)
      if (!parts) continue
      const headers = await parseInboundEmail(message.raw)
      // A report that returns no headers still answers the message it is about.
      const about = [parseDeliveryReport(parts).originalMessageId, headers.inReplyTo, ...headers.references]
        .find((id) => id !== null && input.messageIds.has(id))
      if (!about) continue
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
  return returned
}
