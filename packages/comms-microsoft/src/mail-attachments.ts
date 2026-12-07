import type { MicrosoftGraphClient } from './client.js'
import {
  IMMUTABLE_MAIL_IDS, mailCount, mailPages, mailPathId, mailQuery, messagePath,
  type GraphMailAttachment, type GraphMailMessage,
} from './mail-graph.js'

export const MICROSOFT_MAIL_ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024
export const ATTACHMENT_SELECT = 'id,name,contentType,size,isInline'
const MAX_ATTACHMENTS = 100

export class MicrosoftMailAttachmentLimitError extends Error {
  constructor(readonly maxBytes = MICROSOFT_MAIL_ATTACHMENT_MAX_BYTES) {
    super('[comms-microsoft] Mail attachment exceeds ' + maxBytes + ' bytes')
    this.name = 'MicrosoftMailAttachmentLimitError'
  }
}

type GraphAttachmentRef = GraphMailAttachment & { id: string }

const sortedAttachments = (values: GraphMailAttachment[]): GraphAttachmentRef[] => {
  const byId = new Map(values.flatMap((value) => value.id ? [[value.id, { ...value, id: value.id }]] : []))
  return [...byId.values()].sort((left, right) => left.id < right.id ? -1 : left.id === right.id ? 0 : 1)
}

export const attachmentCollectionPath = (messageId: string): string => messagePath(messageId) + '/attachments'

const collectAttachments = async (
  client: MicrosoftGraphClient, accessToken: string, messageId: string, url: string,
  initial: GraphMailAttachment[] = [],
): Promise<GraphAttachmentRef[]> => {
  if (new URL(url).pathname !== new URL(attachmentCollectionPath(messageId)).pathname) {
    throw new Error('[comms-microsoft] Graph returned an invalid attachment continuation')
  }
  const attachments = [...initial]
  let more = false
  for await (const page of mailPages<GraphMailAttachment>(client, accessToken, url, 'attachments.list')) {
    attachments.push(...page.value ?? [])
    more = Boolean(page['@odata.nextLink'])
  }
  if (more) throw new Error('[comms-microsoft] Graph returned too many attachment pages')
  return sortedAttachments(attachments)
}

export const listGraphMailAttachments = (
  client: MicrosoftGraphClient, accessToken: string, messageId: string,
): Promise<GraphAttachmentRef[]> =>
  collectAttachments(client, accessToken, messageId,
    mailQuery(attachmentCollectionPath(messageId), { $select: ATTACHMENT_SELECT, $top: '100' }))

export const graphAttachmentsForMessage = async (
  client: MicrosoftGraphClient, accessToken: string, message: GraphMailMessage & { id: string },
): Promise<GraphAttachmentRef[]> => {
  const next = message['attachments@odata.nextLink']
  if (next) return collectAttachments(client, accessToken, message.id, next, message.attachments)
  if (!message.attachments && message.hasAttachments) return listGraphMailAttachments(client, accessToken, message.id)
  return sortedAttachments(message.attachments ?? [])
}

const dataPath = (messageId: string, attachmentId: string): string =>
  attachmentCollectionPath(messageId) + '/' + mailPathId(attachmentId)

const decodeAttachment = (base64: string, maxBytes: number): Buffer => {
  if (base64.length > Math.ceil(maxBytes / 3) * 4) throw new MicrosoftMailAttachmentLimitError(maxBytes)
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
  const length = Math.floor((base64.length - padding) * 3 / 4)
  if (length > maxBytes) throw new MicrosoftMailAttachmentLimitError(maxBytes)
  if (base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
    throw new Error('[comms-microsoft] Graph returned invalid attachment content')
  }
  return Buffer.from(base64, 'base64')
}

export const graphAttachmentContent = async (
  client: MicrosoftGraphClient, accessToken: string, messageId: string, attachment: GraphAttachmentRef,
  maxBytes = MICROSOFT_MAIL_ATTACHMENT_MAX_BYTES,
): Promise<Buffer> => {
  if (mailCount(attachment.size) > maxBytes) throw new MicrosoftMailAttachmentLimitError(maxBytes)
  if (typeof attachment.contentBytes === 'string') return decodeAttachment(attachment.contentBytes, maxBytes)
  const path = dataPath(messageId, attachment.id)
  const bytes = await client.mailAttachmentBytes(accessToken, path + '/$value', maxBytes)
  if (bytes) {
    if (bytes.byteLength > maxBytes) throw new MicrosoftMailAttachmentLimitError(maxBytes)
    return Buffer.from(bytes)
  }
  const detail = await client.mailRequest<GraphMailAttachment>(accessToken, 'attachments.get', path,
    { headers: { Prefer: IMMUTABLE_MAIL_IDS } })
  if (mailCount(detail.size) > maxBytes) throw new MicrosoftMailAttachmentLimitError(maxBytes)
  if (typeof detail.contentBytes !== 'string') throw new Error('[comms-microsoft] Graph returned no attachment content')
  return decodeAttachment(detail.contentBytes, maxBytes)
}

export const graphAttachmentContentId = async (
  client: MicrosoftGraphClient, accessToken: string, messageId: string, attachment: GraphAttachmentRef,
): Promise<string | undefined> => {
  if (!attachment.isInline || attachment.contentId) return attachment.contentId
  const detail = await client.mailRequest<GraphMailAttachment | undefined>(
    accessToken, 'attachments.inlineMetadata',
    mailQuery(dataPath(messageId, attachment.id), { $select: 'id,contentId' }),
    { headers: { Prefer: IMMUTABLE_MAIL_IDS }, notFoundOk: true },
  )
  return detail?.contentId
}

export type MicrosoftMailAttachment = {
  index: number
  filename: string
  contentType: string
  mimeType: string
  sizeBytes: number
  partId?: string
  inline: boolean
  contentId?: string
  downloadPath: string
}

export const graphAttachmentMetadata = (attachment: GraphMailAttachment) => ({
  filename: (attachment.name || 'attachment').slice(0, 500),
  contentType: (attachment.contentType || 'application/octet-stream').slice(0, 200),
  sizeBytes: mailCount(attachment.size),
})

export const readMicrosoftAttachment = async (
  client: MicrosoftGraphClient, accessToken: string, input: { messageId: string; attachmentIndex: number },
): Promise<{ filename: string; contentType: string; content: Buffer }> => {
  const { attachmentIndex } = input
  if (!Number.isInteger(attachmentIndex) || attachmentIndex < 0 || attachmentIndex >= MAX_ATTACHMENTS) {
    throw new Error('[comms-microsoft] Invalid mail attachment index')
  }
  const attachment = (await listGraphMailAttachments(client, accessToken, input.messageId))[attachmentIndex]
  if (!attachment) throw new Error('[comms-microsoft] Mail attachment not found')
  const { filename, contentType } = graphAttachmentMetadata(attachment)
  const content = await graphAttachmentContent(client, accessToken, input.messageId, attachment)
  return { filename, contentType, content }
}
