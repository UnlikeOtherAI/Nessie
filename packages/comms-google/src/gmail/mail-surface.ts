import { sanitizeEmailHtml, buildSnippet, emailPlainText, normalizeMessageId } from '@nessie/agent-mail'
import { replyReferencesOf, type ConnectedMailCalendarInvite } from '@nessie/schemas'

import { GMAIL_API_BASE, encodeForm, requestJson, type FetchLike } from '../http.js'
import {
  decodeGmailBody,
} from './read-budget.js'
import { GMAIL_MAX_ATTACHMENTS } from './part-limits.js'
import { gmailMimeParts } from './mime-parts.js'
import { gmailFolderLabelId, gmailMailSearchQuery, type GmailMailSearchFilters } from './mail-search-query.js'
import { withGmailCalendarInvites } from './calendar-invite.js'

const MAX_BODY_CHARS = 100_000
const MAX_ADDRESS_CHARS = 1_000
const MAX_ATTACH_NAME_CHARS = 500
const MAX_CONTENT_TYPE_CHARS = 200
const MAX_HEADER_CHARS = 1_000
const MAX_MESSAGES = 200
export const GMAIL_THREAD_METADATA_CONCURRENCY = 8
/**
 * Bytes an external read lets into the process before parsing. A page of
 * thread ids, one thread's From/Subject metadata, and one whole thread
 * (attachments are fetched separately and never inlined in `format=full`).
 */
export const GMAIL_EXTERNAL_LIST_MAX_BYTES = 256 * 1024
export const GMAIL_EXTERNAL_METADATA_MAX_BYTES = 1024 * 1024
export const GMAIL_EXTERNAL_THREAD_MAX_BYTES = 8 * 1024 * 1024

/** A read for a program outside Nessie; see {@link isExternalReadableMessage}. */
export type GmailExternalRead = { signal?: AbortSignal }

const bounded = (value: string, max: number): string => value.slice(0, max)
const optionalHeader = (value: string, max = MAX_HEADER_CHARS): string | null =>
  value ? bounded(value, max) : null
const attachmentSize = (value: unknown): number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0

export type GmailMailThreadPage = {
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
    labelIds?: string[]
    folder?: string
  }>
  nextCursor?: string
  estimate?: number
}

export type GmailMailConversation = {
  id: string
  earlierMessagesMayExist: boolean
  messageCount: number
  messages: Array<{
    id: string
    threadId: string
    from: string | null
    to: string[]
    cc: string[]
    replyTo?: string | null
    /** What a reply's `References` header carries. */
    replyReferences?: string[]
    subject: string
    receivedAt: string | null
    /** When Google accepted the message (`internalDate`), the arrival a sync orders live mail by. */
    arrivedAt: string | null
    body: string
    bodyFormat: 'text' | 'html'
    blockedRemoteContent: boolean
    unread: boolean
    providerSent?: boolean
    attachments: { filename: string; contentType: string; sizeBytes: number }[]
    messageId: string | null
    inReplyTo: string | null
    calendarInvite?: ConnectedMailCalendarInvite
  }>
}

type Header = { name?: unknown; value?: unknown }
type Part = {
  mimeType?: unknown
  filename?: unknown
  body?: { data?: unknown; size?: unknown; attachmentId?: unknown }
  headers?: Header[]
  parts?: Part[]
}
type Message = {
  id?: unknown
  threadId?: unknown
  internalDate?: unknown
  labelIds?: unknown
  snippet?: unknown
  payload?: Part & { headers?: Header[] }
}

/** A mixed Gmail thread can contain a private draft beside received or sent messages. */
export const isTeamMailMessage = (raw: unknown): boolean => {
  if (!raw || typeof raw !== 'object' || !('labelIds' in raw) || !Array.isArray(raw.labelIds)) return false
  const labels = raw.labelIds
  return !labels.includes('DRAFT') && !labels.includes('TRASH') && !labels.includes('SPAM')
    && (labels.includes('INBOX') || labels.includes('SENT'))
}

/**
 * What a program outside Nessie may see: delivered mail, never a draft, spam
 * or trash. A message without labels is refused rather than assumed ordinary.
 */
export const isExternalReadableMessage = (raw: unknown): boolean => {
  if (!raw || typeof raw !== 'object' || !('labelIds' in raw) || !Array.isArray(raw.labelIds)) return false
  const labels = raw.labelIds
  return !labels.includes('DRAFT') && !labels.includes('SPAM') && !labels.includes('TRASH')
}

/** Filter by label before any field is projected, so a mixed thread cannot disclose an excluded message. */
const admittedMessages = (
  messages: unknown[],
  sharedHistory: boolean,
  external: GmailExternalRead | undefined,
): unknown[] => messages.filter((message) =>
  (!sharedHistory || isTeamMailMessage(message)) && (!external || isExternalReadableMessage(message)))

const providerInit = (
  accessToken: string,
  external: GmailExternalRead | undefined,
  maxResponseBytes: number,
) => ({
  headers: { authorization: `Bearer ${accessToken}` },
  ...(external ? { maxResponseBytes, ...(external.signal ? { signal: external.signal } : {}) } : {}),
})

const header = (headers: Header[] | undefined, name: string): string => {
  const match = headers?.find((entry) =>
    typeof entry.name === 'string' && entry.name.toLowerCase() === name.toLowerCase())
  return typeof match?.value === 'string' ? match.value : ''
}

/** Commas in an RFC quoted display name are not recipient delimiters. */
const recipients = (value: string): string[] => {
  const entries: string[] = []
  let current = ''
  let escaped = false
  let quoted = false
  for (const character of value) {
    if (character === '"' && !escaped) quoted = !quoted
    if (character === ',' && !quoted) {
      entries.push(current)
      current = ''
    } else current += character
    escaped = character === '\\' && !escaped
    if (character !== '\\') escaped = false
  }
  entries.push(current)
  return entries.map((entry) => bounded(entry.trim(), MAX_ADDRESS_CHARS)).filter(Boolean).slice(0, 100)
}

const date = (value: unknown): string | null => {
  const milliseconds = typeof value === 'string' ? Number(value) : NaN
  const parsed = Number.isFinite(milliseconds) ? new Date(milliseconds) : null
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : null
}

const collect = (root: Part | undefined, into: {
  text: string
  html: string
  attachments: GmailMailConversation['messages'][number]['attachments']
}): void => {
  for (const part of gmailMimeParts(root)) {
    const filename = typeof part.filename === 'string' ? part.filename : ''
    if (filename && (typeof part.body?.attachmentId === 'string' || typeof part.body?.data === 'string')
      && into.attachments.length < GMAIL_MAX_ATTACHMENTS) {
      into.attachments.push({
        contentType: bounded(
          typeof part.mimeType === 'string' && part.mimeType ? part.mimeType : 'application/octet-stream',
          MAX_CONTENT_TYPE_CHARS,
        ),
        filename: bounded(filename, MAX_ATTACH_NAME_CHARS),
        sizeBytes: attachmentSize(part.body.size),
      })
      continue
    }
    if (part.mimeType === 'text/plain' && !into.text) into.text = decodeGmailBody(part.body?.data)
    if (part.mimeType === 'text/html' && !into.html) into.html = decodeGmailBody(part.body?.data)
  }
}

const toMessage = (
  raw: unknown,
  fallbackThreadId: string,
): GmailMailConversation['messages'][number] | null => {
  const message = raw as Message
  if (typeof message.id !== 'string') return null
  const collected = { attachments: [], html: '', text: '' } as {
    text: string
    html: string
    attachments: GmailMailConversation['messages'][number]['attachments']
  }
  collect(message.payload, collected)
  const safeHtml = sanitizeEmailHtml(collected.html)
  const bodyFormat = safeHtml.html ? 'html' : 'text'
  const body = (bodyFormat === 'html' ? safeHtml.html : collected.text).slice(0, MAX_BODY_CHARS)
  const replyTo = optionalHeader(header(message.payload?.headers, 'Reply-To'))
  const replyReferences = replyReferencesOf({
    inReplyTo: header(message.payload?.headers, 'In-Reply-To'),
    messageId: header(message.payload?.headers, 'Message-ID'),
    references: header(message.payload?.headers, 'References').trim().split(/\s+/).filter(Boolean),
  })
  return {
    attachments: collected.attachments,
    blockedRemoteContent: safeHtml.blockedRemoteContent,
    body,
    bodyFormat,
    cc: recipients(header(message.payload?.headers, 'Cc')),
    from: optionalHeader(header(message.payload?.headers, 'From')),
    ...(replyTo ? { replyTo } : {}),
    ...(replyReferences.length ? { replyReferences } : {}),
    id: message.id,
    inReplyTo: optionalHeader(normalizeMessageId(header(message.payload?.headers, 'In-Reply-To')) ?? ''),
    messageId: optionalHeader(normalizeMessageId(header(message.payload?.headers, 'Message-ID')) ?? ''),
    receivedAt: date(message.internalDate),
    arrivedAt: date(message.internalDate),
    subject: bounded(header(message.payload?.headers, 'Subject') || '(no subject)', MAX_HEADER_CHARS),
    threadId: typeof message.threadId === 'string' ? message.threadId : fallbackThreadId,
    to: recipients(header(message.payload?.headers, 'To')),
    providerSent: Array.isArray(message.labelIds) && message.labelIds.includes('SENT'),
    unread: Array.isArray(message.labelIds) && message.labelIds.includes('UNREAD'),
  }
}

const metadataThreadUrl = (threadId: string): string => {
  const headers = ['From', 'To', 'Cc', 'Subject'].map((name) => `metadataHeaders=${name}`).join('&')
  return `${GMAIL_API_BASE}/threads/${encodeURIComponent(threadId)}?format=metadata&${headers}`
}

const extractEmail = (raw: string): string => {
  const angled = /<([^>]+)>/.exec(raw)
  return (angled ? angled[1]! : raw).trim().toLowerCase()
}

const isSentOnlyInboxThread = (rawMessages: unknown[]): boolean => {
  const nonDraft = rawMessages
    .map((raw) => raw as Message)
    .filter((message) => !Array.isArray(message.labelIds) || !message.labelIds.includes('DRAFT'))
  if (nonDraft.length === 0) return false
  if (!nonDraft.every((message) => Array.isArray(message.labelIds) && message.labelIds.includes('SENT'))) {
    return false
  }
  return !nonDraft.some((message) => {
    const fromEmail = extractEmail(header(message.payload?.headers, 'From'))
    if (!fromEmail) return false
    const toAndCc = [
      ...recipients(header(message.payload?.headers, 'To')),
      ...recipients(header(message.payload?.headers, 'Cc')),
    ]
    return toAndCc.some((entry) => extractEmail(entry) === fromEmail)
  })
}

const hasAttachmentMetadata = (root: Part | undefined): boolean => {
  for (const part of gmailMimeParts(root)) {
    if (typeof part.filename === 'string' && part.filename.length > 0) return true
  }
  return false
}

const metadataSummary = (
  threadId: string,
  listedSnippet: unknown,
  rawMessages: unknown[],
): GmailMailThreadPage['items'][number] | null => {
  const messages = rawMessages.map((raw) => raw as Message)
  const newest = [...messages].sort((left, right) =>
    (date(left.internalDate) ?? '').localeCompare(date(right.internalDate) ?? '')).at(-1)
  if (!newest) return null
  const labelIds = [...new Set(messages.flatMap((message) => Array.isArray(message.labelIds)
    ? message.labelIds.filter((label): label is string => typeof label === 'string' && label.length <= 200)
    : []))]
  return {
    flagged: labelIds.includes('STARRED'),
    labelIds: labelIds.slice(0, 50),
    from: optionalHeader(header(newest.payload?.headers, 'From')),
    hasAttachments: messages.some((message) => hasAttachmentMetadata(message.payload)),
    id: threadId,
    messageCount: messages.length,
    receivedAt: date(newest.internalDate),
    snippet: buildSnippet(emailPlainText(typeof newest.snippet === 'string'
      ? newest.snippet
      : typeof listedSnippet === 'string' ? listedSnippet : '')),
    subject: bounded(header(newest.payload?.headers, 'Subject') || '(no subject)', MAX_HEADER_CHARS),
    unread: messages.some((message) => Array.isArray(message.labelIds) && message.labelIds.includes('UNREAD')),
  }
}

const mapBounded = async <T, R>(
  values: readonly T[],
  limit: number,
  work: (value: T) => Promise<R>,
): Promise<R[]> => {
  const output: R[] = new Array(values.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, values.length) }, async () => {
    while (next < values.length) {
      const index = next
      next += 1
      output[index] = await work(values[index]!)
    }
  })
  await Promise.all(workers)
  return output
}

/** The private Outbox poll matches local threads before reading any message metadata or bodies. */
export const listGmailInboxChanges = async (fetchImpl: FetchLike, accessToken: string) => {
  const params = encodeForm({ labelIds: 'INBOX', maxResults: '50', fields: 'threads(id,historyId)' })
  const { body } = await requestJson(fetchImpl, 'threads.list', `${GMAIL_API_BASE}/threads?${params}`, {
    ...providerInit(accessToken, undefined, GMAIL_EXTERNAL_LIST_MAX_BYTES),
    maxResponseBytes: GMAIL_EXTERNAL_LIST_MAX_BYTES,
  })
  const refs = (body as { threads?: { id?: unknown; historyId?: unknown }[] }).threads ?? []
  return refs.slice(0, 50).flatMap(({ id, historyId }) => typeof id === 'string' && id
    ? [{ id, historyId: typeof historyId === 'string' && historyId ? historyId : null }] : [])
}

/** Gmail-native thread paging. Cursors and estimates remain provider semantics. */
export const listGmailMailThreads = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: GmailMailSearchFilters & {
    cursor?: string
    pageSize: number
    sharedHistory?: boolean
    externalReader?: GmailExternalRead
  },
): Promise<GmailMailThreadPage> => {
  const external = input.externalReader
  const params: Record<string, string> = {
    maxResults: String(Math.min(Math.max(input.pageSize, 1), 100)),
  }
  const query = gmailMailSearchQuery(input, external ? 'external' : input.sharedHistory ? 'shared' : 'personal')
  if (query) params.q = query
  if (input.cursor) params.pageToken = input.cursor
  const labelId = gmailFolderLabelId(input.folder)
  if (labelId) params.labelIds = labelId
  // Only the owner's own view may open the bins; other corpora never include them.
  if (!external && !input.sharedHistory && (labelId === 'TRASH' || labelId === 'SPAM')) {
    params.includeSpamTrash = 'true'
  }
  const listedResponse = await requestJson(
    fetchImpl,
    'threads.list',
    `${GMAIL_API_BASE}/threads?${encodeForm(params)}`,
    providerInit(accessToken, external, GMAIL_EXTERNAL_LIST_MAX_BYTES),
  )
  const { body } = listedResponse
  const listed = body as {
    threads?: Array<{ id?: unknown; snippet?: unknown }>
    nextPageToken?: unknown
    resultSizeEstimate?: unknown
  }
  const refs = (listed.threads ?? []).filter((ref): ref is { id: string; snippet?: unknown } =>
    typeof ref?.id === 'string')
  const summaries = await mapBounded(refs, GMAIL_THREAD_METADATA_CONCURRENCY, async (ref) => {
    const response = await requestJson(
      fetchImpl,
      'threads.get.metadata',
      metadataThreadUrl(ref.id),
      providerInit(accessToken, external, GMAIL_EXTERNAL_METADATA_MAX_BYTES),
    )
    const messages = (response.body as { messages?: unknown[] }).messages ?? []
    if (labelId === 'INBOX' && !external && !input.sharedHistory && isSentOnlyInboxThread(messages)) {
      return null
    }
    // The listed snippet is Gmail's whole-thread view; a filtered corpus uses only its admitted messages.
    return input.sharedHistory || external
      ? metadataSummary(ref.id, undefined, admittedMessages(messages, input.sharedHistory === true, external))
      : metadataSummary(ref.id, ref.snippet, messages)
  })
  const items = summaries.filter((summary): summary is GmailMailThreadPage['items'][number] => Boolean(summary))
    .map((summary) => input.folder ? { ...summary, folder: input.folder } : summary)
  return {
    ...(typeof listed.nextPageToken === 'string' ? { nextCursor: listed.nextPageToken } : {}),
    ...(typeof listed.resultSizeEstimate === 'number' ? { estimate: listed.resultSizeEstimate } : {}),
    items,
  }
}

// A single, exact, previously sent RFC message ID. A second result or another page is ambiguous.
export const findGmailSentThreadId = async (fetchImpl: FetchLike, accessToken: string, rfcId: string) => {
  const id = rfcId.trim().replace(/^<|>$/g, '')
  if (!/^[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+$/.test(id)) return null
  const q = gmailMailSearchQuery({ query: `rfc822msgid:${id}` }, 'shared')
  if (!q) return null
  const params = encodeForm({ q, maxResults: '2', fields: 'threads(id),nextPageToken' })
  const { body } = await requestJson(fetchImpl, 'threads.list', `${GMAIL_API_BASE}/threads?${params}`, {
    headers: { authorization: `Bearer ${accessToken}` }, maxResponseBytes: GMAIL_EXTERNAL_LIST_MAX_BYTES,
  })
  const result = body as { threads?: { id?: unknown }[]; nextPageToken?: unknown }
  if (result.nextPageToken || result.threads?.length !== 1) return null
  const threadId = result.threads[0]?.id
  return typeof threadId === 'string' && threadId ? threadId : null
}

/** Lightweight thread ID lookup from a previously sent Gmail message ID. */
export const readGmailMessageThreadId = async (
  fetchImpl: FetchLike,
  accessToken: string,
  messageId: string,
): Promise<string | null> => {
  const response = await requestJson(
    fetchImpl,
    'messages.get.threadId',
    `${GMAIL_API_BASE}/messages/${encodeURIComponent(messageId)}?format=minimal&fields=threadId`,
    { headers: { authorization: `Bearer ${accessToken}` }, maxResponseBytes: GMAIL_EXTERNAL_METADATA_MAX_BYTES },
  )
  const threadId = (response.body as { threadId?: unknown }).threadId
  return typeof threadId === 'string' && threadId.length > 0 ? threadId : null
}

/** Full, sanitized messages for a single native Gmail thread. */
export const readGmailMailThread = async (
  fetchImpl: FetchLike,
  accessToken: string,
  threadId: string,
  sharedHistory = false,
  externalReader?: GmailExternalRead,
): Promise<GmailMailConversation> => {
  const response = await requestJson(
    fetchImpl,
    'threads.get',
    `${GMAIL_API_BASE}/threads/${encodeURIComponent(threadId)}?format=full`,
    providerInit(accessToken, externalReader, GMAIL_EXTERNAL_THREAD_MAX_BYTES),
  )
  const { body } = response
  const allMessages = (body as { messages?: unknown[] }).messages ?? []
  const rawMessages = admittedMessages(allMessages, sharedHistory, externalReader)
  const earlierMessagesMayExist = rawMessages.length > MAX_MESSAGES
  const normalized = rawMessages.slice(-MAX_MESSAGES)
    .flatMap((message) => {
      const normalized = toMessage(message, threadId)
      return normalized ? [normalized] : []
    })
    .sort((left, right) => (left.receivedAt ?? '').localeCompare(right.receivedAt ?? ''))
  // An external reader is shown no invitation, so nothing extra is fetched for it.
  const messages = externalReader ? normalized : await withGmailCalendarInvites(
    fetchImpl, accessToken, rawMessages, normalized, (message) => message.id,
  )
  return { earlierMessagesMayExist, id: threadId, messageCount: rawMessages.length, messages }
}
