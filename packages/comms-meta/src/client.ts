import type { CommsReplyLimit } from '@nessie/schemas'
import { sendWhatsAppText, whatsAppMediaUrl } from './client-whatsapp.js'
import { safeFetch } from '@nessie/runtime'

import {
  customerProfile,
  listConversations,
  senderAction,
  sendText,
  subscribePage,
  type MetaSenderAction,
  unsubscribePage,
  verifyPage,
} from './client-messaging.js'
import { replyToComment, setCommentHidden } from './client-comments.js'
import { customerPicture, type MetaCustomerPicture } from './client-pictures.js'
import {
  messageAttachments,
  sendAttachment,
  uploadAttachment,
  type MetaAttachmentType,
  type MetaMessageFile,
} from './client-attachments.js'
import { buildAuthorizeUrl, exchangeCode, grantedScopes, listPages } from './client-oauth.js'
import type { MetaAppConfig } from './config.js'
import type { MetaFetch } from './graph-request.js'
import type { MetaInboundEvent } from './webhook.js'

export type MetaProvider = 'facebook' | 'instagram'

/** What Meta accepts in one text reply: Messenger counts characters, Instagram UTF-8 bytes. */
export const META_REPLY_LIMITS: Readonly<Record<MetaProvider, CommsReplyLimit>> = {
  facebook: { unit: 'characters', max: 2000 },
  instagram: { unit: 'utf8_bytes', max: 1000 },
}

export type MetaPage = {
  pageId: string
  name: string
  username: string | null
  accessToken: string
  tasks: string[]
  instagram: { accountId: string; username: string; name: string | null } | null
}

export type MetaHistoryConversation = {
  customerId: string
  customerName: string | null
  /** Oldest first; `kind` is `message` or `echo`. */
  messages: MetaInboundEvent[]
}

export type MetaGraphClient = {
  whatsAppMediaUrl?(input: Parameters<typeof whatsAppMediaUrl>[1]): ReturnType<typeof whatsAppMediaUrl>
  sendWhatsAppText?(input: Parameters<typeof sendWhatsAppText>[1]): Promise<string>
  buildAuthorizeUrl(input: { redirectUri: string; state: string }): string
  exchangeCode(input: { code: string; redirectUri: string }): Promise<{ userToken: string }>
  listPages(input: { userToken: string }): Promise<MetaPage[]>
  grantedScopes(input: { userToken: string }): Promise<string[]>
  subscribePage(input: { pageId: string; pageToken: string }): Promise<void>
  unsubscribePage(input: { pageId: string; pageToken: string }): Promise<void>
  verifyPage(input: { pageId: string; pageToken: string }): Promise<{ name: string; subscribed: boolean }>
  customerProfile(input: {
    provider: MetaProvider; customerId: string; pageToken: string
  }): Promise<{ displayName: string | null; pictureUrl: string | null }>
  /** The bytes behind a profile's `pictureUrl`, or null when they are not a usable image. */
  customerPicture(input: { url: string }): Promise<MetaCustomerPicture | null>
  sendText(input: {
    provider: MetaProvider; pageId: string; pageToken: string; customerId: string
    text: string; humanAgent: boolean; metadata: string
  }): Promise<{ messageId: string }>
  /** The typing bubble or read mark; the reply rules decide whether it may be sent. */
  senderAction(input: {
    pageId: string; pageToken: string; customerId: string; action: MetaSenderAction
  }): Promise<void>
  listConversations(input: {
    provider: MetaProvider; pageId: string; pageToken: string
    conversations: number; messagesEach: number
  }): Promise<MetaHistoryConversation[]>
  /** A public reply under a comment; answers the new comment's id. */
  replyToComment(input: {
    provider: MetaProvider; commentId: string; pageToken: string; text: string
  }): Promise<{ commentId: string }>
  setCommentHidden(input: {
    provider: MetaProvider; commentId: string; pageToken: string; hidden: boolean
  }): Promise<void>
  /** Where a stored message's files download from now, in order. */
  messageAttachments(input: { messageId: string; pageToken: string }): Promise<MetaMessageFile[]>
  /** Upload a file to the Page; sends nothing. */
  uploadAttachment(input: {
    pageId: string; pageToken: string; type: MetaAttachmentType
    filename: string; mimeType: string; bytes: Uint8Array
  }): Promise<{ attachmentId: string }>
  /** Send an uploaded file to the customer as its own message. */
  sendAttachment(input: {
    provider: MetaProvider; pageId: string; pageToken: string; customerId: string
    type: MetaAttachmentType; attachmentId: string; humanAgent: boolean; metadata: string
  }): Promise<{ messageId: string }>
}

/** What every call needs: the app, and the transport it dials through. */
export type MetaCallContext = { config: MetaAppConfig; fetchImpl: MetaFetch }

/**
 * The Graph API as Clients uses it. Knows Meta and nothing about Clients: no
 * database, no queue. `fetchImpl` is a seam for tests and defaults to
 * `safeFetch`.
 */
export const createMetaGraphClient = (deps: {
  config: MetaAppConfig
  fetchImpl?: typeof safeFetch
}): MetaGraphClient => {
  const context: MetaCallContext = { config: deps.config, fetchImpl: deps.fetchImpl ?? safeFetch }
  return {
    whatsAppMediaUrl: input => whatsAppMediaUrl(context, input),
    sendWhatsAppText: input => sendWhatsAppText(context, input),
    buildAuthorizeUrl: (input) => buildAuthorizeUrl(context, input),
    exchangeCode: (input) => exchangeCode(context, input),
    listPages: (input) => listPages(context, input),
    grantedScopes: (input) => grantedScopes(context, input),
    subscribePage: (input) => subscribePage(context, input),
    unsubscribePage: (input) => unsubscribePage(context, input),
    verifyPage: (input) => verifyPage(context, input),
    customerProfile: (input) => customerProfile(context, input),
    customerPicture: (input) => customerPicture(context, input),
    sendText: (input) => sendText(context, input),
    senderAction: (input) => senderAction(context, input),
    listConversations: (input) => listConversations(context, input),
    replyToComment: (input) => replyToComment(context, input),
    setCommentHidden: (input) => setCommentHidden(context, input),
    messageAttachments: (input) => messageAttachments(context, input),
    uploadAttachment: (input) => uploadAttachment(context, input),
    sendAttachment: (input) => sendAttachment(context, input),
  }
}
