import { canUserReadDisclosureBasis } from '@nessie/runtime'
import { CHAT_MESSAGE_MAX_CHARS } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveAccessibleChannelIds, resolveEffectiveUserId } from './access.js'
import { presentMessageHits, searchRunMessages, stampReturnedMessages } from './message-search-run.js'
import { resolveRunMessageThreads } from './message-thread-reader.js'
import {
  insertMessageBasis,
  insertPrivateConversationSources,
  resolveToolPostBasis,
} from './tool-message-basis.js'
import { clampLimit, formatSection, MAX_SEARCH_RESULTS } from './tool-output.js'

export const runMessageSearchTool = async (
  context: BuiltinToolRuntimeContext,
  input: { query: string; channelId?: string; limit?: unknown },
): Promise<ToolExecutionResult> => {
  const searchQuery = input.query.trim()
  if (!searchQuery) {
    throw new Error('query is required.')
  }

  const take = clampLimit(input.limit, MAX_SEARCH_RESULTS)
  let channelIds = await resolveAccessibleChannelIds(context)
  if (input.channelId) {
    channelIds = channelIds.filter((id) => id === input.channelId)
  }
  if (channelIds.length === 0) {
    return {
      inputSummary: `query=${searchQuery}`,
      outputPreview: `No accessible channels matched "${searchQuery}".`,
      toolName: 'message_search',
    }
  }

  // The shared search, best match first; the snippets are content from these
  // rooms, so the run inherits exactly the returned messages' scope.
  const threads = await resolveRunMessageThreads(context, channelIds)
  const hits = await searchRunMessages(context, { query: searchQuery, threads, take })
  const { returned, lines } = await presentMessageHits(context, hits, { query: searchQuery, withThreadTitle: false })
  stampReturnedMessages(context, returned)

  return {
    inputSummary: `query=${searchQuery}`,
    outputPreview:
      formatSection(`Messages (${lines.length})`, lines) ||
      `No messages matched "${searchQuery}".`,
    toolName: 'message_search',
  }
}

export const runMessageEditTool = async (
  context: BuiltinToolRuntimeContext,
  input: { messageId: string; content: string },
): Promise<ToolExecutionResult> => {
  const content = input.content.trim()
  if (!input.messageId) {
    throw new Error('messageId is required.')
  }
  if (!content) {
    throw new Error('content is required.')
  }
  if (content.length > CHAT_MESSAGE_MAX_CHARS) {
    throw new Error(
      `Message is ${content.length} characters; the limit is ${CHAT_MESSAGE_MAX_CHARS}.`,
    )
  }

  // Agents may only edit messages they authored themselves.
  const existing = await context.prisma.message.findFirst({
    where: {
      id: input.messageId,
      agentId: context.agentId,
      deletedAt: null,
      onBehalfOfUserId: context.run.principalUserId,
    },
    select: { id: true, thread: { select: { channelId: true } } },
  })
  if (!existing) {
    throw new Error('Message not found or not authored by this agent.')
  }

  // An edit is a second write path into an existing row, and swapping
  // unrestricted text for privileged text must not inherit the original's empty
  // basis. Resolved against the edited message's own channel, not the run's:
  // the edit may target a message in another thread.
  const basis = await resolveToolPostBasis(context, existing.thread.channelId)

  await context.prisma.$transaction(async (tx) => {
    await tx.message.update({
      where: { id: input.messageId },
      data: { content, editedAt: new Date() },
    })
    await insertMessageBasis(tx, {
      basis,
      messageId: input.messageId,
      organizationId: String(context.channel.organizationId),
    })
    await insertPrivateConversationSources(tx, context, {
      messageId: input.messageId,
      organizationId: String(context.channel.organizationId),
    })
  })

  return {
    inputSummary: `messageId=${input.messageId}`,
    outputPreview: `Edited messageId=${input.messageId}`,
    toolName: 'message_edit',
  }
}

export const runMessageDeleteTool = async (
  context: BuiltinToolRuntimeContext,
  input: { messageId: string },
): Promise<ToolExecutionResult> => {
  if (!input.messageId) {
    throw new Error('messageId is required.')
  }

  const existing = await context.prisma.message.findFirst({
    where: {
      id: input.messageId,
      agentId: context.agentId,
      deletedAt: null,
      onBehalfOfUserId: context.run.principalUserId,
    },
    select: { id: true },
  })
  if (!existing) {
    throw new Error('Message not found or not authored by this agent.')
  }

  await context.prisma.message.update({
    where: { id: input.messageId },
    data: { deletedAt: new Date(), content: '' },
  })

  return {
    inputSummary: `messageId=${input.messageId}`,
    outputPreview: `Deleted messageId=${input.messageId}`,
    toolName: 'message_delete',
  }
}

/**
 * React to a message — the same emoji buttons a person clicks.
 *
 * A reaction is how a colleague says "seen", "agreed", "on it" without adding
 * a message nobody needs to read. Reacting is a real reaction row, not an
 * emoji typed into a reply: text renders as text, and a paragraph containing
 * 👍 is still a paragraph.
 *
 * Scoped to messages the run can already reach — the same accessible-channel
 * set that governs conversation search — and to the message's disclosure
 * basis, so an agent cannot annotate a conversation it could not read.
 */
export const runReactTool = async (
  context: BuiltinToolRuntimeContext,
  input: { messageId: string; emoji: string; remove?: boolean },
): Promise<ToolExecutionResult> => {
  const emoji = input.emoji.trim()
  if (!input.messageId) {
    throw new Error('messageId is required.')
  }
  if (!emoji) {
    throw new Error('emoji is required.')
  }
  if ([...emoji].length > 8) {
    throw new Error('emoji must be a single emoji, not text.')
  }

  const channelIds = await resolveAccessibleChannelIds(context)
  const message = channelIds.length
    ? await context.prisma.message.findFirst({
        select: {
          agentId: true,
          basisScopes: { select: { scopeId: true, scopeType: true } },
          disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
          id: true,
          thread: { select: { channelId: true } },
          threadId: true,
        },
        where: {
          deletedAt: null,
          id: input.messageId,
          thread: { channelId: { in: channelIds } },
        },
      })
    : null
  if (!message) {
    throw new Error('Message not found in a conversation this agent can see.')
  }

  // Channel reach is necessary but not sufficient: a reply in a shared channel
  // may be derived from a private source. Resolve the acting human's *current*
  // disclosure reach (including grants) through the same predicate used by the
  // API feed. An autonomous agent has no human entitlement and therefore may
  // only react to unrestricted messages.
  const effectiveUserId = resolveEffectiveUserId(context)
  const readable = message.basisScopes.length === 0
    || (effectiveUserId !== null && await canUserReadDisclosureBasis(context.prisma, {
      agentId: message.agentId,
      basis: message.basisScopes,
      channelId: message.thread.channelId,
      disclosureSources: message.disclosureSources,
      messageId: message.id,
      organizationId: context.channel.organizationId,
      uoaIdentity: context.actorContext.actionContext.uoaIdentity, sourceActor: context.actorContext,
      userId: effectiveUserId,
    }))
  if (!readable) {
    throw new Error('Message not found in a conversation this agent can see.')
  }

  const summary = `messageId=${input.messageId} emoji=${emoji}`
  if (context.runContext?.mailAutomation && !input.remove) return {
    inputSummary: summary,
    outputPreview: 'No reaction was posted. Unattended mail notifications are decided at completion.',
    toolName: 'react',
  }
  if (input.remove) {
    await context.prisma.messageReaction.deleteMany({
      where: {
        agentId: context.agentId,
        emoji,
        messageId: message.id,
        onBehalfOfUserId: context.run.principalUserId,
      },
    })
    return {
      inputSummary: summary,
      outputPreview: `Removed ${emoji} from messageId=${message.id}`,
      toolName: 'react',
    }
  }

  await context.prisma.messageReaction.createMany({
    data: [{
      agentId: context.agentId,
      emoji,
      messageId: message.id,
      onBehalfOfUserId: context.run.principalUserId,
    }],
    skipDuplicates: true,
  })
  return {
    inputSummary: summary,
    outputPreview: `Reacted ${emoji} to messageId=${message.id}`,
    toolName: 'react',
  }
}
