import { normalizeMessageId } from './address.js'
import type { ImapSession } from './imap.js'
import type { ImapBodyPart } from './imap-bodystructure.js'
import { decodeImapTransferEncoding } from './imap-transfer-encoding.js'

/**
 * What a delivery-status notification (RFC 3464) states in its own fields:
 * what the reporting server did with the message, the status it gives, and
 * which message it is about. The paragraph written for a person beside them is
 * never consulted: it is any server's wording, in any language.
 */
export type DeliveryReport = {
  /** `failed`, `delayed`, `delivered`, `relayed` or `expanded`. */
  action: string | null
  /** RFC 3463, such as `5.1.1`. */
  status: string | null
  /** What the refusing server answered (`Diagnostic-Code`), in its own words. */
  diagnostic: string | null
  /** The Message-ID of the message that came back, from the headers the report returns. */
  originalMessageId: string | null
}

/** The two parts are fields, not bodies; a report that needs more than this is not one. */
const MAX_REPORT_PART_BYTES = 16 * 1024

const MAX_DIAGNOSTIC_CHARS = 500

/** The first `Name: value` among header-style lines, with folded lines joined. */
const field = (text: string, name: string): string | null => {
  for (const line of text.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const colon = line.indexOf(':')
    if (colon > 0 && line.slice(0, colon).trim().toLowerCase() === name) return line.slice(colon + 1).trim()
  }
  return null
}

export const parseDeliveryReport = (parts: {
  /** The `message/delivery-status` part. */
  status: string
  /** The returned message or its headers (`message/rfc822`, `text/rfc822-headers`), when the report carries one. */
  returned: string | null
}): DeliveryReport => {
  // A returned message is headers, a blank line, then a body that may quote anything.
  const returnedHeaders = parts.returned?.split(/\r?\n\r?\n/)[0] ?? ''
  return {
    action: /^[a-z]+/i.exec(field(parts.status, 'action') ?? '')?.[0].toLowerCase() ?? null,
    diagnostic: field(parts.status, 'diagnostic-code')?.slice(0, MAX_DIAGNOSTIC_CHARS) ?? null,
    originalMessageId: normalizeMessageId(field(returnedHeaders, 'message-id')),
    status: /^[245]\.\d{1,3}\.\d{1,3}/.exec(field(parts.status, 'status') ?? '')?.[0] ?? null,
  }
}

/** Reads a notification's report from its two structured parts; null for a message that carries none. */
export const readDeliveryReport = async (
  session: Pick<ImapSession, 'fetchBodySection'>,
  uid: number,
  parts: readonly ImapBodyPart[],
): Promise<DeliveryReport | null> => {
  const statusPart = parts.find((part) => part.contentType === 'message/delivery-status')
  if (!statusPart) return null
  const returnedPart = parts.find((part) =>
    part.contentType === 'text/rfc822-headers' || part.contentType === 'message/rfc822')
  const read = async (part: ImapBodyPart): Promise<string> => {
    const payload = await session.fetchBodySection(uid, part.section, MAX_REPORT_PART_BYTES)
    return payload ? decodeImapTransferEncoding(payload, part.encoding).toString('latin1') : ''
  }
  return parseDeliveryReport({
    returned: returnedPart ? await read(returnedPart) : null,
    status: await read(statusPart),
  })
}
