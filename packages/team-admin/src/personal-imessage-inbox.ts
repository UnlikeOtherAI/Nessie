import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import type { ExecutorIMessageAttachment, ExecutorIMessageIncoming } from '@nessie/schemas'

import { personalAssistantOwnerHome } from './personal-sms-scope.js'

/**
 * iMessages from the owner's Mac land in their own Personal Assistant home,
 * one `iMessage · <sender>` conversation per Messages chat, exactly as personal
 * SMS does (docs/testing/sms-inbox-delivery.md): passive content with no human
 * author, no agent author and no run. The feed labels each message with its
 * sender's address. Nothing becomes team-visible.
 */
export class PersonalIMessageInboxUnavailable extends Error {
  readonly code = 'PERSONAL_IMESSAGE_INBOX_UNAVAILABLE'
  constructor() {
    super('The owner has no Personal Assistant home in this team to receive iMessages.')
    this.name = 'PersonalIMessageInboxUnavailable'
  }
}

/** A stored message, and whether this delivery created it (only a new one is announced). */
export type StoredPersonalIMessage = {
  guid: string; created: boolean; channelId: string; messageId: string; threadId: string; content: string
}

const PLACEHOLDER: Record<ExecutorIMessageAttachment['kind'], string> = {
  photo: '📷', video: '🎬', audio: '🎤', file: '📎',
}

/** The message as a person reads it: its text, then one language-free line per attachment. */
export const personalIMessageContent = (
  message: Pick<ExecutorIMessageIncoming, 'attachments' | 'text' | 'truncated'>,
) => [
  message.truncated ? `${message.text}…` : message.text,
  ...message.attachments.map((item) => item.name ? `${PLACEHOLDER[item.kind]} ${item.name}` : PLACEHOLDER[item.kind]),
].filter((line) => line.length > 0).join('\n')

const conversationTitle = (message: ExecutorIMessageIncoming): string => message.conversation.group
  ? `iMessage · ${message.conversation.name ?? `👥 ${message.sender}`}`
  : `iMessage · ${message.sender}`

export const storePersonalIMessagesInTransaction = async (tx: Prisma.TransactionClient, input: {
  executorId: string; organizationId: string; teamId: string; ownerUserId: string
  messages: readonly ExecutorIMessageIncoming[]
}): Promise<StoredPersonalIMessage[]> => {
  const home = await personalAssistantOwnerHome(tx, {
    organizationId: input.organizationId, teamId: input.teamId, userId: input.ownerUserId,
  })
  if (!home) throw new PersonalIMessageInboxUnavailable()
  const threads = new Map<string, string>()
  const stored: StoredPersonalIMessage[] = []
  for (const message of input.messages) {
    const key = createHash('sha256').update(JSON.stringify([
      'imessage-inbox', input.executorId, input.ownerUserId, message.conversation.id,
    ])).digest('hex')
    let threadId = threads.get(key)
    if (!threadId) {
      const previous = await tx.thread.findFirst({ where: { channelId: home.id,
        metadata: { path: ['personalIMessageInboxKey'], equals: key } }, select: { id: true } })
      threadId = previous?.id ?? (await tx.thread.create({ data: {
        channelId: home.id, agentId: home.agentId, startedByUserId: home.ownerUserId,
        title: conversationTitle(message), metadata: {
          personalIMessageInboxKey: key, personalIMessageExecutorId: input.executorId, personalIMessagePassive: true,
          personalIMessageConversation: { id: message.conversation.id, group: message.conversation.group },
        },
      }, select: { id: true } })).id
      threads.set(key, threadId)
    }
    const clientMessageId = `imessage:${message.guid}`
    const content = personalIMessageContent(message)
    const existing = await tx.message.findUnique({
      where: { threadId_clientMessageId: { threadId, clientMessageId } }, select: { id: true, content: true },
    })
    if (existing) {
      stored.push({ guid: message.guid, created: false, channelId: home.id, messageId: existing.id, threadId,
        content: existing.content })
      continue
    }
    const created = await tx.message.create({ data: {
      threadId, role: 'user', content, clientMessageId, createdAt: new Date(message.receivedAt), metadata: {
        personalIMessagePassive: true, personalIMessageSenderAddress: message.sender,
        personalIMessageGuid: message.guid, personalIMessageExecutorId: input.executorId,
      },
    }, select: { id: true } })
    await tx.thread.update({ where: { id: threadId }, data: { updatedAt: new Date() } })
    stored.push({ guid: message.guid, created: true, channelId: home.id, messageId: created.id, threadId, content })
  }
  return stored
}

/**
 * Whether `handle` has written to the owner over iMessage from this Mac since
 * it was switched on: a one-to-one conversation for it exists in their home.
 */
export const personalIMessageConversationExists = async (tx: Pick<Prisma.TransactionClient, 'thread'>, input: {
  executorId: string; ownerUserId: string; handle: string
}): Promise<boolean> => {
  const key = createHash('sha256').update(JSON.stringify([
    'imessage-inbox', input.executorId, input.ownerUserId, input.handle,
  ])).digest('hex')
  return (await tx.thread.count({ where: { metadata: { path: ['personalIMessageInboxKey'], equals: key } } })) > 0
}
