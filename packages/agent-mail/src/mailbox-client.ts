import type { ConnectedMailCalendarInvite } from '@nessie/schemas'

import { ImapError, ImapSession, type ImapPart } from './imap.js'
import { imapAttachmentParts, imapTextParts } from './imap-bodystructure.js'
import { decodeImapTransferEncoding } from './imap-transfer-encoding.js'
import { uidWindowEndingAt, withinUidWindow } from './imap-uid-window.js'
import { buildOutboundMime, parseInboundEmail, type OutboundEmail } from './mime.js'
import { htmlToText } from './sanitize-html.js'
import {
  closeSmtpSession, deliverOverSmtp, failedBeforeDelivery, openSmtpSession, sendOverSmtp,
  type SmtpDelivery, type SmtpDeliveryOptions, type SmtpSession,
} from './smtp.js'
import type { DeliveryReport } from './delivery-report.js'
import type { DialOptions, MailEndpoint } from './dial.js'

export { mailboxThreadToken } from './mailbox-thread-token.js'
export { listMailboxMailThreads, readMailboxMailConversation } from './mailbox-mail-surface.js'

/** Live mailbox primitives. Provider mail stays with the connected provider. */
export type MailboxEndpoints = {
  imap: MailEndpoint
  smtp: MailEndpoint
  username: string
  password: string
  /** The mailbox's own address; also the SMTP envelope sender and EHLO name. */
  address: string
}

export type MailboxSearchQuery = {
  folder?: string
  from?: string
  subject?: string
  text?: string
  since?: Date
  before?: Date
  to?: string
  flaggedOnly?: boolean
  unseenOnly?: boolean
  /**
   * Match only messages an external reader may see: never a draft and never a
   * message already marked for deletion (`UNDRAFT UNDELETED`), so a hit cannot
   * be produced by text that only exists in either.
   */
  admittedOnly?: boolean
  limit: number
}

export type MailboxSummary = {
  uid: number
  from: string | null
  fromName: string | null
  to: string[]
  subject: string
  date: string | null
  messageId: string | null
}

export type MailboxMessage = MailboxSummary & {
  uidValidity: number
  cc: string[]
  text: string
  attachments: { filename: string; contentType: string; bytes: number }[]
  truncated: boolean
  /** What a reply's `References` header carries. */
  replyReferences?: string[]
  replySafety?: {
    fromAddressCount: number
    replyToAddress: string | null
    classification: string
    conversationId?: string
  }
}

export type MailboxMailThreadPage = {
  items: Array<{
    id: string
    from: string | null
    subject: string
    snippet: string
    receivedAt: string | null
    unread: boolean
    hasAttachments: boolean
    messageCount: number
    flagged?: boolean
    replied?: boolean
    forwarded?: boolean
    /** The folder these UIDs and the signed thread id belong to. */
    folder?: string
  }>
  nextCursor?: string
}

export type MailboxMailConversation = {
  id: string
  /** Pins a subsequent attachment read to the same provider UID epoch. */
  uidValidity?: number
  messages: Array<{
    id: string
    threadId: string
    from: string | null
    to: string[]
    cc: string[]
    replyTo?: string | null
    subject: string
    receivedAt: string | null
    body: string
    bodyFormat: 'text' | 'html'
    blockedRemoteContent: boolean
    automated?: boolean
    /** A delivery-status notification's own fields, when the message is one. */
    deliveryReport?: DeliveryReport
    arrivedAt?: string | null
    attachments: {
      filename: string; contentType: string; sizeBytes: number
      /** The MIME section, for a direct `BODY.PEEK[...]` read. */
      partId?: string
      contentId?: string
      inline?: boolean
    }[]
    calendarInvite?: ConnectedMailCalendarInvite
    messageId: string | null
    references?: string[]
    replyReferences?: string[]
    inReplyTo: string | null
  }>
  earlierMessagesMayExist: boolean
}

export const DEFAULT_FOLDER = 'INBOX'
export const MAX_BODY_CHARS = 100_000
export const MAX_ATTACHMENTS = 100
export const MAX_ADDRESS_CHARS = 1_000
export const MAX_CONTENT_TYPE_CHARS = 200
export const MAX_FILENAME_CHARS = 500
export const MAX_CONVERSATION_MESSAGES = 200
export const MAX_CONVERSATION_BODY_CHARS = 100_000
// Header literals and individual text sections stay bounded even when a remote
// message contains a huge attachment.
const MAX_CONNECTED_IMAP_LITERAL_BYTES = 1_000_000
const MAX_IMAP_TEXT_SECTION_BYTES = 256 * 1024
export const MAX_CONVERSATION_RESPONSE_BYTES = 2_000_000
/** A mailbox search may inspect only its newest 2,000 UIDs. */
export const MAX_MAILBOX_SEARCH_WINDOWS = 20
export const MAX_MAILBOX_SEARCH_RESULTS = 100

export const bounded = (value: string, max: number): string => value.slice(0, max)
export const boundedOptional = (value: string | null, max: number): string | null =>
  value === null ? null : bounded(value, max)

const IMAP_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
]

/** RFC 3501 `date`, for `SINCE` and `BEFORE`. */
export const imapSearchDate = (value: Date): string => {
  if (!Number.isFinite(value.getTime())) throw new ImapError('The mail search date is invalid.', 'protocol')
  return `${String(value.getUTCDate()).padStart(2, '0')}-${IMAP_MONTHS[value.getUTCMonth()]}-${value.getUTCFullYear()}`
}

export const buildCriteria = (query: MailboxSearchQuery): ImapPart[] => {
  const parts: ImapPart[] = []
  const push = (keyword: string, value: string | undefined): void => {
    if (!value || value.trim().length === 0) return
    if (parts.length > 0) parts.push(' ')
    parts.push(`${keyword} `, { literal: value })
  }
  if (query.unseenOnly) parts.push('UNSEEN')
  if (query.admittedOnly) parts.push(...(parts.length > 0 ? [' '] : []), 'UNDRAFT UNDELETED')
  if (query.flaggedOnly) parts.push(...(parts.length > 0 ? [' '] : []), 'FLAGGED')
  push('FROM', query.from)
  push('TO', query.to)
  push('SUBJECT', query.subject)
  push('TEXT', query.text)
  if (query.since) {
    if (parts.length > 0) parts.push(' ')
    parts.push(`SINCE ${imapSearchDate(query.since)}`)
  }
  if (query.before) {
    if (parts.length > 0) parts.push(' ')
    parts.push(`BEFORE ${imapSearchDate(query.before)}`)
  }
  return parts.length > 0 ? parts : ['ALL']
}

export const summarize = (uid: number, parsed: Awaited<ReturnType<typeof parseInboundEmail>>)
: MailboxSummary => ({
  date: parsed.date ? parsed.date.toISOString() : null,
  from: boundedOptional(parsed.fromAddress, MAX_ADDRESS_CHARS),
  fromName: parsed.fromName,
  messageId: boundedOptional(parsed.rfcMessageId, MAX_ADDRESS_CHARS),
  subject: bounded(parsed.subject, MAX_ADDRESS_CHARS),
  to: parsed.toAddresses.map((address) => bounded(address, MAX_ADDRESS_CHARS)).slice(0, 100),
  uid,
})

export type MailboxClientOptions = DialOptions & SmtpDeliveryOptions & {
  maxBufferBytes?: number
  /** Server secret used to authenticate opaque list-issued thread tokens. */
  threadTokenSecret?: string
  /**
   * A read on behalf of a program outside Nessie: folders open with EXAMINE,
   * so no flag changes, and the thread surface admits only delivered mail
   * (never `\Draft` or `\Deleted`). Human and sync reads leave this unset.
   */
  externalReader?: boolean
}

export type MailboxSearchResult = {
  uidValidity: number
  items: MailboxSummary[]
  /** Older mailbox UIDs may contain more matches than this bounded scan found. */
  truncated: boolean
}

export const withImap = async <T>(
  endpoints: MailboxEndpoints,
  options: MailboxClientOptions,
  work: (session: ImapSession) => Promise<T>,
): Promise<T> => {
  const session = await ImapSession.open(
    endpoints.imap,
    { password: endpoints.password, username: endpoints.username },
    {
      ...options,
      readOnlyFolders: options.externalReader === true,
      maxBufferBytes: Math.min(
        options.maxBufferBytes ?? MAX_CONNECTED_IMAP_LITERAL_BYTES,
        MAX_CONNECTED_IMAP_LITERAL_BYTES,
      ),
    },
  )
  try {
    return await work(session)
  } finally {
    session.close()
  }
}

export const searchMailboxUids = async (
  session: ImapSession,
  criteria: ImapPart[],
  uidNext: number,
  limit: number,
): Promise<{ uids: number[]; truncated: boolean }> => {
  const resultLimit = Math.min(Math.max(limit, 0), MAX_MAILBOX_SEARCH_RESULTS)
  const uids: number[] = []
  let upper = uidNext - 1
  let windows = 0
  while (upper > 0 && windows < MAX_MAILBOX_SEARCH_WINDOWS && uids.length < resultLimit) {
    const window = uidWindowEndingAt(upper)
    if (!window) break
    uids.push(...(await session.searchUids(withinUidWindow(criteria, window))).slice(0, resultLimit - uids.length))
    upper = window.lower - 1
    windows += 1
  }
  return { truncated: uids.length < resultLimit && upper > 0, uids }
}

export const searchMailbox = async (
  endpoints: MailboxEndpoints,
  query: MailboxSearchQuery,
  options: MailboxClientOptions,
): Promise<MailboxSearchResult> => withImap(endpoints, options, async (session) => {
  const selected = await session.selectFolder(query.folder?.trim() || DEFAULT_FOLDER)
  if (selected.uidNext === null || selected.uidValidity === null) {
    throw new ImapError('The mail server did not provide a safe mailbox UID window.', 'protocol')
  }
  const { truncated, uids } = await searchMailboxUids(
    session, buildCriteria(query), selected.uidNext, query.limit,
  )
  const fetched = await session.fetchMessages(uids)
  const summaries = await Promise.all(fetched.map(async (message) =>
    summarize(message.uid, await parseInboundEmail(message.raw))))
  const rank = new Map(uids.map((uid, index) => [uid, index]))
  return {
    uidValidity: selected.uidValidity,
    items: summaries.sort((left, right) => (rank.get(left.uid) ?? 0) - (rank.get(right.uid) ?? 0)),
    truncated,
  }
})

export const readMailboxMessage = async (
  endpoints: MailboxEndpoints,
  input: { uid: number; folder?: string; uidValidity?: number },
  options: MailboxClientOptions,
): Promise<MailboxMessage | null> => withImap(endpoints, options, session => readSelectedMailboxMessage(session, input))

/** Protocol half: a reply reference is read from its exact folder and UID epoch. */
export const readSelectedMailboxMessage = async (
  session: ImapSession,
  input: { uid: number; folder?: string; uidValidity?: number },
): Promise<MailboxMessage | null> => {
  const selected = await session.selectFolder(input.folder?.trim() || DEFAULT_FOLDER)
  if (selected.uidValidity === null) throw new ImapError(
    'The mail server did not provide a safe mailbox UIDVALIDITY.', 'protocol',
  )
  if (input.uidValidity !== undefined && selected.uidValidity !== input.uidValidity) throw new ImapError(
    'The mailbox UIDVALIDITY changed. Read the current message references again.', 'protocol',
  )
  const [fetched] = await session.fetchMessages([input.uid])
  if (!fetched) return null
  const parsed = await parseInboundEmail(fetched.raw)
  const textPart = imapTextParts(fetched.bodyStructure).find((part) => part.textKind === 'plain')
    ?? imapTextParts(fetched.bodyStructure).find((part) => part.textKind === 'html')
  const payload = textPart
    ? await session.fetchBodySection(fetched.uid, textPart.section, MAX_IMAP_TEXT_SECTION_BYTES)
    : null
  const decoded = payload && textPart ? decodeImapTransferEncoding(payload, textPart.encoding) : Buffer.alloc(0)
  const text = textPart?.textKind === 'html'
    ? htmlToText(decodeImapText(decoded, textPart.charset))
    : decodeImapText(decoded, textPart?.charset ?? null)
  const truncated = text.length > MAX_BODY_CHARS
    || payload?.byteLength === MAX_IMAP_TEXT_SECTION_BYTES
  return {
    ...summarize(fetched.uid, parsed),
    uidValidity: selected.uidValidity,
    attachments: imapAttachmentParts(fetched.bodyStructure).map((attachment) => ({
      bytes: attachment.bytes,
      contentType: attachment.contentType,
      filename: attachment.filename ?? 'attachment',
    })),
    cc: parsed.ccAddresses,
    text: text.slice(0, MAX_BODY_CHARS),
    truncated,
    replyReferences: parsed.replyReferences,
    replySafety: { fromAddressCount: parsed.fromAddressCount, replyToAddress: parsed.replyToAddress,
      classification: parsed.classification,
      conversationId: parsed.references[0] ?? parsed.inReplyTo ?? parsed.rfcMessageId ?? undefined },
  }
}

const decodeImapText = (input: Buffer, charset: string | null): string => {
  try {
    return new TextDecoder(charset?.trim() || 'utf-8', { fatal: false }).decode(input)
  } catch {
    return input.toString('utf8')
  }
}

export const sendFromMailbox = async (
  endpoints: MailboxEndpoints,
  email: Omit<OutboundEmail, 'fromAddress'>,
  options: MailboxClientOptions,
): Promise<void> => {
  // MIME/address validation is deliberately before `openSmtpSession`: no DNS,
  // socket, authentication, or provider interaction follows malformed input.
  const mime = buildOutboundMime({ ...email, fromAddress: endpoints.address })
  const session = await openSmtpSession(
    endpoints.smtp,
    { password: endpoints.password, username: endpoints.username },
    { ...options, clientName: endpoints.address.split('@')[1] ?? 'localhost' },
  ).catch((error: unknown) => { throw failedBeforeDelivery(error) })
  try {
    await sendOverSmtp(session, {
      from: endpoints.address,
      mime,
      recipients: [...email.to, ...(email.cc ?? []), ...(email.bcc ?? [])],
    }, { bodyAnswerTimeoutMs: options.bodyAnswerTimeoutMs, onAccepted: options.onAccepted })
  } finally {
    closeSmtpSession(session)
  }
}

/** One message's fate on a sending session; `invalid` never reached the wire. */
export type MailboxDelivery = SmtpDelivery | { outcome: 'invalid'; error: unknown }

export type MailboxSendSession = {
  deliver(email: Omit<OutboundEmail, 'fromAddress'>): Promise<MailboxDelivery>
  close(): void
}

/** The protocol half of a sending session, on a session already signed in. */
export const mailboxSendSessionOver = (
  session: SmtpSession,
  address: string,
  options: SmtpDeliveryOptions = {},
): MailboxSendSession => ({
  close: () => closeSmtpSession(session),
  deliver: async (email) => {
    let mime: string
    try {
      mime = buildOutboundMime({ ...email, fromAddress: address })
    } catch (error) {
      return { error, outcome: 'invalid' }
    }
    return deliverOverSmtp(session, {
      from: address,
      mime,
      recipients: [...email.to, ...(email.cc ?? []), ...(email.bcc ?? [])],
    }, options)
  },
})

/**
 * One signed-in session that carries many messages, for a sender of a batch:
 * a provider counts sign-ins as well as messages, and a batch is one sign-in.
 */
export const openMailboxSendSession = async (
  endpoints: MailboxEndpoints,
  options: MailboxClientOptions & SmtpDeliveryOptions,
): Promise<MailboxSendSession> => mailboxSendSessionOver(
  await openSmtpSession(
    endpoints.smtp,
    { password: endpoints.password, username: endpoints.username },
    { ...options, clientName: endpoints.address.split('@')[1] ?? 'localhost' },
  ),
  endpoints.address,
  { bodyAnswerTimeoutMs: options.bodyAnswerTimeoutMs },
)

export const testMailboxConnection = async (
  endpoints: MailboxEndpoints,
  options: MailboxClientOptions,
): Promise<{ folder: string; messagesVisible: number }> => {
  const messagesVisible = await withImap(endpoints, options, async (session) => {
    return (await session.selectFolder(DEFAULT_FOLDER)).messagesVisible
  })
  const smtp = await openSmtpSession(
    endpoints.smtp,
    { password: endpoints.password, username: endpoints.username },
    { ...options, clientName: endpoints.address.split('@')[1] ?? 'localhost' },
  )
  closeSmtpSession(smtp)
  return { folder: DEFAULT_FOLDER, messagesVisible }
}
