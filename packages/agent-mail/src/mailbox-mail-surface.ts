import { readDeliveryReport } from './delivery-report.js'
import { parseCalendarInvite, isCalendarPart, MAX_CALENDAR_BYTES } from './ics.js'
import { ImapError, type ImapSession } from './imap.js'
import { imapAttachmentParts, imapTextParts, type ImapBodyPart } from './imap-bodystructure.js'
import { decodeImapTransferEncoding } from './imap-transfer-encoding.js'
import { withinUidWindow } from './imap-uid-window.js'
import {
  assertMailboxUidRange, mailboxMailCursor, mailboxMailWindow, type MailboxUidRange,
} from './mailbox-mail-window.js'
import { sanitizeEmailHtml } from './sanitize-html.js'
import { mailboxThreadToken, mailboxThreadRootDigest, parseMailboxThreadToken } from './mailbox-thread-token.js'
import {
  HEADER_WINDOW_LIMIT,
  admittedHeaders,
  boundedThreadDetailUids,
  discoverRelatedThreadUids,
  fetchThreadHeaders,
  mailboxThreadRootOf,
  stableFallbackSeed,
  threadHeaders,
  validateMailboxThreadMembers,
} from './mailbox-thread-headers.js'
import {
  DEFAULT_FOLDER,
  MAX_ATTACHMENTS,
  MAX_BODY_CHARS,
  MAX_CONTENT_TYPE_CHARS,
  MAX_CONVERSATION_BODY_CHARS,
  MAX_CONVERSATION_MESSAGES,
  MAX_CONVERSATION_RESPONSE_BYTES,
  MAX_FILENAME_CHARS,
  bounded,
  buildCriteria,
  withImap,
  type MailboxClientOptions,
  type MailboxEndpoints,
  type MailboxMailConversation,
  type MailboxMailThreadPage,
} from './mailbox-client.js'

export {
  boundedThreadDetailUids,
  discoverRelatedThreadUids,
  mailboxHeaderWindow,
  nativeThreadHeaderUids,
  nativeThreadSeedUids,
  validateMailboxThreadMembers,
  type MailboxThreadHeader,
} from './mailbox-thread-headers.js'

const MAX_TEXT_SECTION_BYTES = 256 * 1024

export const listMailboxMailThreads = async (
  endpoints: MailboxEndpoints,
  input: {
    accountId: string
    cursor?: string
    folder?: string
    uidRange?: MailboxUidRange
    pageSize: number
    query?: string
    unreadOnly?: boolean
    flaggedOnly?: boolean
    hasAttachments?: boolean
    /** RFC 3501 FROM: a server-defined substring match on the From header. */
    from?: string
    /** RFC 3501 SUBJECT: a server-defined substring match on the Subject header. */
    subject?: string
    /** RFC 3501 SINCE: internal date on or after this calendar day, as the server dates it. */
    since?: Date
    /** RFC 3501 BEFORE: internal date strictly before this calendar day. */
    before?: Date
    /** RFC 3501 TO: a server-defined substring match on the To header. */
    to?: string
    /** `files` and `attachments` name the same filter; IMAP SEARCH cannot express it. */
    filter?: 'all' | 'unread' | 'flagged' | 'files' | 'attachments'
  },
  options: MailboxClientOptions,
): Promise<MailboxMailThreadPage> => withImap(endpoints, options, async (session) => {
  const tokenSecret = options.threadTokenSecret
  if (!tokenSecret) throw new ImapError('Mailbox thread tokens are not configured.', 'protocol')
  const folder = input.folder?.trim() || DEFAULT_FOLDER
  const selected = await session.selectFolder(folder)
  const { cursor, window, lowerBound } = mailboxMailWindow({ ...input, ...selected, folder })
  if (!window) return { items: [] }
  const filesOnly = Boolean(input.hasAttachments || input.filter === 'files' || input.filter === 'attachments')
  const criteria = buildCriteria({
    admittedOnly: options.externalReader === true,
    before: input.before,
    flaggedOnly: Boolean(input.flaggedOnly || input.filter === 'flagged'),
    to: input.to,
    from: input.from,
    limit: HEADER_WINDOW_LIMIT,
    since: input.since,
    subject: input.subject,
    text: input.query,
    unseenOnly: input.unreadOnly || input.filter === 'unread',
  })
  // Never ask a provider for every UID in a mailbox. A structural group may
  // reappear in an older window, but its root-authenticated token stays safe
  // and the reader says when its bounded view might omit earlier mail.
  const found = await session.searchUids(withinUidWindow(criteria, window))
  const headers = admittedHeaders(
    await fetchThreadHeaders(session, found.filter((uid) => uid >= window.lower && uid <= window.upper)),
    options,
  )
  const groups = threadHeaders(headers, input.accountId, folder, selected.uidValidity, tokenSecret)
    .filter((group) => !filesOnly || group.members.some((member) => member.hasAttachments))
    .sort((left, right) => Math.max(...right.members.map((member) => member.uid))
      - Math.max(...left.members.map((member) => member.uid)))
  const pageGroups = await Promise.all(groups.slice(cursor.offset, cursor.offset + input.pageSize)
    .map((group) => {
      const seed = stableFallbackSeed(group)
      return seed ? {
        ...group,
        id: mailboxThreadToken({
          accountId: input.accountId, folder, rootMessageId: group.root,
          uid: seed.uid, uidValidity: selected.uidValidity,
        }, tokenSecret),
      } : null
    }))
  const rows = pageGroups.map((group) => {
    if (!group) return null
    const newest = group.members[0]
    return newest ? {
      from: newest.from,
      hasAttachments: group.members.some((member) => member.hasAttachments),
      id: group.id,
      messageCount: group.members.length,
      receivedAt: newest.date,
      snippet: newest.snippet,
      subject: newest.subject,
      unread: group.members.some((member) => member.unread),
      flagged: group.members.some((member) => member.flagged),
      replied: group.members.some((member) => member.replied),
      forwarded: group.members.some((member) => member.forwarded),
      folder,
    } : null
  }).filter((row): row is NonNullable<typeof row> => Boolean(row))
    .sort((left, right) => (right.receivedAt ?? '').localeCompare(left.receivedAt ?? ''))
  const nextOffset = cursor.offset + pageGroups.length
  const nextCursor = nextOffset < groups.length
    ? mailboxMailCursor({ offset: nextOffset, uidValidity: selected.uidValidity, windowUpper: window.upper,
        folder, ...(input.uidRange ? { uidRange: input.uidRange } : {}) })
    : window.lower > lowerBound
      ? mailboxMailCursor({
          offset: 0,
          uidValidity: selected.uidValidity,
          windowUpper: window.lower - 1,
          folder, ...(input.uidRange ? { uidRange: input.uidRange } : {}),
        })
      : undefined
  return {
    items: rows,
    ...(nextCursor ? { nextCursor } : {}),
  }
})

const textFromPart = (input: Buffer, charset: string | null): string => {
  try {
    return new TextDecoder(charset?.trim() || 'utf-8', { fatal: false }).decode(input)
  } catch {
    return input.toString('utf8')
  }
}

const messageAttachments = (parts: readonly ImapBodyPart[]) => imapAttachmentParts(parts)
  .slice(0, MAX_ATTACHMENTS)
  .map((part) => ({
    contentType: bounded(part.contentType || 'application/octet-stream', MAX_CONTENT_TYPE_CHARS),
    filename: bounded(part.filename || 'attachment', MAX_FILENAME_CHARS),
    sizeBytes: part.bytes,
    partId: part.section,
    ...(part.contentId ? { contentId: part.contentId } : {}),
    ...(part.inline ? { inline: true } : {}),
  }))

const preferredTextPart = (parts: readonly ImapBodyPart[]): ImapBodyPart | null =>
  imapTextParts(parts).find((part) => part.textKind === 'html')
  ?? imapTextParts(parts).find((part) => part.textKind === 'plain')
  ?? null

/** An invitation is optional enrichment: read only within the remaining response budget. */
const readCalendarInvite = async (
  session: ImapSession, uid: number, parts: readonly ImapBodyPart[], budget: number, attendee: string,
) => {
  const part = parts.find((candidate) => isCalendarPart(candidate.contentType, candidate.filename))
  if (!part || part.bytes > Math.min(MAX_CALENDAR_BYTES, budget)) return { bytes: 0, invite: null }
  const payload = await session.fetchBodySection(uid, part.section, Math.min(MAX_CALENDAR_BYTES, budget))
  if (!payload) return { bytes: 0, invite: null }
  const decoded = decodeImapTransferEncoding(payload, part.encoding)
  return { bytes: decoded.byteLength, invite: parseCalendarInvite(textFromPart(decoded, part.charset), attendee) }
}

export const readMailboxMailConversation = async (
  endpoints: MailboxEndpoints,
  input: { accountId: string; folder?: string; threadId: string; uidRange?: MailboxUidRange },
  options: MailboxClientOptions,
): Promise<MailboxMailConversation | null> => withImap(endpoints, options, async (session) => {
  const folder = input.folder?.trim() || DEFAULT_FOLDER
  const selected = await session.selectFolder(folder)
  if (input.uidRange) assertMailboxUidRange(input.uidRange, selected.uidValidity)
  const token = parseMailboxThreadToken(input.threadId, {
    accountId: input.accountId,
    folder,
    secret: options.threadTokenSecret ?? '',
  })
  if (!token || token.uidValidity !== selected.uidValidity) return null
  if (input.uidRange && (token.seedUid < input.uidRange.uidFrom || token.seedUid >= input.uidRange.uidUntil)) {
    return null
  }
  if (selected.uidNext === null) return null
  const [seed] = admittedHeaders(await fetchThreadHeaders(session, [token.seedUid]), options)
  if (!seed || mailboxThreadRootDigest({
    rootMessageId: mailboxThreadRootOf(seed),
    uid: token.seedUid,
    uidValidity: selected.uidValidity,
  }) !== token.rootDigest) return null
  const rootMessageId = mailboxThreadRootOf(seed)
  const discovered = rootMessageId
    ? await discoverRelatedThreadUids(session, rootMessageId, selected.uidNext, input.uidRange)
    : { capped: false, uids: [] }
  const candidateUids = boundedThreadDetailUids([...discovered.uids, token.seedUid], token.seedUid)
  const headers = admittedHeaders(await fetchThreadHeaders(session, candidateUids), options)
  const validatedMembers = validateMailboxThreadMembers(token, headers, options.threadTokenSecret ?? '')
  if (!validatedMembers) return null
  const messages: MailboxMailConversation['messages'] = []
  let remainingBody = MAX_CONVERSATION_BODY_CHARS
  let remainingResponse = MAX_CONVERSATION_RESPONSE_BYTES
  let responseBounded = false
  for (const member of validatedMembers.filter((candidate) => !input.uidRange
    || (candidate.uid >= input.uidRange.uidFrom && candidate.uid < input.uidRange.uidUntil))
    .sort((left, right) => right.uid - left.uid)
    .slice(0, MAX_CONVERSATION_MESSAGES)) {
    const bodyStructure = member.bodyStructure?.length
      ? member.bodyStructure
      : (await session.fetchBodyStructures([member.uid]))[0]?.bodyStructure ?? []
    const textPart = preferredTextPart(bodyStructure)
    let body = ''
    let blockedRemoteContent = false
    if (textPart) {
      const requestedBytes = Math.min(MAX_TEXT_SECTION_BYTES, Math.max(1, remainingResponse))
      const payload = await session.fetchBodySection(member.uid, textPart.section, requestedBytes)
      if (!payload) continue
      const decoded = decodeImapTransferEncoding(payload, textPart.encoding)
      if (decoded.byteLength > remainingResponse) {
        responseBounded = true
        break
      }
      remainingResponse -= decoded.byteLength
      if (payload.byteLength === requestedBytes) responseBounded = true
      const decodedText = textFromPart(decoded, textPart.charset)
      const sanitized = textPart.textKind === 'html' ? sanitizeEmailHtml(decodedText) : null
      body = sanitized?.html ?? decodedText
      blockedRemoteContent = sanitized?.blockedRemoteContent ?? false
    }
    const boundedBody = body.slice(0, Math.min(MAX_BODY_CHARS, remainingBody))
    remainingBody -= boundedBody.length
    const deliveryReport = member.classification === 'dsn'
      ? await readDeliveryReport(session, member.uid, bodyStructure) : null
    const calendar = remainingResponse > 0 && !options.externalReader
      ? await readCalendarInvite(session, member.uid, bodyStructure, remainingResponse, endpoints.address)
      : { bytes: 0, invite: null }
    remainingResponse -= calendar.bytes
    messages.push({
      ...(calendar.invite ? { calendarInvite: calendar.invite } : {}),
      attachments: messageAttachments(bodyStructure),
      arrivedAt: member.arrivedAt ?? null,
      automated: member.classification !== undefined && member.classification !== 'normal',
      ...(deliveryReport ? { deliveryReport } : {}),
      blockedRemoteContent,
      body: boundedBody,
      bodyFormat: textPart?.textKind === 'html' ? 'html' : 'text',
      cc: member.cc,
      from: member.from,
      ...(member.replyTo ? { replyTo: member.replyTo } : {}),
      id: String(member.uid),
      inReplyTo: member.inReplyTo,
      references: member.references,
      ...(member.replyReferences?.length ? { replyReferences: member.replyReferences } : {}),
      messageId: member.messageId,
      receivedAt: member.date,
      subject: member.subject,
      threadId: input.threadId,
      to: member.to,
    })
  }
  return {
    earlierMessagesMayExist: discovered.capped || validatedMembers.length > messages.length
      || remainingBody === 0 || responseBounded,
    id: input.threadId,
    uidValidity: selected.uidValidity ?? undefined,
    messages: messages.sort((left, right) => (left.receivedAt ?? '').localeCompare(right.receivedAt ?? '')),
  }
})
