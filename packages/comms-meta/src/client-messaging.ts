import type { CommsAttachmentKind } from '@nessie/schemas'

import type { MetaCallContext, MetaHistoryConversation, MetaProvider } from './client.js'
import { MetaGraphError } from './errors.js'
import { graphId, graphRequest } from './graph-request.js'
import { arrayOf, instantOf, isRecord, stringOf } from './json.js'
import type { MetaInboundEvent } from './webhook.js'

const rejected = () => new MetaGraphError({ code: 'PROVIDER_REJECTED' })

const requireSuccess = (body: unknown): void => {
  if (!isRecord(body) || body.success !== true) throw rejected()
}

/**
 * Webhook deliveries for this Page: its messages, the echoes of what it sends,
 * the customer's delivery and read receipts, and its `feed`, where public
 * comments arrive. Instagram's messages, seen receipts and comments are an
 * app-level subscription on the `instagram` object, set in the app.
 */
export const META_PAGE_SUBSCRIBED_FIELDS = [
  'messages', 'message_echoes', 'message_deliveries', 'message_reads', 'feed',
] as const

export const subscribePage = async (
  { config, fetchImpl }: MetaCallContext,
  input: { pageId: string; pageToken: string },
): Promise<void> => {
  requireSuccess(await graphRequest(fetchImpl, config.graphVersion, {
    method: 'POST',
    path: `/${graphId(input.pageId)}/subscribed_apps`,
    query: { subscribed_fields: META_PAGE_SUBSCRIBED_FIELDS.join(',') },
    token: input.pageToken,
  }))
}

export const unsubscribePage = async (
  { config, fetchImpl }: MetaCallContext,
  input: { pageId: string; pageToken: string },
): Promise<void> => {
  requireSuccess(await graphRequest(fetchImpl, config.graphVersion, {
    method: 'DELETE',
    path: `/${graphId(input.pageId)}/subscribed_apps`,
    token: input.pageToken,
  }))
}

/**
 * The Page still answers to its token, and whether this app still receives its
 * webhooks — every field `subscribePage` asks for, so a Page subscribed before
 * a field was added is subscribed again by the next verify. A listing that
 * names no fields is taken at its word.
 */
export const verifyPage = async (
  { config, fetchImpl }: MetaCallContext,
  input: { pageId: string; pageToken: string },
): Promise<{ name: string; subscribed: boolean }> => {
  const pageId = graphId(input.pageId)
  const page = await graphRequest(fetchImpl, config.graphVersion, {
    method: 'GET', path: `/${pageId}`, query: { fields: 'name' }, token: input.pageToken,
  })
  const name = isRecord(page) ? stringOf(page.name) : null
  if (!name) throw rejected()
  const apps = await graphRequest(fetchImpl, config.graphVersion, {
    method: 'GET', path: `/${pageId}/subscribed_apps`, token: input.pageToken,
  })
  const subscribed = isRecord(apps) && arrayOf(apps.data).some((app) => {
    if (!isRecord(app) || stringOf(app.id) !== config.appId) return false
    if (!Array.isArray(app.subscribed_fields)) return true
    const fields = new Set(app.subscribed_fields)
    return META_PAGE_SUBSCRIBED_FIELDS.every((field) => fields.has(field))
  })
  return { name, subscribed }
}

/** An HTTPS address, or null: a picture is only ever fetched over TLS. */
const httpsUrlOf = (value: unknown): string | null => {
  const text = stringOf(value)
  if (!text) return null
  try {
    return new URL(text).protocol === 'https:' ? text : null
  } catch {
    return null
  }
}

/**
 * The customer's name and profile picture as the provider shows them to the
 * account, when Meta shares them. `pictureUrl` is a signed CDN address that
 * expires: the caller fetches its bytes at once (`customerPicture`).
 */
export const customerProfile = async (
  { config, fetchImpl }: MetaCallContext,
  input: { provider: MetaProvider; customerId: string; pageToken: string },
): Promise<{ displayName: string | null; pictureUrl: string | null }> => {
  const body = await graphRequest(fetchImpl, config.graphVersion, {
    method: 'GET',
    path: `/${graphId(input.customerId)}`,
    query: { fields: input.provider === 'instagram' ? 'name,username,profile_pic' : 'name,profile_pic' },
    token: input.pageToken,
  })
  if (!isRecord(body)) return { displayName: null, pictureUrl: null }
  const username = stringOf(body.username)
  return {
    displayName: stringOf(body.name) ?? (username ? `@${username}` : null),
    pictureUrl: httpsUrlOf(body.profile_pic),
  }
}

/**
 * One text reply. `humanAgent` sends it under Meta's Human Agent tag, which is
 * the 7-day window only a person may use. `metadata` — the send key — rides
 * only on a Messenger send, whose echo carries it back; that is how an
 * uncertain send is reconciled.
 */
export const sendText = async (
  { config, fetchImpl }: MetaCallContext,
  input: {
    provider: MetaProvider; pageId: string; pageToken: string; customerId: string
    text: string; humanAgent: boolean; metadata: string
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
        text: input.text,
        ...(input.provider === 'facebook' ? { metadata: input.metadata } : {}),
      },
    },
  })
  const messageId = isRecord(body) ? stringOf(body.message_id) : null
  // Meta answered without saying which message it made: it may have sent one.
  if (!messageId) throw new MetaGraphError({ code: 'DELIVERY_UNKNOWN', httpStatus: 200 })
  return { messageId }
}

/** Messenger's sender actions: the typing bubble a customer sees, and the read mark. */
export type MetaSenderAction = 'typing_on' | 'typing_off' | 'mark_seen'

/**
 * One sender action to the customer, on Messenger or Instagram alike. It
 * carries no message: Meta answers with the recipient alone, so there is no
 * send to reconcile, and a failure is only ever reported, never retried.
 */
export const senderAction = async (
  { config, fetchImpl }: MetaCallContext,
  input: { pageId: string; pageToken: string; customerId: string; action: MetaSenderAction },
): Promise<void> => {
  const body = await graphRequest(fetchImpl, config.graphVersion, {
    method: 'POST',
    path: `/${graphId(input.pageId)}/messages`,
    token: input.pageToken,
    json: { recipient: { id: graphId(input.customerId) }, sender_action: input.action },
  })
  if (!isRecord(body)) throw rejected()
}

const attachmentKindOfMime = (attachment: unknown): CommsAttachmentKind => {
  const mime = isRecord(attachment) ? stringOf(attachment.mime_type) : null
  if (!mime) return 'unsupported'
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  return 'file'
}

/** An Instagram conversation's own side is the Instagram account linked to the Page. */
const instagramAccountOf = async (
  { config, fetchImpl }: MetaCallContext,
  input: { pageId: string; pageToken: string },
): Promise<string> => {
  const body = await graphRequest(fetchImpl, config.graphVersion, {
    method: 'GET',
    path: `/${graphId(input.pageId)}`,
    query: { fields: 'instagram_business_account{id}' },
    token: input.pageToken,
  })
  const linked = isRecord(body) && isRecord(body.instagram_business_account)
    ? stringOf(body.instagram_business_account.id) : null
  if (!linked) throw rejected()
  return linked
}

const historyEvent = (
  provider: MetaProvider,
  accountId: string,
  customerId: string,
  item: unknown,
): MetaInboundEvent | null => {
  if (!isRecord(item)) return null
  const messageId = stringOf(item.id)
  const from = isRecord(item.from) ? stringOf(item.from.id) : null
  const occurredAt = instantOf(item.created_time)
  if (!messageId || !from || !occurredAt) return null
  const attachments = isRecord(item.attachments) ? arrayOf(item.attachments.data) : []
  return {
    provider,
    accountId,
    customerId,
    kind: from === accountId ? 'echo' : 'message',
    messageId,
    text: typeof item.message === 'string' ? item.message : '',
    attachments: attachments.map(attachmentKindOfMime),
    occurredAt,
    metadata: null,
  }
}

/** The most recent conversations with their latest messages, oldest message first. */
export const listConversations = async (
  context: MetaCallContext,
  input: {
    provider: MetaProvider; pageId: string; pageToken: string
    conversations: number; messagesEach: number
  },
): Promise<MetaHistoryConversation[]> => {
  const { config, fetchImpl } = context
  const pageId = graphId(input.pageId)
  const accountId = input.provider === 'facebook' ? pageId : await instagramAccountOf(context, input)
  const messageFields = 'id,created_time,from,to,message,attachments{mime_type}'
  const body = await graphRequest(fetchImpl, config.graphVersion, {
    method: 'GET',
    path: `/${pageId}/conversations`,
    query: {
      platform: input.provider === 'instagram' ? 'instagram' : 'messenger',
      fields: `participants,messages.limit(${input.messagesEach}){${messageFields}}`,
      limit: String(input.conversations),
    },
    token: input.pageToken,
  })
  if (!isRecord(body)) return []
  return arrayOf(body.data).flatMap((conversation): MetaHistoryConversation[] => {
    if (!isRecord(conversation)) return []
    const participants = isRecord(conversation.participants)
      ? arrayOf(conversation.participants.data).filter(isRecord) : []
    const customer = participants.find((participant) => {
      const id = stringOf(participant.id)
      return id !== null && id !== accountId
    })
    const customerId = customer ? stringOf(customer.id) : null
    if (!customer || !customerId) return []
    const messages = isRecord(conversation.messages) ? arrayOf(conversation.messages.data) : []
    return [{
      customerId,
      customerName: stringOf(customer.name) ?? stringOf(customer.username),
      messages: messages
        .map((item) => historyEvent(input.provider, accountId, customerId, item))
        .filter((event): event is MetaInboundEvent => event !== null)
        .sort((left, right) => left.occurredAt.localeCompare(right.occurredAt)),
    }]
  })
}
