import { attachmentFingerprint, captureDraftAttachments, draftMimeParts } from './draft-attachments.js'
import { requestJson, GMAIL_API_BASE, type FetchLike } from '../http.js'
import {
  buildRawMessage, type OutboundAttachment, type OutboundInlineImage, type OutboundMessage,
} from './mime-build.js'
import {
  decodeGmailBody,
  GmailReadLimitError,
} from './read-budget.js'

/**
 * Gmail draft operations.
 *
 * Scope note that decides the whole tool surface: `users.drafts.create` and
 * `users.drafts.send` accept `gmail.compose` or `gmail.modify` — NOT
 * `gmail.send`. A send-only grant can call `users.messages.send` and nothing
 * here. The capability catalog encodes that; these functions assume the caller
 * already proved the right scope at the credential chokepoint.
 */

export type GmailDraftRef = {
  id: string
  messageId: string
  threadId?: string
}

/** A validated Gmail request body, built before a durable mutation claim. */
export type PreparedGmailDraft = {
  raw: string
  threadId?: string
}

/**
 * MIME construction is pure and must happen before a caller marks a provider
 * write as ambiguous. A local invalid address or header never reaches Gmail.
 */
export const prepareGmailDraft = (
  message: OutboundMessage,
  threadId?: string,
): PreparedGmailDraft => ({ raw: buildRawMessage(message), ...(threadId ? { threadId } : {}) })

const bearer = (accessToken: string): Record<string, string> => ({
  authorization: `Bearer ${accessToken}`,
  'content-type': 'application/json',
})

const readDraftRef = (body: unknown): GmailDraftRef => {
  const draft = body as {
    id?: unknown
    message?: { id?: unknown; threadId?: unknown }
  }
  if (typeof draft?.id !== 'string' || typeof draft.message?.id !== 'string') {
    throw new Error('[comms-google] Gmail returned a draft with no id')
  }
  return {
    id: draft.id,
    // Gmail issues a NEW message id on every draft update. It is a useful
    // corroborating signal that a draft changed, but never the authority —
    // the content fingerprint is.
    messageId: draft.message.id,
    ...(typeof draft.message.threadId === 'string'
      ? { threadId: draft.message.threadId }
      : {}),
  }
}

export const createGmailDraft = async (
  fetchImpl: FetchLike,
  accessToken: string,
  message: OutboundMessage,
  threadId?: string,
): Promise<GmailDraftRef> => {
  return createPreparedGmailDraft(fetchImpl, accessToken, prepareGmailDraft(message, threadId))
}

export const createPreparedGmailDraft = async (
  fetchImpl: FetchLike,
  accessToken: string,
  draft: PreparedGmailDraft,
): Promise<GmailDraftRef> => {
  const { body } = await requestJson(
    fetchImpl,
    'drafts.create',
    `${GMAIL_API_BASE}/drafts`,
    {
      method: 'POST',
      headers: bearer(accessToken),
      body: JSON.stringify({
        message: {
          raw: draft.raw,
          ...(draft.threadId ? { threadId: draft.threadId } : {}),
        },
      }),
    },
  )
  return readDraftRef(body)
}

export const updateGmailDraft = async (
  fetchImpl: FetchLike,
  accessToken: string,
  draftId: string,
  message: OutboundMessage,
  threadId?: string,
): Promise<GmailDraftRef> => {
  return updatePreparedGmailDraft(
    fetchImpl, accessToken, draftId, prepareGmailDraft(message, threadId),
  )
}

export const updatePreparedGmailDraft = async (
  fetchImpl: FetchLike,
  accessToken: string,
  draftId: string,
  draft: PreparedGmailDraft,
): Promise<GmailDraftRef> => {
  const { body } = await requestJson(
    fetchImpl,
    'drafts.update',
    `${GMAIL_API_BASE}/drafts/${encodeURIComponent(draftId)}`,
    {
      method: 'PUT',
      headers: bearer(accessToken),
      body: JSON.stringify({
        message: {
          raw: draft.raw,
          ...(draft.threadId ? { threadId: draft.threadId } : {}),
        },
      }),
    },
  )
  return readDraftRef(body)
}

/** The stored draft, parsed back into the shape the card renders. */
export type GmailDraftContent = {
  id: string
  messageId: string
  threadId?: string
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  body: string
  hasPlainTextBody: boolean
  editable: boolean
  unsupportedReason: 'attachments' | 'non_plain_content' | null
  inReplyTo?: string
  references: string[]
  attachments: { filename: string; mimeType: string; sizeBytes: number; fingerprint?: string }[]
  /** Internal send snapshot. API presenters never serialize these bytes. */
  attachmentContents?: OutboundAttachment[]
  /** The stored HTML alternative. Such a draft stays non-editable as plain text. */
  html?: string
  /** The pictures that HTML shows by `cid:`; they are not listed as attachments. */
  inlineImages?: OutboundInlineImage[]
}

const headerValue = (
  headers: { name?: unknown; value?: unknown }[],
  name: string,
): string => {
  const match = headers.find(
    (header) =>
      typeof header?.name === 'string'
      && header.name.toLowerCase() === name.toLowerCase(),
  )
  return typeof match?.value === 'string' ? match.value : ''
}

const splitAddressList = (value: string): string[] => {
  const addresses = value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
  return addresses
}

const splitMessageIds = (value: string, single = false): string[] => {
  const messageIds = value.trim().split(/\s+/).filter((entry) => entry.length > 0)
  if (
    single && messageIds.length > 1
  ) throw new GmailReadLimitError('structure')
  return messageIds
}

type GmailPart = {
  mimeType?: unknown
  filename?: unknown
  body?: { data?: unknown; size?: unknown }
  parts?: GmailPart[]
  headers?: { name?: unknown; value?: unknown }[]
}

/** A file part the HTML shows in place: inline disposition and a Content-ID. */
const inlineContentId = (part: GmailPart): string | null => {
  const headers = part.headers ?? []
  if (!/^\s*inline\b/i.test(headerValue(headers, 'Content-Disposition'))) return null
  return headerValue(headers, 'Content-ID').trim().replace(/^<|>$/g, '') || null
}

const htmlBodyOf = (root: GmailPart | undefined): string | undefined => {
  for (const part of draftMimeParts(root)) {
    if (part.mimeType === 'text/html' && !part.filename && typeof part.body?.data === 'string') {
      return decodeGmailBody(part.body.data)
    }
  }
  return undefined
}

const collectBodyAndAttachments = (
  root: GmailPart | undefined,
  into: {
    body: string
    attachments: GmailDraftContent['attachments']
    hasPlainTextBody: boolean
    hasUnsupportedContent: boolean
  },
): void => {
  for (const part of draftMimeParts(root)) {
    const filename = typeof part.filename === 'string' ? part.filename : ''
    const mimeType = typeof part.mimeType === 'string' ? part.mimeType : ''
    if (filename.length > 0) {
      into.attachments.push({
        filename,
        mimeType,
        sizeBytes: typeof part.body?.size === 'number' ? part.body.size : 0,
      })
      continue
    }
    if (mimeType === 'text/plain' && typeof part.body?.data === 'string') {
      into.hasPlainTextBody = true
      if (into.body.length === 0) {
        into.body = decodeGmailBody(part.body.data)
      }
      continue
    }
    const children = Array.isArray(part.parts) ? part.parts : []
    if (children.length === 0 && (typeof part.body?.data === 'string' || mimeType.length > 0)) {
      into.hasUnsupportedContent = true
    }
  }
}

export const getGmailDraft = async (
  fetchImpl: FetchLike,
  accessToken: string,
  draftId: string,
): Promise<GmailDraftContent> => {
  const response = await requestJson(
    fetchImpl,
    'drafts.get',
    `${GMAIL_API_BASE}/drafts/${encodeURIComponent(draftId)}?format=full`,
    {
      headers: { authorization: `Bearer ${accessToken}` },
    },
  )
  const { body } = response
  const draft = body as {
    id?: unknown
    message?: {
      id?: unknown
      threadId?: unknown
      payload?: GmailPart & { headers?: { name?: unknown; value?: unknown }[] }
    }
  }
  if (typeof draft?.id !== 'string' || typeof draft.message?.id !== 'string') {
    throw new Error('[comms-google] Gmail returned a draft with no id')
  }
  const payload = draft.message.payload
  const headers = payload?.headers ?? []
  const collected = {
    body: '', attachments: [] as GmailDraftContent['attachments'], hasPlainTextBody: false, hasUnsupportedContent: false,
  }
  collectBodyAndAttachments(payload, collected)
  const inReplyTo = splitMessageIds(headerValue(headers, 'In-Reply-To'), true)
  const references = splitMessageIds(headerValue(headers, 'References'))
  const captured = await captureDraftAttachments(fetchImpl, accessToken, draft.message.id, draft.id, payload)
  const html = htmlBodyOf(payload)
  // Captured files are in the same order as the payload's named parts.
  const fileParts = [...draftMimeParts(payload)].filter((part) => typeof part.filename === 'string' && part.filename)
  const contentIds = captured.map((_, index) => html ? inlineContentId(fileParts[index] as GmailPart) : null)
  const attachmentContents = captured.filter((_, index) => !contentIds[index])
  const inlineImages = captured.flatMap((file, index) => contentIds[index]
    ? [{ cid: contentIds[index], contentType: file.mimeType, content: file.content, filename: file.filename }]
    : [])

  return {
    id: draft.id,
    messageId: draft.message.id,
    ...(typeof draft.message.threadId === 'string'
      ? { threadId: draft.message.threadId }
      : {}),
    to: splitAddressList(headerValue(headers, 'To')),
    cc: splitAddressList(headerValue(headers, 'Cc')),
    bcc: splitAddressList(headerValue(headers, 'Bcc')),
    subject: headerValue(headers, 'Subject'),
    body: collected.body,
    hasPlainTextBody: collected.hasPlainTextBody,
    editable: collected.hasPlainTextBody && !collected.hasUnsupportedContent,
    unsupportedReason: collected.hasPlainTextBody && !collected.hasUnsupportedContent ? null : 'non_plain_content',
    ...(inReplyTo[0] ? { inReplyTo: inReplyTo[0] } : {}),
    references,
    ...(html === undefined ? {} : { html }),
    ...(inlineImages.length ? { inlineImages } : {}),
    attachments: attachmentContents.map((file) => ({ filename: file.filename, mimeType: file.mimeType,
      sizeBytes: file.content.length, fingerprint: attachmentFingerprint(file) })),
    attachmentContents,
  }
}

export const deleteGmailDraft = async (
  fetchImpl: FetchLike,
  accessToken: string,
  draftId: string,
): Promise<void> => {
  await requestJson(
    fetchImpl,
    'drafts.delete',
    `${GMAIL_API_BASE}/drafts/${encodeURIComponent(draftId)}`,
    { method: 'DELETE', headers: { authorization: `Bearer ${accessToken}` } },
  )
}

/** Send an existing draft. Returns the sent message id. */
export const sendGmailDraft = async (
  fetchImpl: FetchLike,
  accessToken: string,
  draftId: string,
): Promise<{ messageId: string; threadId?: string }> => {
  const { body } = await requestJson(
    fetchImpl,
    'drafts.send',
    `${GMAIL_API_BASE}/drafts/send`,
    {
      method: 'POST',
      headers: bearer(accessToken),
      body: JSON.stringify({ id: draftId }),
    },
  )
  const sent = body as { id?: unknown; threadId?: unknown }
  if (typeof sent?.id !== 'string') {
    throw new Error('[comms-google] Gmail returned no sent message id')
  }
  return {
    messageId: sent.id,
    ...(typeof sent.threadId === 'string' ? { threadId: sent.threadId } : {}),
  }
}

/**
 * Send directly, without a draft. This is the only send `gmail.send` can do,
 * and it is deliberately a separate function from the draft path so a
 * send-only grant cannot accidentally travel through draft code.
 */
export const sendGmailMessage = async (
  fetchImpl: FetchLike,
  accessToken: string,
  message: OutboundMessage,
  threadId?: string,
): Promise<{ messageId: string; threadId?: string }> => {
  return sendPreparedGmailMessage(fetchImpl, accessToken, { raw: buildRawMessage(message),
    ...(threadId ? { threadId } : {}) })
}

/** A server-generated MIME message can be shared by the SMTP and Gmail Clients transports. */
export const sendPreparedGmailMessage = async (
  fetchImpl: FetchLike, accessToken: string, prepared: PreparedGmailDraft,
): Promise<{ messageId: string; threadId?: string }> => {
  const { body } = await requestJson(
    fetchImpl,
    'messages.send',
    `${GMAIL_API_BASE}/messages/send`,
    {
      method: 'POST',
      headers: bearer(accessToken),
      body: JSON.stringify(prepared),
    },
  )
  const sent = body as { id?: unknown; threadId?: unknown }
  if (typeof sent?.id !== 'string') {
    throw new Error('[comms-google] Gmail returned no sent message id')
  }
  return {
    messageId: sent.id,
    ...(typeof sent.threadId === 'string' ? { threadId: sent.threadId } : {}),
  }
}
