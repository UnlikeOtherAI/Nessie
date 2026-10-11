import type { MetaCallContext, MetaProvider } from './client.js'
import { MetaGraphError } from './errors.js'
import { graphId, graphRequest } from './graph-request.js'
import { arrayOf, isRecord, stringOf } from './json.js'

/*
 * Files in Facebook and Instagram conversations
 * (docs/standards/clients-meta-channels.md → "Receiving", "Sending"): where a
 * stored message's files download from now, and a person's file uploaded to
 * the Page and sent to the customer as a message of its own.
 */

/** What a Send API attachment is: Meta's four file types. */
export type MetaAttachmentType = 'image' | 'video' | 'audio' | 'file'

/** One file of a message, as Meta lists it now: its download URL, type and name. */
export type MetaMessageFile = { url: string | null; mimeType: string | null; name: string | null }

const UPLOAD_TIMEOUT_MS = 120_000

/** A message id is Meta's opaque token; anything that could change the request path is refused. */
const messageNodeId = (value: string): string => {
  if (!/^[A-Za-z0-9_\-.=:]{1,500}$/.test(value)) throw new MetaGraphError({ code: 'PROVIDER_REJECTED' })
  return encodeURIComponent(value)
}

const httpsUrl = (value: unknown): string | null => {
  const url = stringOf(value)
  return url && url.startsWith('https://') ? url : null
}

const fileOf = (attachment: unknown): MetaMessageFile => {
  if (!isRecord(attachment)) return { url: null, mimeType: null, name: null }
  const image = isRecord(attachment.image_data) ? httpsUrl(attachment.image_data.url) : null
  const video = isRecord(attachment.video_data) ? httpsUrl(attachment.video_data.url) : null
  return {
    url: image ?? video ?? httpsUrl(attachment.file_url),
    mimeType: stringOf(attachment.mime_type),
    name: stringOf(attachment.name),
  }
}

/**
 * A stored message's files, read again by the message's id: a history import
 * carries no download URLs, and a webhook's URLs expire, so a retry asks
 * Meta where the files are now. In the order Meta lists them, which is the
 * order the webhook delivered them in.
 */
export const messageAttachments = async (
  { config, fetchImpl }: MetaCallContext,
  input: { messageId: string; pageToken: string },
): Promise<MetaMessageFile[]> => {
  const body = await graphRequest(fetchImpl, config.graphVersion, {
    method: 'GET',
    path: `/${messageNodeId(input.messageId)}`,
    query: { fields: 'attachments{mime_type,name,file_url,image_data,video_data}' },
    token: input.pageToken,
  })
  const attachments = isRecord(body) && isRecord(body.attachments) ? arrayOf(body.attachments.data) : []
  return attachments.map(fileOf)
}

/**
 * Upload one file to the Page for a later send (`message_attachments`). It
 * sends nothing to anyone, so any failure here is definite: no message left.
 */
export const uploadAttachment = async (
  { config, fetchImpl }: MetaCallContext,
  input: {
    pageId: string; pageToken: string; type: MetaAttachmentType
    filename: string; mimeType: string; bytes: Uint8Array
  },
): Promise<{ attachmentId: string }> => {
  const form = new FormData()
  form.set('message', JSON.stringify({ attachment: { type: input.type, payload: { is_reusable: false } } }))
  form.set('filedata', new Blob([input.bytes], { type: input.mimeType }), input.filename)
  let body: unknown
  try {
    body = await graphRequest(fetchImpl, config.graphVersion, {
      method: 'POST',
      path: `/${graphId(input.pageId)}/message_attachments`,
      token: input.pageToken,
      multipart: form,
      timeoutMs: UPLOAD_TIMEOUT_MS,
    })
  } catch (error) {
    // An upload that may have landed still sent nothing to the customer.
    if (error instanceof MetaGraphError && error.uncertain) throw new MetaGraphError({ code: 'PROVIDER_REJECTED' })
    throw error
  }
  const attachmentId = isRecord(body) ? stringOf(body.attachment_id) : null
  if (!attachmentId) throw new MetaGraphError({ code: 'PROVIDER_REJECTED' })
  return { attachmentId }
}

/**
 * Send an uploaded file as a message of its own. Like `sendText`: the Human
 * Agent tag when the 7-day window is in use, and the send key as Messenger
 * metadata so its echo is recognised as Nessie's.
 */
export const sendAttachment = async (
  { config, fetchImpl }: MetaCallContext,
  input: {
    provider: MetaProvider; pageId: string; pageToken: string; customerId: string
    type: MetaAttachmentType; attachmentId: string; humanAgent: boolean; metadata: string
  },
): Promise<{ messageId: string }> => {
  const body = await graphRequest(fetchImpl, config.graphVersion, {
    method: 'POST',
    path: `/${graphId(input.pageId)}/messages`,
    token: input.pageToken,
    json: {
      recipient: { id: graphId(input.customerId) },
      messaging_type: input.humanAgent ? 'MESSAGE_TAG' : 'RESPONSE',
      ...(input.humanAgent ? { tag: 'HUMAN_AGENT' } : {}),
      message: {
        attachment: { type: input.type, payload: { attachment_id: input.attachmentId } },
        ...(input.provider === 'facebook' ? { metadata: input.metadata } : {}),
      },
    },
  })
  const messageId = isRecord(body) ? stringOf(body.message_id) : null
  if (!messageId) throw new MetaGraphError({ code: 'DELIVERY_UNKNOWN', httpStatus: 200 })
  return { messageId }
}
