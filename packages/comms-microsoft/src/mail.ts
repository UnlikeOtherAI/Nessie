import { createHash } from 'node:crypto'
import type { MicrosoftGraphClient, MicrosoftRecipient } from './client.js'
import { MicrosoftApiError } from './errors.js'
import {
  ATTACHMENT_SELECT, graphAttachmentContent, graphAttachmentContentId, graphAttachmentMetadata,
  graphAttachmentsForMessage, MicrosoftMailAttachmentLimitError, type MicrosoftMailAttachment,
} from './mail-attachments.js'
import {
  EXCLUDED_EXTERNAL_WELL_KNOWN_FOLDERS,
  FLAGGED_FOLDER,
  isExcludedExternalFolderName,
  microsoftFolderIdFor,
} from './mail-folders.js'
import {
  conversationFilter, filterString, IMMUTABLE_MAIL_IDS, MAIL_FOLDERS, MAIL_MESSAGES, mailPages,
  mailPathId, mailQuery, messagePath, newestFirst, receivedAt, type GraphMailMessage,
} from './mail-graph.js'
import { microsoftMailSnippet, projectMicrosoftMailHtml } from './mail-html.js'
import { graphMicrosoftCalendarInvite, parseMicrosoftIcsInvite, type MicrosoftMailCalendarInvite } from './mail-ics.js'

export { listMicrosoftFolders, microsoftFolderIdFor, type MicrosoftMailFolderSummary } from './mail-folders.js'
export {
  MicrosoftMailAttachmentLimitError, readMicrosoftAttachment, type MicrosoftMailAttachment,
} from './mail-attachments.js'
export { type MicrosoftMailCalendarInvite } from './mail-ics.js'

export type MicrosoftMailExternalRead = { signal?: AbortSignal }

export type MicrosoftMailThreadsQuery = {
  folder?: string
  pageSize?: number
  pageToken?: string
  unreadOnly?: boolean
  flaggedOnly?: boolean
  hasAttachments?: boolean
  filter?: 'all' | 'unread' | 'flagged' | 'attachments' | 'files'
  query?: string
  from?: string
  to?: string
  subject?: string
  since?: string
  before?: string
  externalReader?: MicrosoftMailExternalRead
}

export type MicrosoftMailThreadSummary = {
  id: string
  from: string | null
  subject: string
  snippet: string
  receivedAt: string | null
  unread: boolean
  flagged: boolean
  hasAttachments: boolean
  messageCount: number
  participants: string[]
  labelIds?: string[]
  folder?: string
}

const SUMMARY_SELECT = [
  'id', 'conversationId', 'subject', 'bodyPreview', 'from', 'toRecipients', 'ccRecipients', 'bccRecipients',
  'receivedDateTime', 'sentDateTime', 'isRead', 'isDraft', 'flag', 'hasAttachments', 'parentFolderId', 'categories',
].join(',')
const DETAIL_SELECT = SUMMARY_SELECT + ',body,internetMessageId,internetMessageHeaders,replyTo'
const MAX_CONVERSATION_MESSAGES = 200
const MAX_BODY_CHARS = 100_000
const MAX_INLINE_ATTACHMENT_METADATA = 100
const MAX_INVITE_BYTES = 256 * 1024

const mailAddress = (recipient?: MicrosoftRecipient): string => recipient?.emailAddress?.address?.trim() ?? ''
const displayAddress = (recipient?: MicrosoftRecipient): string => {
  const { name, address } = recipient?.emailAddress ?? {}
  return (name && address && name !== address ? name + ' <' + address + '>' : address || name || '').slice(0, 1000)
}
const displayRecipients = (recipients: MicrosoftRecipient[] = []): string[] =>
  recipients.map(displayAddress).filter(Boolean).slice(0, 100)
const isFlagged = (message: GraphMailMessage): boolean => message.flag?.flagStatus === 'flagged'
const hasFiles = (message: GraphMailMessage): boolean => message.hasAttachments === true
const isUnread = (message: GraphMailMessage): boolean => message.isRead === false

const dateFilter = (value?: string): string | undefined => {
  if (value === undefined) return undefined
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) {
    throw new Error('[comms-microsoft] Invalid mail search date')
  }
  const time = Date.parse(value)
  if (!Number.isFinite(time) || (value.length === 10 && !new Date(time).toISOString().startsWith(value))) {
    throw new Error('[comms-microsoft] Invalid mail search date')
  }
  return new Date(time).toISOString()
}

const recipientMatches = (recipient: MicrosoftRecipient, filter: string): boolean => {
  const search = filter.trim().toLowerCase()
  const address = mailAddress(recipient).toLowerCase()
  return search.includes('@') ? address === search
    : address.includes(search) || Boolean(recipient.emailAddress?.name?.toLowerCase().includes(search))
}

type MailFilters = {
  unread: boolean
  flagged: boolean
  attachments: boolean
  since?: string
  before?: string
  archive?: string
}

const matchingMessage = (
  message: GraphMailMessage,
  query: MicrosoftMailThreadsQuery,
  filters: MailFilters,
  excludedFolders: Set<string>,
): boolean => {
  if (query.externalReader) {
    if (message.isDraft === true) return false
    if (message.parentFolderId && excludedFolders.has(message.parentFolderId)) return false
  }
  const time = receivedAt(message) ?? ''
  const subjectSearch = query.subject?.trim().toLowerCase()
  return (!filters.unread || isUnread(message))
    && (!filters.flagged || isFlagged(message))
    && (!filters.attachments || hasFiles(message))
    && (!filters.archive || message.parentFolderId === filters.archive)
    && (!filters.since || time >= filters.since)
    && (!filters.before || (time !== '' && time < filters.before))
    && (!subjectSearch || Boolean(message.subject?.toLowerCase().includes(subjectSearch)))
    && (!query.from || (message.from && recipientMatches(message.from, query.from)) || false)
    && (!query.to || Boolean(message.toRecipients?.some((recipient) => recipientMatches(recipient, query.to!))))
}

const externalExcludedFolderIds = async (
  client: MicrosoftGraphClient,
  accessToken: string,
  signal?: AbortSignal,
): Promise<Set<string>> => {
  const ids = await Promise.all(EXCLUDED_EXTERNAL_WELL_KNOWN_FOLDERS.map(async (name) => {
    try {
      return await client.wellKnownFolderId(accessToken, name, signal)
    } catch (error) {
      if (error instanceof MicrosoftApiError && error.status === 404) return undefined
      throw error
    }
  }))
  return new Set(ids.filter((id): id is string => Boolean(id)))
}

const summarize = (id: string, messages: GraphMailMessage[], folder?: string): MicrosoftMailThreadSummary => {
  messages.sort(newestFirst)
  const latest = messages[0]!
  const participants = new Map<string, string>()
  const labels = new Set<string>()
  for (const message of messages) {
    const recipients = [message.from, ...message.toRecipients ?? [], ...message.ccRecipients ?? [],
      ...message.bccRecipients ?? []]
    for (const recipient of recipients) {
      const address = mailAddress(recipient)
      const key = address.toLowerCase()
      if (key && !participants.has(key)) participants.set(key, address.slice(0, 320))
    }
    for (const label of message.categories ?? []) if (label) labels.add(label.slice(0, 200))
  }
  return {
    id,
    from: displayAddress(latest.from) || null,
    subject: (latest.subject ?? '').slice(0, 1000),
    snippet: microsoftMailSnippet(latest.bodyPreview ?? ''),
    receivedAt: receivedAt(latest),
    unread: messages.some(isUnread),
    flagged: messages.some(isFlagged),
    hasAttachments: messages.some(hasFiles),
    messageCount: messages.length,
    participants: [...participants.values()].slice(0, 100),
    ...(labels.size ? { labelIds: [...labels].slice(0, 50) } : {}),
    ...(folder || latest.parentFolderId ? { folder: (folder || latest.parentFolderId)!.slice(0, 500) } : {}),
  }
}

type ThreadPosition = Pick<MicrosoftMailThreadSummary, 'id' | 'receivedAt'>

const compareThreads = (left: ThreadPosition, right: ThreadPosition): number =>
  (right.receivedAt ?? '').localeCompare(left.receivedAt ?? '') || left.id.localeCompare(right.id)

const readCursor = (token: string | undefined, scope: string): ThreadPosition | undefined => {
  if (!token) return undefined
  if (token.length <= 2_000 && /^[\w-]+$/.test(token)) {
    try {
      const parsed: unknown = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'))
      if (Array.isArray(parsed)) {
        const [key, id, receivedAt] = parsed as unknown[]
        if (key === scope && typeof id === 'string' && id.length && id.length <= 500
          && (receivedAt === null || (typeof receivedAt === 'string' && dateFilter(receivedAt) === receivedAt))) {
          return { id, receivedAt }
        }
      }
    } catch {
      // Malformed filters and cursors use the same dedicated cursor error.
    }
  }
  throw new Error('[comms-microsoft] Invalid mail page cursor')
}

export const listMicrosoftThreads = async (
  client: MicrosoftGraphClient, accessToken: string, query: MicrosoftMailThreadsQuery = {},
): Promise<{ items: MicrosoftMailThreadSummary[]; nextCursor?: string }> => {
  const external = query.externalReader
  const signal = external?.signal
  if (external && query.folder && isExcludedExternalFolderName(query.folder)) {
    return { items: [] }
  }
  const folder = query.folder ?? (external ? 'inbox' : undefined)
  const selection = folder?.toLowerCase()
  const pageSize = typeof query.pageSize === 'number' && Number.isFinite(query.pageSize)
    ? Math.min(Math.max(Math.trunc(query.pageSize), 1), 100) : 25
  // Graph interprets Outlook search text as KQL. Keep ordinary search terms
  // and disallow quote delimiters, operators, wildcards and property clauses.
  const search = query.query?.toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}@._+\s-]/gu, ' ').replace(/\s+/g, ' ').trim()
  if (query.query?.trim() && !search) return { items: [] }
  const excludedFolders = external
    ? await externalExcludedFolderIds(client, accessToken, signal)
    : new Set<string>()
  const filters = {
    unread: Boolean(query.unreadOnly || query.filter === 'unread'),
    flagged: Boolean(selection === FLAGGED_FOLDER || query.flaggedOnly || query.filter === 'flagged'),
    attachments: Boolean(query.hasAttachments || query.filter === 'attachments' || query.filter === 'files'),
    since: dateFilter(query.since),
    before: dateFilter(query.before),
    archive: selection === 'archive' ? await microsoftFolderIdFor(client, accessToken, 'archive', signal) : undefined,
  }
  const folderId = folder && selection !== 'all' && selection !== FLAGGED_FOLDER && selection !== 'archive'
    ? await microsoftFolderIdFor(client, accessToken, folder, signal) : undefined
  if (external && folderId && excludedFolders.has(folderId)) {
    return { items: [] }
  }
  const endpoint = folderId ? MAIL_FOLDERS + '/' + mailPathId(folderId) + '/messages' : MAIL_MESSAGES
  const params: Record<string, string> = { $select: SUMMARY_SELECT, $top: '100' }
  if (search) {
    params.$search = '"' + search + '"'
  } else {
    const conditions: string[] = []
    if (filters.unread) conditions.push('isRead eq false')
    if (filters.flagged) conditions.push("flag/flagStatus eq 'flagged'")
    if (filters.attachments) conditions.push('hasAttachments eq true')
    if (filters.archive) conditions.push('parentFolderId eq ' + filterString(filters.archive))
    if (conditions.length && !filters.since && !filters.before) {
      conditions.unshift('receivedDateTime ge 1601-01-01T00:00:00Z')
    }
    if (filters.before) conditions.unshift('receivedDateTime lt ' + filters.before)
    if (filters.since) conditions.unshift('receivedDateTime ge ' + filters.since)
    if (conditions.length) params.$filter = conditions.join(' and ')
    params.$orderby = 'receivedDateTime desc'
  }
  const url = mailQuery(endpoint, params)
  const scope = createHash('sha256')
    .update(JSON.stringify([url, folder, query.from, query.to, query.subject, filters]))
    .digest('base64url').slice(0, 22)
  const after = readCursor(query.pageToken, scope)
  // Replaying the bounded provider window keeps a conversation on one page
  // even when Graph puts its messages on different pages. No mailbox state is stored.
  const groups = new Map<string, GraphMailMessage[]>()
  const seen = new Set<string>()
  for await (const page of mailPages<GraphMailMessage>(client, accessToken, url, 'messages.list',
    search ? { ConsistencyLevel: 'eventual' } : {}, signal)) {
    for (const message of page.value ?? []) {
      if (!message.id || !message.conversationId || seen.has(message.id)) continue
      if (!matchingMessage(message, query, filters, excludedFolders)) continue
      seen.add(message.id)
      const group = groups.get(message.conversationId) ?? []
      group.push(message)
      groups.set(message.conversationId, group)
    }
  }
  const matches = [...groups].map(([id, group]) => summarize(id, group, folder))
    .filter((item) => !after || compareThreads(item, after) > 0).sort(compareThreads)
  const items = matches.slice(0, pageSize)
  const last = items.at(-1)
  return {
    items,
    ...(last && matches.length > items.length ? {
      nextCursor: Buffer.from(JSON.stringify([scope, last.id, last.receivedAt])).toString('base64url'),
    } : {}),
  }
}

export type MicrosoftMailMessage = {
  id: string
  messageId: string | null
  threadId: string
  from: string | null
  to: string[]
  cc: string[]
  replyTo: string | null
  subject: string
  receivedAt: string | null
  arrivedAt: string | null
  body: string
  bodyFormat: 'text' | 'html'
  blockedRemoteContent: boolean
  attachments: MicrosoftMailAttachment[]
  downloadZipPath?: string
  calendarInvite?: MicrosoftMailCalendarInvite
  inReplyTo: string | null
  references?: string[]
}

export type MicrosoftMailConversation = {
  id: string
  messages: MicrosoftMailMessage[]
  earlierMessagesMayExist: boolean
}

const header = (message: GraphMailMessage, name: string): string | undefined =>
  message.internetMessageHeaders?.find((item) => item.name?.toLowerCase() === name)?.value

const readCalendarInvite = async (
  client: MicrosoftGraphClient, accessToken: string, message: GraphMailMessage & { id: string },
  attachments: Awaited<ReturnType<typeof graphAttachmentsForMessage>>,
): Promise<MicrosoftMailCalendarInvite | undefined> => {
  let event = graphMicrosoftCalendarInvite(message.event, message.meetingMessageType)
  for (const attachment of attachments) {
    const fileName = attachment.name ?? ''
    const contentType = attachment.contentType ?? ''
    if (!/\.ics$/i.test(fileName) && !/^(?:text\/calendar|application\/ics)(?:;|$)/i.test(contentType)) continue
    if ((attachment.size ?? 0) > MAX_INVITE_BYTES) continue
    try {
      const bytes = await graphAttachmentContent(client, accessToken, message.id, attachment, MAX_INVITE_BYTES)
      const invite = parseMicrosoftIcsInvite(bytes.toString('utf8'),
        (message.toRecipients ?? []).map(mailAddress).filter(Boolean))
      if (invite) return invite
    } catch (error) {
      if (!(error instanceof MicrosoftMailAttachmentLimitError)
        && !(error instanceof MicrosoftApiError && [403, 404, 405].includes(error.status))) throw error
    }
  }
  if (event) return event
  if (!message.meetingMessageType && !/eventmessage|meetingmessage/i.test(message['@odata.type'] ?? '')) return undefined
  try {
    const meeting = await client.mailRequest<GraphMailMessage | undefined>(accessToken, 'messages.event',
      mailQuery(messagePath(message.id), { $expand: 'microsoft.graph.eventMessage/event' }), {
        headers: { Prefer: IMMUTABLE_MAIL_IDS + ', outlook.timezone="UTC"' },
        notFoundOk: true,
      })
    event = graphMicrosoftCalendarInvite(meeting?.event, meeting?.meetingMessageType ?? message.meetingMessageType)
  } catch (error) {
    if (!(error instanceof MicrosoftApiError && [403, 405].includes(error.status))) throw error
  }
  return event
}

const readMessage = async (
  client: MicrosoftGraphClient, accessToken: string, input: { accountId: string; threadId: string },
  message: GraphMailMessage & { id: string },
): Promise<MicrosoftMailMessage> => {
  const metadata = await graphAttachmentsForMessage(client, accessToken, message)
  const rawAtts = metadata.slice(0, MAX_INLINE_ATTACHMENT_METADATA)
  const path = '/api/v1/comms/mail/accounts/microsoft/' + mailPathId(input.accountId)
    + '/threads/' + mailPathId(input.threadId) + '/messages/' + mailPathId(message.id)
  const attachments: MicrosoftMailAttachment[] = []
  for (const [index, attachment] of rawAtts.entries()) {
    const meta = graphAttachmentMetadata(attachment)
    const contentId = await graphAttachmentContentId(client, accessToken, message.id, attachment)
    attachments.push({
      ...meta,
      index,
      mimeType: meta.contentType,
      ...(attachment.id.length <= 200 ? { partId: attachment.id } : {}),
      inline: attachment.isInline === true,
      ...(contentId ? { contentId: contentId.replace(/^<|>$/g, '').slice(0, 500) } : {}),
      downloadPath: path + '/attachments/' + index,
    })
  }
  const original = message.body?.content ?? message.bodyPreview ?? ''
  const html = message.body?.contentType?.toLowerCase() === 'html'
    ? projectMicrosoftMailHtml(original.slice(0, MAX_BODY_CHARS)) : undefined
  const useHtml = html && html.html.length <= MAX_BODY_CHARS
  const calendarInvite = await readCalendarInvite(client, accessToken, message, rawAtts)
  const references = header(message, 'references')?.trim().split(/\s+/).filter(Boolean).slice(0, 100)
  return {
    id: message.id,
    messageId: message.internetMessageId?.slice(0, 1000) || null,
    threadId: input.threadId,
    from: displayAddress(message.from) || null,
    to: displayRecipients(message.toRecipients),
    cc: displayRecipients(message.ccRecipients),
    // Bare addresses: an unquoted comma in a name would read as one more of them.
    replyTo: (message.replyTo ?? []).map(mailAddress).filter(Boolean).slice(0, 3).join(', ').slice(0, 1000) || null,
    subject: (message.subject ?? '').slice(0, 1000),
    receivedAt: receivedAt(message),
    arrivedAt: receivedAt({ receivedDateTime: message.receivedDateTime }),
    body: (useHtml ? html.html : html?.text ?? original).slice(0, MAX_BODY_CHARS),
    bodyFormat: useHtml ? 'html' : 'text',
    blockedRemoteContent: html?.blockedRemoteContent ?? false,
    attachments,
    ...(attachments.length > 1 ? { downloadZipPath: path + '/attachments.zip' } : {}),
    ...(calendarInvite ? { calendarInvite } : {}),
    inReplyTo: header(message, 'in-reply-to')?.slice(0, 1000) ?? null,
    ...(references?.length ? { references: references.map((entry) => entry.slice(0, 1000)) } : {}),
  }
}

export const readMicrosoftConversation = async (
  client: MicrosoftGraphClient,
  accessToken: string,
  input: { accountId: string; threadId: string; folder?: string; externalReader?: MicrosoftMailExternalRead },
): Promise<MicrosoftMailConversation> => {
  const external = input.externalReader
  const signal = external?.signal
  if (external && input.folder && isExcludedExternalFolderName(input.folder)) {
    return { id: input.threadId, messages: [], earlierMessagesMayExist: false }
  }
  const excludedFolders = external
    ? await externalExcludedFolderIds(client, accessToken, signal)
    : new Set<string>()
  const url = mailQuery(MAIL_MESSAGES, {
    $filter: conversationFilter(input.threadId),
    $select: DETAIL_SELECT,
    $expand: 'attachments($select=' + ATTACHMENT_SELECT + ')',
    $top: '50',
  })
  const found = new Map<string, GraphMailMessage & { id: string }>()
  let more = false
  for await (const page of mailPages<GraphMailMessage>(client, accessToken, url, 'messages.conversation', {
    Prefer: IMMUTABLE_MAIL_IDS + ', outlook.body-content-type="html"',
  }, signal)) {
    for (const message of page.value ?? []) {
      if (!message.id || message.conversationId !== input.threadId) continue
      if (external) {
        if (message.isDraft === true) continue
        if (message.parentFolderId && excludedFolders.has(message.parentFolderId)) continue
      }
      found.set(message.id, { ...message, id: message.id })
    }
    more = Boolean(page['@odata.nextLink'])
  }
  const chronological = [...found.values()].sort(newestFirst).slice(0, MAX_CONVERSATION_MESSAGES).reverse()
  const messages: MicrosoftMailMessage[] = []
  for (const message of chronological) messages.push(await readMessage(client, accessToken, input, message))
  return { id: input.threadId, messages, earlierMessagesMayExist: more || found.size > MAX_CONVERSATION_MESSAGES }
}
