import { createHash } from 'node:crypto'
import type { MicrosoftGraphClient } from './client.js'
import {
  MICROSOFT_MAIL_ATTACHMENT_MAX_BYTES, MicrosoftMailAttachmentLimitError,
  attachmentCollectionPath, listGraphMailAttachments,
} from './mail-attachments.js'
import {
  conversationFilter, filterString, IMMUTABLE_MAIL_IDS, MAIL_FOLDERS, MAIL_MESSAGES, mailPages,
  mailPathId, mailQuery, messagePath, newestFirst, type GraphMailMessage,
} from './mail-graph.js'

export type MicrosoftMailOutboundAttachment = {
  filename: string
  mimeType: string
  content: Buffer
  inline?: boolean
  isInline?: boolean
  contentId?: string
}

export type MicrosoftMailComposeInput = {
  to: readonly string[]
  cc?: readonly string[]
  bcc?: readonly string[]
  subject: string
  body: string
  bodyFormat?: 'plain' | 'rich' | 'text' | 'html'
  format?: 'plain' | 'rich'
  inReplyTo?: string
  providerThreadId?: string
  replyAll?: boolean
  attachments?: readonly MicrosoftMailOutboundAttachment[]
}

export type MicrosoftMailDraftRef = { id: string; messageId: string; threadId: string }
export type MicrosoftMailSentRef = { providerMessageId: string; providerThreadId: string }

const INLINE_PAYLOAD_MAX = 3 * 1024 * 1024
const UPLOAD_CHUNK_BYTES = 1_280 * 1024
const IMMUTABLE_HEADERS = { Prefer: IMMUTABLE_MAIL_IDS }

const normalizedAddresses = (addresses: readonly string[] = []): string[] =>
  [...new Set(addresses.map((address) => address.trim().toLowerCase()))].sort()

const normalizedReply = (value?: string): string => value?.trim().replace(/^<|>$/g, '') ?? ''
const isInline = (file: MicrosoftMailOutboundAttachment): boolean =>
  file.isInline ?? file.inline ?? Boolean(file.contentId)
const contentId = (file: MicrosoftMailOutboundAttachment): string =>
  file.contentId?.trim().replace(/^<|>$/g, '') ?? ''
const richBody = (message: MicrosoftMailComposeInput): boolean =>
  ['rich', 'html'].includes(message.bodyFormat ?? message.format ?? '')

const validateCompose = (input: MicrosoftMailComposeInput): void => {
  for (const field of [input.subject, input.inReplyTo ?? '', ...input.to, ...input.cc ?? [], ...input.bcc ?? []]) {
    if (/[\r\n]/.test(field)) throw new Error('[comms-microsoft] A mail header contains a line break')
  }
  let total = 0
  for (const file of input.attachments ?? []) {
    total += file.content.length
    if (total > MICROSOFT_MAIL_ATTACHMENT_MAX_BYTES) throw new MicrosoftMailAttachmentLimitError()
    if (!file.filename || !file.mimeType || /[\r\n]/.test(file.filename + file.mimeType + (file.contentId ?? ''))
      || (isInline(file) && !/^[^\s<>"']+$/.test(contentId(file)))) {
      throw new Error('[comms-microsoft] Invalid outbound attachment metadata')
    }
  }
}

export const canonicalMicrosoftDraftFingerprint = (message: MicrosoftMailComposeInput): string => {
  const attachments = (message.attachments ?? []).map((file) => JSON.stringify({
    name: file.filename,
    type: file.mimeType.toLowerCase(),
    inline: isInline(file),
    contentId: contentId(file),
    digest: createHash('sha256').update(file.content).digest('hex'),
  })).sort()
  return createHash('sha256').update(JSON.stringify({
    to: normalizedAddresses(message.to),
    cc: normalizedAddresses(message.cc),
    bcc: normalizedAddresses(message.bcc),
    subject: message.subject,
    contentType: richBody(message) ? 'HTML' : 'Text',
    body: message.body,
    inReplyTo: normalizedReply(message.inReplyTo),
    threadId: message.providerThreadId ?? '',
    replyAll: message.replyAll === true,
    attachments,
  })).digest('hex')
}

const graphRecipients = (addresses: readonly string[] = []) =>
  normalizedAddresses(addresses).map((address) => ({ emailAddress: { address } }))

const graphDraftBody = (message: MicrosoftMailComposeInput) => ({
  subject: message.subject,
  body: { contentType: richBody(message) ? 'HTML' : 'Text', content: message.body },
  toRecipients: graphRecipients(message.to),
  ccRecipients: graphRecipients(message.cc),
  bccRecipients: graphRecipients(message.bcc),
})

const draftRef = (draft: GraphMailMessage, expectedThread?: string): MicrosoftMailDraftRef => {
  if (!draft.id || !draft.conversationId) {
    throw new Error('[comms-microsoft] Graph returned an incomplete draft identity')
  }
  if (expectedThread && draft.conversationId !== expectedThread) {
    throw new Error('[comms-microsoft] Graph returned a draft from a different conversation')
  }
  return { id: draft.id, messageId: draft.id, threadId: draft.conversationId }
}

const replyTarget = async (
  client: MicrosoftGraphClient, accessToken: string, input: MicrosoftMailComposeInput,
): Promise<string | undefined> => {
  const threadId = input.providerThreadId
  const reply = normalizedReply(input.inReplyTo)
  const rfcId = reply.includes('@')
  if (reply && !rfcId && !threadId) return reply
  if (reply && !rfcId) {
    const original = await client.mailRequest<GraphMailMessage>(accessToken, 'messages.replyTarget',
      mailQuery(messagePath(reply), { $select: 'id,conversationId,isDraft' }), { headers: IMMUTABLE_HEADERS })
    if (original.conversationId === threadId && original.id && !original.isDraft) return original.id
    throw new Error('[comms-microsoft] Outlook reply target is outside the selected conversation')
  }
  if (!reply && !threadId) return undefined
  const filters = ['isDraft eq false']
  if (threadId) filters.push(conversationFilter(threadId))
  if (rfcId) filters.push('internetMessageId eq ' + filterString('<' + reply + '>'))
  const url = mailQuery(MAIL_MESSAGES, {
    $filter: filters.join(' and '),
    $select: 'id,conversationId,internetMessageId,isDraft,receivedDateTime,sentDateTime',
    $top: '100',
  })
  const messages: GraphMailMessage[] = []
  for await (const page of mailPages<GraphMailMessage>(client, accessToken, url, 'messages.replyTarget')) {
    messages.push(...(page.value ?? []).filter((message) =>
      message.id && !message.isDraft && (!threadId || threadId === message.conversationId)
      && (!rfcId || normalizedReply(message.internetMessageId) === reply)))
  }
  const original = messages.sort(newestFirst)[0]
  if (!original?.id) throw new Error('[comms-microsoft] Outlook reply target was not found')
  return original.id
}

const attachFile = async (
  client: MicrosoftGraphClient, accessToken: string, draftId: string, file: MicrosoftMailOutboundAttachment,
): Promise<void> => {
  const attachments = attachmentCollectionPath(draftId)
  const cid = contentId(file)
  const metadata = {
    name: file.filename,
    contentType: file.mimeType,
    isInline: isInline(file),
    ...(cid ? { contentId: cid } : {}),
  }
  if (file.content.length <= INLINE_PAYLOAD_MAX) {
    await client.mailRequest(accessToken, 'attachments.create', attachments, {
      method: 'POST', headers: IMMUTABLE_HEADERS,
      body: {
        '@odata.type': '#microsoft.graph.fileAttachment', ...metadata, contentBytes: file.content.toString('base64'),
      },
    })
    return
  }
  const session = await client.mailRequest<{ uploadUrl?: string }>(accessToken, 'attachments.createUploadSession',
    attachments + '/createUploadSession', {
      method: 'POST', headers: IMMUTABLE_HEADERS,
      body: { AttachmentItem: { ...metadata, attachmentType: 'file', size: file.content.length } },
    })
  if (!session.uploadUrl) throw new Error('[comms-microsoft] Graph returned no attachment upload URL')
  for (let offset = 0; offset < file.content.length; offset += UPLOAD_CHUNK_BYTES) {
    await client.uploadMailAttachmentRange(
      session.uploadUrl, file.content.subarray(offset, offset + UPLOAD_CHUNK_BYTES), offset, file.content.length,
    )
  }
}

export const createMicrosoftDraft = async (
  client: MicrosoftGraphClient, accessToken: string, input: MicrosoftMailComposeInput,
): Promise<MicrosoftMailDraftRef> => {
  validateCompose(input)
  const original = await replyTarget(client, accessToken, input)
  const created = await client.mailRequest<GraphMailMessage>(accessToken, 'drafts.create',
    original ? messagePath(original) + (input.replyAll ? '/createReplyAll' : '/createReply') : MAIL_MESSAGES, {
      method: 'POST', headers: IMMUTABLE_HEADERS,
      body: original ? undefined : graphDraftBody(input),
    })
  try {
    const draft = draftRef(created, input.providerThreadId)
    if (original) {
      await client.mailRequest(accessToken, 'drafts.updateReply', messagePath(draft.id), {
        method: 'PATCH', headers: IMMUTABLE_HEADERS, body: graphDraftBody(input),
      })
    }
    for (const file of input.attachments ?? []) await attachFile(client, accessToken, draft.id, file)
    return draft
  } catch (error) {
    if (created.id) await deleteMicrosoftDraft(client, accessToken, created.id).catch(() => undefined)
    throw error
  }
}

const draftPath = (id: string): string => MAIL_FOLDERS + '/drafts/messages/' + mailPathId(id)

export const updateMicrosoftDraft = async (
  client: MicrosoftGraphClient, accessToken: string, draftId: string, input: MicrosoftMailComposeInput,
): Promise<MicrosoftMailDraftRef> => {
  validateCompose(input)
  const path = draftPath(draftId)
  const existing = await client.mailRequest<GraphMailMessage>(accessToken, 'drafts.get',
    mailQuery(path, { $select: 'id,conversationId,isDraft' }), { headers: IMMUTABLE_HEADERS })
  if (!existing.isDraft) throw new Error('[comms-microsoft] Outlook message is no longer a draft')
  const draft = draftRef(existing, input.providerThreadId)
  const replace = input.attachments !== undefined
  const previous = replace ? await listGraphMailAttachments(client, accessToken, draft.id) : []
  // Upload before removing the earlier attachments. A failed upload leaves
  // the user's prior files available when the draft is reopened.
  for (const file of input.attachments ?? []) await attachFile(client, accessToken, draft.id, file)
  await client.mailRequest(accessToken, 'drafts.update', path, {
    method: 'PATCH', headers: IMMUTABLE_HEADERS, body: graphDraftBody(input),
  })
  for (const file of previous) {
    await client.mailRequest(accessToken, 'attachments.delete',
      attachmentCollectionPath(draft.id) + '/' + mailPathId(file.id), {
        method: 'DELETE', headers: IMMUTABLE_HEADERS, notFoundOk: true,
      })
  }
  return draft
}

export const deleteMicrosoftDraft = async (
  client: MicrosoftGraphClient, accessToken: string, draftId: string,
): Promise<void> => {
  await client.mailRequest(accessToken, 'drafts.delete', draftPath(draftId), {
    method: 'DELETE', headers: IMMUTABLE_HEADERS, notFoundOk: true,
  })
}

export const sendMicrosoftDraft = async (
  client: MicrosoftGraphClient, accessToken: string, draftId: string,
): Promise<void> => {
  await client.mailRequest(accessToken, 'drafts.send', messagePath(draftId) + '/send', {
    method: 'POST', headers: IMMUTABLE_HEADERS,
  })
}

export const sendMicrosoftMail = async (
  client: MicrosoftGraphClient, accessToken: string, input: MicrosoftMailComposeInput,
): Promise<MicrosoftMailSentRef> => {
  const draft = await createMicrosoftDraft(client, accessToken, input)
  // A failed response can follow an accepted send. Leave the draft in place.
  await sendMicrosoftDraft(client, accessToken, draft.id)
  return { providerMessageId: draft.messageId, providerThreadId: draft.threadId }
}
