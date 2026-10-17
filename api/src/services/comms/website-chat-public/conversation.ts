import { createHash, randomBytes } from 'node:crypto'

import type { CommsDeliveryState, CommsMessageKind, PrismaClient } from '@prisma/client'
import { isUoaDeploymentConfigured } from '@nessie/runtime'
import type { WebsiteChatMessage } from '@nessie/schemas'

import type { ConversationSnapshot } from './responder.js'

/*
 * A visitor's standing on a conversation, and what of it they may read
 * (docs/plans/2026-10-16-website-chat/api.md → "Public routes"). The browser
 * holds a bearer token, stored here only as its sha256; it names one visitor,
 * and a visitor reads the conversations on their own stream. What leaves is
 * their own messages and the replies actually sent to them. Local authors may
 * disclose their first name; bound human names remain null without a public
 * profile grant. Never a note, a draft, an unsent or failed reply, an email
 * address or an id other than the message's own.
 */

const TOKEN = /^Bearer ([A-Za-z0-9_-]{43})$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CURSOR = /^(\d{1,19})\.(agent|person|waiting)\.(open|resolved)$/

/** The newest messages a resumed conversation carries; older ones stay in the Inbox. */
export const WEBSITE_CHAT_RESUME_MESSAGES = 200

export const hashVisitorToken = (token: string): string => createHash('sha256').update(token).digest('hex')

/** A fresh bearer: 32 random bytes, base64url. The caller keeps the token for the answer and stores the hash. */
export const mintVisitorToken = (): { token: string; hash: string } => {
  const token = randomBytes(32).toString('base64url')
  return { token, hash: hashVisitorToken(token) }
}

export const readBearerToken = (header: string | undefined): string | null => TOKEN.exec(header ?? '')?.[1] ?? null

export type AuthenticatedVisitor = { id: string; visitorId: string }

/** The visitor a token names on this widget; null for a token that names nobody here. */
export const findVisitorByToken = async (
  prisma: PrismaClient,
  input: { endpointId: string; token: string },
): Promise<AuthenticatedVisitor | null> => {
  // Looked up by the hash of a 256-bit secret: the index answers, and nothing compares the secret itself.
  const row = await prisma.commsWebsiteChatVisitor.findUnique({
    where: { tokenHash: hashVisitorToken(input.token) },
    select: { id: true, endpointId: true, visitorId: true },
  })
  if (!row || row.endpointId !== input.endpointId) return null
  return { id: row.id, visitorId: row.visitorId }
}

/** Whether the conversation is on the visitor's own stream. A malformed id is simply not theirs. */
export const isVisitorConversation = async (
  prisma: PrismaClient,
  input: { endpointId: string; visitor: AuthenticatedVisitor; conversationId: string },
): Promise<boolean> => {
  if (!UUID.test(input.conversationId)) return false
  const link = await prisma.commsConversationStream.findFirst({
    where: {
      conversationId: input.conversationId,
      stream: { endpointId: input.endpointId, externalStreamId: input.visitor.visitorId },
    },
    select: { streamId: true },
  })
  return link !== null
}

export const readConversationFacts = (prisma: PrismaClient, conversationId: string) =>
  prisma.commsConversation.findUnique({
    where: { id: conversationId },
    select: { state: true, assignedUserId: true, automationPausedAt: true },
  })

/**
 * The events position: the newest event id the answer accounts for, and the
 * handling and state it reported, so the next poll can tell what changed
 * without the server remembering anything (`<eventId>.<handling>.<state>`).
 * The widget treats it as opaque.
 */
export type WebsiteChatCursor = { eventId: bigint } & ConversationSnapshot

export const encodeWebsiteChatCursor = (cursor: WebsiteChatCursor): string =>
  `${cursor.eventId.toString()}.${cursor.handling}.${cursor.state}`

export const decodeWebsiteChatCursor = (value: string): WebsiteChatCursor | null => {
  const match = CURSOR.exec(value)
  if (!match) return null
  const eventId = BigInt(match[1]!)
  if (eventId > 9_223_372_036_854_775_807n) return null
  return {
    eventId,
    handling: match[2] as WebsiteChatCursor['handling'],
    state: match[3] as WebsiteChatCursor['state'],
  }
}

export const latestEventId = async (prisma: PrismaClient, conversationId: string): Promise<bigint> =>
  (await prisma.commsWebsiteChatEvent.findFirst({
    where: { conversationId }, orderBy: { id: 'desc' }, select: { id: true },
  }))?.id ?? 0n

export type VisitorMessageRow = {
  id: string
  kind: CommsMessageKind
  body: string
  occurredAt: Date
  authorUserId: string | null
  authorAgentId: string | null
  deliveryState: CommsDeliveryState | null
}

export const VISITOR_MESSAGE_SELECT = {
  id: true, kind: true, body: true, occurredAt: true, authorUserId: true, authorAgentId: true, deliveryState: true,
} as const

/** The visitor's own words, and replies that were sent. A note, a draft or an unsent reply never leaves. */
export const VISITOR_MESSAGE_WHERE = {
  OR: [{ kind: 'inbound' as const }, { kind: 'outbound' as const, deliveryState: 'sent' as const }],
}

export const isVisitorVisible = (row: VisitorMessageRow): boolean =>
  row.kind === 'inbound' || (row.kind === 'outbound' && row.deliveryState === 'sent')

/** A display name's first word; nothing when it is empty or reads as an address. */
const firstName = (name: string | null | undefined): string | null => {
  const first = name?.trim().split(/\s+/)[0]
  return first && !first.includes('@') ? first : null
}

/**
 * Messages as the widget shows them. A person signs with their first name; an
 * agent with its name, the same one the panel's header shows for it. Bound
 * human names stay null: an anonymous visitor's conversation grant does not
 * authorize a private UOA roster read. Their stable message/author records remain.
 */
export const toWebsiteChatMessages = async (
  prisma: PrismaClient,
  rows: readonly VisitorMessageRow[],
  organizationId: string,
): Promise<WebsiteChatMessage[]> => {
  const replies = rows.filter((row) => row.kind === 'outbound')
  const userIds = [...new Set(replies.flatMap((row) => (row.authorUserId ? [row.authorUserId] : [])))]
  const agentIds = [...new Set(replies.flatMap((row) => (row.authorAgentId ? [row.authorAgentId] : [])))]
  const organization = await prisma.organization.findUnique({ where: { id: organizationId },
    select: { externalOrgId: true } })
  const localNames = organization?.externalOrgId === null && !isUoaDeploymentConfigured()
  const [users, agents] = await Promise.all([
    !localNames || userIds.length === 0 ? [] : prisma.user.findMany({
      where: { id: { in: userIds }, uoaSub: null, organizationPrincipals: { some: {
        organizationId, organization: { externalOrgId: null },
      } } }, select: { id: true, displayName: true },
    }),
    agentIds.length === 0 ? [] : prisma.agent.findMany({
      where: { id: { in: agentIds } }, select: { id: true, name: true },
    }),
  ])
  const people = new Map(users.map((user) => [user.id, firstName(user.displayName)]))
  const agentNames = new Map(agents.map((agent) => [agent.id, agent.name.includes('@') ? null : agent.name.trim()]))
  return rows.filter(isVisitorVisible).map((row): WebsiteChatMessage => {
    const base = { id: row.id, text: row.body, at: row.occurredAt.toISOString() }
    if (row.kind === 'inbound') return { ...base, author: 'visitor', authorName: null }
    if (row.authorAgentId) return { ...base, author: 'agent', authorName: agentNames.get(row.authorAgentId) ?? null }
    return { ...base, author: 'person', authorName: row.authorUserId ? people.get(row.authorUserId) ?? null : null }
  })
}

/** The newest messages the visitor may read, oldest first. */
export const readVisitorMessages = async (
  prisma: PrismaClient,
  conversationId: string,
  organizationId: string,
): Promise<WebsiteChatMessage[]> => {
  const rows = await prisma.commsMessage.findMany({
    where: { conversationId, ...VISITOR_MESSAGE_WHERE },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    take: WEBSITE_CHAT_RESUME_MESSAGES,
    select: VISITOR_MESSAGE_SELECT,
  })
  return toWebsiteChatMessages(prisma, [...rows].reverse(), organizationId)
}
