import { normalizeAddress, normalizeMessageId } from './address.js'
import type { ImapSession } from './imap.js'
import type { ImapBodyPart } from './imap-bodystructure.js'
import { decodeImapTransferEncoding } from './imap-transfer-encoding.js'
import { serverWords } from './server-words.js'

/**
 * What a delivery-status notification (RFC 3464) states in its own fields:
 * what the reporting server did with the message, the status it gives, the
 * address it was trying, and which message it is about. The paragraph written
 * for a person beside them is never consulted: it is any server's wording, in
 * any language.
 */
export type DeliveryReport = {
  /** `failed`, `delayed`, `delivered`, `relayed` or `expanded`. */
  action: string | null
  /** RFC 3463, such as `5.1.1`. */
  status: string | null
  /** What the refusing server answered (`Diagnostic-Code`), in its own words. */
  diagnostic: string | null
  /**
   * The address the report is about (`Final-Recipient`). It is not always the
   * one the message was sent to: mail forwarded on reports on where it went.
   */
  finalRecipient: string | null
  /** The Message-ID of the message that came back, from the headers the report returns. */
  originalMessageId: string | null
}

/** The two parts are fields, not bodies; a report that needs more than this is not one. */
const MAX_REPORT_PART_BYTES = 16 * 1024

/** The longest address a record holds. A longer one is no address anybody was written to. */
const MAX_ADDRESS_CHARS = 320

/** The first `Name: value` among header-style lines, with folded lines joined. */
const field = (text: string, name: string): string | null => {
  for (const line of text.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const colon = line.indexOf(':')
    if (colon > 0 && line.slice(0, colon).trim().toLowerCase() === name) return line.slice(colon + 1).trim()
  }
  return null
}

const actionOf = (group: string): string | null =>
  /^[a-z]+/i.exec(field(group, 'action') ?? '')?.[0].toLowerCase() ?? null

/** `rfc822; someone@example.com` — an address of any other type is not one this side can compare. */
const rfc822Address = (value: string | null): string | null => {
  const [type, address] = value?.split(';') ?? []
  const normalized = type?.trim().toLowerCase() === 'rfc822' ? serverWords(normalizeAddress(address)) : null
  return normalized && normalized.length <= MAX_ADDRESS_CHARS ? normalized : null
}

type DeliveryReportParts = {
  /** The `message/delivery-status` part. */
  status: string
  /** The returned message or its headers (`message/rfc822`, `text/rfc822-headers`), when the report carries one. */
  returned: string | null
}

/**
 * RFC 3464 section 2.1: one group of fields about the message, then one per
 * recipient, each set apart by a blank line. A recipient's fields are read
 * from its own group.
 */
const recipientGroups = (status: string): string[] => status.split(/\r?\n[ \t]*\r?\n/)
  .filter((group) => field(group, 'action') !== null || field(group, 'final-recipient') !== null)

const statusOf = (group: string): string | null =>
  /^[245]\.\d{1,3}\.\d{1,3}/.exec(field(group, 'status') ?? '')?.[0] ?? null

const diagnosticOf = (group: string): string | null => serverWords(field(group, 'diagnostic-code'))

export type FailedRecipient = {
  /**
   * The address the message was sent to (`Original-Recipient`), or the one it
   * ended at when the server names only that.
   */
  address: string | null
  status: string | null
  diagnostic: string | null
}

/** Every recipient a report gave up on. One notification may carry several. */
export const failedRecipients = (status: string): FailedRecipient[] => recipientGroups(status)
  .filter((group) => actionOf(group) === 'failed')
  .map((group) => ({
    address: rfc822Address(field(group, 'original-recipient')) ?? rfc822Address(field(group, 'final-recipient')),
    diagnostic: diagnosticOf(group),
    status: statusOf(group),
  }))

export const parseDeliveryReport = (parts: DeliveryReportParts): DeliveryReport => {
  // The group that gave up is the one a bounce is about.
  const recipients = recipientGroups(parts.status)
  const group = recipients.find((candidate) => actionOf(candidate) === 'failed') ?? recipients[0] ?? ''
  // A returned message is headers, a blank line, then a body that may quote anything.
  const returnedHeaders = parts.returned?.split(/\r?\n\r?\n/)[0] ?? ''
  return {
    action: actionOf(group),
    diagnostic: diagnosticOf(group),
    finalRecipient: rfc822Address(field(group, 'final-recipient')),
    originalMessageId: normalizeMessageId(field(returnedHeaders, 'message-id')),
    status: statusOf(group),
  }
}

/** A notification's two structured parts, as text; null for a message that carries no report. */
export const readDeliveryReportParts = async (
  session: Pick<ImapSession, 'fetchBodySection'>,
  uid: number,
  parts: readonly ImapBodyPart[],
): Promise<DeliveryReportParts | null> => {
  const statusPart = parts.find((part) => part.contentType === 'message/delivery-status')
  if (!statusPart) return null
  const returnedPart = parts.find((part) =>
    part.contentType === 'text/rfc822-headers' || part.contentType === 'message/rfc822')
  const read = async (part: ImapBodyPart): Promise<string> => {
    const payload = await session.fetchBodySection(uid, part.section, MAX_REPORT_PART_BYTES)
    return payload ? decodeImapTransferEncoding(payload, part.encoding).toString('latin1') : ''
  }
  return {
    returned: returnedPart ? await read(returnedPart) : null,
    status: await read(statusPart),
  }
}

/** Reads a notification's report from its two structured parts; null for a message that carries none. */
export const readDeliveryReport = async (
  session: Pick<ImapSession, 'fetchBodySection'>,
  uid: number,
  bodyStructure: readonly ImapBodyPart[],
): Promise<DeliveryReport | null> => {
  const parts = await readDeliveryReportParts(session, uid, bodyStructure)
  return parts ? parseDeliveryReport(parts) : null
}
