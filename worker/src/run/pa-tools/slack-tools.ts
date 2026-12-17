import type { Prisma } from '@prisma/client'
import {
  SLACK_CONVERSATIONS_LIST_TOOL_ID,
  SLACK_MESSAGE_POST_TOOL_ID,
  SLACK_MESSAGES_SEARCH_TOOL_ID,
  SLACK_THREAD_READ_TOOL_ID,
} from '@nessie/runtime'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { runSlackMessagePostTool } from './slack-post.js'

/**
 * The Slack tools: reads of the messages Nessie imported from the requesting
 * person's own Slack connection in the run's team (`CommsEvent`,
 * docs/standards/comms-connector.md). Each message is read at its latest
 * stored version, and one whose latest version is a deletion is left out.
 *
 * Every read records the connection owner's scope in the disclosure sink
 * before any content is returned (docs/standards/disclosure-boundaries.md): an
 * answer built from a person's Slack is theirs, and reaches a shared room only
 * when they share it in their own turn.
 */

const SearchSchema = z.object({
  query: z.string().trim().min(1).max(200).optional(),
  conversationId: z.string().trim().min(1).max(64).optional(),
  since: z.string().datetime({ offset: true }).optional(),
  limit: z.number().int().min(1).max(50).optional(),
}).strict()
const ThreadSchema = z.object({
  conversationId: z.string().trim().min(1).max(64),
  threadId: z.string().trim().min(1).max(64),
}).strict()
const ListSchema = z.object({}).strict()

const DEFAULT_LIMIT = 20
const THREAD_LIMIT = 200
const MESSAGE_TEXT_LIMIT = 2_000

const MESSAGE_SELECT = {
  id: true, canonicalMessageId: true, connectionId: true, conversationId: true, threadId: true, messageId: true,
  occurredAt: true, editedAt: true, senderDisplayName: true, senderExternalId: true, contentText: true,
  sourceUrl: true,
} satisfies Prisma.CommsEventSelect
type MessageRow = Prisma.CommsEventGetPayload<{ select: typeof MESSAGE_SELECT }>

type SlackReach = { ownerUserId: string; connectionIds: string[] }

const liveSlackConnections = (context: BuiltinToolRuntimeContext, ownerUserId: string) =>
  context.prisma.commsConnection.findMany({
    where: {
      organizationId: context.channel.organizationId,
      teamId: resolveRunTeamId(context),
      ownerUserId,
      provider: 'slack',
      status: { not: 'disconnected' },
    },
    select: { id: true },
  })

const SLACK_LOOKUP_POINTERS = {
  channels: { toolId: SLACK_CONVERSATIONS_LIST_TOOL_ID,
    line: `Slack channels are separate: ${SLACK_CONVERSATIONS_LIST_TOOL_ID} lists the person's.` },
  people: { toolId: SLACK_MESSAGES_SEARCH_TOOL_ID,
    line: `Slack members are separate: ${SLACK_MESSAGES_SEARCH_TOOL_ID} gives a sender's fromId.` },
} as const

/**
 * Appended to a Nessie channel or people lookup that found nothing: Slack's
 * channels and members are not Nessie's, and a model asked about "#suppliers"
 * reaches for the Nessie lookups first. Named only on a run that holds the
 * Slack tool, for a person with Slack connected in this team; it reads no
 * Slack content, so it records nothing.
 */
export const slackLookupPointer = async (
  context: BuiltinToolRuntimeContext,
  subject: keyof typeof SLACK_LOOKUP_POINTERS,
): Promise<string> => {
  const pointer = SLACK_LOOKUP_POINTERS[subject]
  const ownerUserId = resolveEffectiveUserId(context)
  if (!ownerUserId || context.resolvedBuiltinToolIds?.has(pointer.toolId) !== true) return ''
  return (await liveSlackConnections(context, ownerUserId)).length ? `\n${pointer.line}` : ''
}

/** The person's Slack connections in the run's team, or a refusal in words. */
const slackReachOf = async (context: BuiltinToolRuntimeContext): Promise<SlackReach> => {
  const ownerUserId = resolveEffectiveUserId(context)
  if (!ownerUserId) {
    throw new Error('I can only read your Slack when you ask me directly, or on a schedule you set up yourself.')
  }
  const connections = await liveSlackConnections(context, ownerUserId)
  if (!connections.length) {
    throw new Error('No Slack workspace is connected for you in this team. Connect one on the Slack page under '
      + 'Apps › Integrations, then ask again.')
  }
  // The obligation sits on the read: recorded before anything is returned.
  context.consumedSources?.add({ scopeType: 'user', scopeId: ownerUserId })
  return { ownerUserId, connectionIds: connections.map((connection) => connection.id) }
}

/**
 * Keep only rows that are their message's latest version and not a deletion:
 * an edit is a new version, and a deleted message must not come back through
 * an older one.
 */
const latestOnly = async (
  context: BuiltinToolRuntimeContext,
  reach: SlackReach,
  rows: readonly MessageRow[],
): Promise<MessageRow[]> => {
  if (!rows.length) return []
  const versions = await context.prisma.commsEvent.findMany({
    where: {
      connectionId: { in: reach.connectionIds },
      canonicalMessageId: { in: [...new Set(rows.map((row) => row.canonicalMessageId))] },
    },
    orderBy: { version: 'desc' },
    select: { id: true, canonicalMessageId: true, isDeleted: true },
  })
  const latest = new Map<string, { id: string; isDeleted: boolean }>()
  for (const version of versions) {
    if (!latest.has(version.canonicalMessageId)) latest.set(version.canonicalMessageId, version)
  }
  return rows.filter((row) => {
    const current = latest.get(row.canonicalMessageId)
    return current?.id === row.id && !current.isDeleted
  })
}

const conversationNames = async (
  context: BuiltinToolRuntimeContext,
  reach: SlackReach,
  rows: readonly MessageRow[],
): Promise<Map<string, string>> => {
  const resources = await context.prisma.commsResource.findMany({
    where: {
      connectionId: { in: reach.connectionIds },
      externalId: { in: [...new Set(rows.map((row) => row.conversationId))] },
    },
    select: { externalId: true, name: true },
  })
  return new Map(resources.flatMap((resource) => resource.name ? [[resource.externalId, resource.name]] : []))
}

const present = (rows: readonly MessageRow[], names: ReadonlyMap<string, string>) => rows.map((row) => ({
  conversationId: row.conversationId,
  conversation: names.get(row.conversationId) ?? null,
  messageId: row.messageId,
  threadId: row.threadId,
  from: row.senderDisplayName ?? row.senderExternalId,
  // The member ID a `watch_for` sender is matched by (docs/standards/arrival-watches.md).
  ...(row.senderExternalId ? { fromId: row.senderExternalId } : {}),
  sentAt: row.occurredAt.toISOString(),
  ...(row.editedAt ? { editedAt: row.editedAt.toISOString() } : {}),
  text: (row.contentText ?? '').slice(0, MESSAGE_TEXT_LIMIT),
  link: row.sourceUrl,
}))

export const runSlackConversationsListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  ListSchema.parse(input)
  const reach = await slackReachOf(context)
  const resources = await context.prisma.commsResource.findMany({
    where: { connectionId: { in: reach.connectionIds } },
    orderBy: [{ resourceType: 'asc' }, { name: 'asc' }],
    take: 500,
    select: { externalId: true, name: true, resourceType: true, visibility: true, syncEnabled: true },
  })
  const conversations = resources.map((resource) => ({
    id: resource.externalId, name: resource.name, kind: resource.resourceType, visibility: resource.visibility,
    imported: resource.syncEnabled,
  }))
  return {
    inputSummary: '(all)',
    outputPreview: JSON.stringify({ conversations }),
    toolName: SLACK_CONVERSATIONS_LIST_TOOL_ID,
  }
}

export const runSlackMessagesSearchTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = SearchSchema.parse(input)
  const limit = args.limit ?? DEFAULT_LIMIT
  const reach = await slackReachOf(context)
  const candidates = await context.prisma.commsEvent.findMany({
    where: {
      connectionId: { in: reach.connectionIds },
      ...(args.conversationId ? { conversationId: args.conversationId } : {}),
      ...(args.query ? { contentText: { contains: args.query, mode: 'insensitive' } } : {}),
      ...(args.since ? { occurredAt: { gte: new Date(args.since) } } : {}),
    },
    orderBy: [{ occurredAt: 'desc' }, { version: 'desc' }],
    // Older versions and deletions are dropped after the read, so read a margin beyond the page.
    take: limit * 4,
    select: MESSAGE_SELECT,
  })
  const messages = (await latestOnly(context, reach, candidates)).slice(0, limit)
  return {
    inputSummary: `query=${args.query ?? '(latest)'}`,
    outputPreview: JSON.stringify({ messages: present(messages, await conversationNames(context, reach, messages)) }),
    toolName: SLACK_MESSAGES_SEARCH_TOOL_ID,
  }
}

export const runSlackThreadReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = ThreadSchema.parse(input)
  const reach = await slackReachOf(context)
  const candidates = await context.prisma.commsEvent.findMany({
    where: {
      connectionId: { in: reach.connectionIds },
      conversationId: args.conversationId,
      OR: [{ threadId: args.threadId }, { messageId: args.threadId }],
    },
    orderBy: [{ occurredAt: 'asc' }, { version: 'desc' }],
    take: THREAD_LIMIT * 4,
    select: MESSAGE_SELECT,
  })
  const messages = (await latestOnly(context, reach, candidates)).slice(0, THREAD_LIMIT)
  if (!messages.length) {
    throw new Error('Nessie has not imported a thread with that id in that conversation.')
  }
  return {
    inputSummary: `conversationId=${args.conversationId} threadId=${args.threadId}`,
    outputPreview: JSON.stringify({ messages: present(messages, await conversationNames(context, reach, messages)) }),
    toolName: SLACK_THREAD_READ_TOOL_ID,
  }
}

/** Dispatched by id, beside the other table-dispatched tools. */
export const SLACK_TOOL_RUNNERS: Readonly<Record<
  string,
  (context: BuiltinToolRuntimeContext, input: Record<string, unknown>) => Promise<ToolExecutionResult>
>> = {
  [SLACK_CONVERSATIONS_LIST_TOOL_ID]: runSlackConversationsListTool,
  [SLACK_MESSAGES_SEARCH_TOOL_ID]: runSlackMessagesSearchTool,
  [SLACK_THREAD_READ_TOOL_ID]: runSlackThreadReadTool,
  [SLACK_MESSAGE_POST_TOOL_ID]: (context, input) => runSlackMessagePostTool(context, input),
}
