import {
  listChannelMessages,
  listJoinedTeams,
  listTeamChannels,
  listTeamsChatMessages,
  listTeamsChats,
  sendTeamsChannelMessage,
  sendTeamsChatMessage,
} from '@nessie/comms-microsoft'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { serializeMailboxResult } from './mailbox-overflow.js'
import {
  graphTransport, microsoftCredentialFor, recordMicrosoftRead, withGraph, type GraphDependencies,
} from './microsoft-access.js'

/** Microsoft Teams on the requesting person's Microsoft connection. */

const id = z.string().min(1).max(512)
const top = (max: number) => z.number().int().min(1).max(max).optional()
/** Teams accepts about 28 KB per message; a message an agent writes stays well inside it. */
const messageText = z.string().trim().min(1).max(20_000)

const ChatsListSchema = z.object({ maxResults: top(50) }).strict()
const ChatReadSchema = z.object({ chatId: id, maxResults: top(50) }).strict()
const TeamsListSchema = z.object({}).strict()
const ChannelsListSchema = z.object({ teamId: id }).strict()
const ChannelReadSchema = z.object({ teamId: id, channelId: id, maxResults: top(50) }).strict()
const ChatSendSchema = z.object({ chatId: id, text: messageText }).strict()
const ChannelSendSchema = z.object({
  teamId: id, channelId: id, text: messageText, subject: z.string().trim().min(1).max(255).optional(),
}).strict()

export const runTeamsChatsListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  const args = ChatsListSchema.parse(input)
  const credential = await microsoftCredentialFor(context, 'teams.chats.read')
  recordMicrosoftRead(context, credential.ownerUserId)
  const chats = await withGraph(context, credential, () =>
    listTeamsChats(graph, credential.accessToken, { top: args.maxResults ?? 20 }))
  return { inputSummary: '', outputPreview: JSON.stringify(chats), toolName: 'teams_chats_list' }
}

export const runTeamsChatReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  const args = ChatReadSchema.parse(input)
  const credential = await microsoftCredentialFor(context, 'teams.chats.read')
  recordMicrosoftRead(context, credential.ownerUserId)
  const messages = await withGraph(context, credential, () =>
    listTeamsChatMessages(graph, credential.accessToken, { chatId: args.chatId, top: args.maxResults ?? 20 }))
  return {
    inputSummary: `chatId=${args.chatId}`,
    outputPreview: serializeMailboxResult(messages, {
      what: 'chat',
      delegateTask: `Read Teams chat ${args.chatId} with teams_chat_messages_read and summarise what was said.`,
    }),
    toolName: 'teams_chat_messages_read',
  }
}

export const runTeamsTeamsListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  TeamsListSchema.parse(input)
  const credential = await microsoftCredentialFor(context, 'teams.teams.read')
  recordMicrosoftRead(context, credential.ownerUserId)
  const teams = await withGraph(context, credential, () => listJoinedTeams(graph, credential.accessToken))
  return { inputSummary: '', outputPreview: JSON.stringify(teams), toolName: 'teams_teams_list' }
}

export const runTeamsChannelsListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  const args = ChannelsListSchema.parse(input)
  const credential = await microsoftCredentialFor(context, 'teams.teams.read')
  recordMicrosoftRead(context, credential.ownerUserId)
  const channels = await withGraph(context, credential, () =>
    listTeamChannels(graph, credential.accessToken, args.teamId))
  return { inputSummary: `teamId=${args.teamId}`, outputPreview: JSON.stringify(channels), toolName: 'teams_channels_list' }
}

export const runTeamsChannelReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  const args = ChannelReadSchema.parse(input)
  const credential = await microsoftCredentialFor(context, 'teams.channels.read')
  recordMicrosoftRead(context, credential.ownerUserId)
  const messages = await withGraph(context, credential, () => listChannelMessages(graph, credential.accessToken,
    { teamId: args.teamId, channelId: args.channelId, top: args.maxResults ?? 20 }))
  return {
    inputSummary: `teamId=${args.teamId} channelId=${args.channelId}`,
    outputPreview: serializeMailboxResult(messages, {
      what: 'channel',
      delegateTask: `Read Teams channel ${args.channelId} in team ${args.teamId} with teams_channel_messages_read `
        + 'and summarise what was said.',
    }),
    toolName: 'teams_channel_messages_read',
  }
}

/** Runs only after the person approved this exact message (`requiresApproval`). */
export const runTeamsChatSendTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  const args = ChatSendSchema.parse(input)
  const credential = await microsoftCredentialFor(context, 'teams.chats.send')
  recordMicrosoftRead(context, credential.ownerUserId)
  const sent = await withGraph(context, credential, () =>
    sendTeamsChatMessage(graph, credential.accessToken, { chatId: args.chatId, text: args.text }))
  return {
    inputSummary: `chatId=${args.chatId}`,
    outputPreview: JSON.stringify({ sent: true, messageId: sent.id, sentAt: sent.sentAt }),
    toolName: 'teams_chat_message_send',
  }
}

/** Runs only after the person approved this exact message (`requiresApproval`). */
export const runTeamsChannelSendTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  const args = ChannelSendSchema.parse(input)
  const credential = await microsoftCredentialFor(context, 'teams.channels.send')
  recordMicrosoftRead(context, credential.ownerUserId)
  const sent = await withGraph(context, credential, () => sendTeamsChannelMessage(graph, credential.accessToken, {
    teamId: args.teamId, channelId: args.channelId, text: args.text, ...(args.subject ? { subject: args.subject } : {}),
  }))
  return {
    inputSummary: `teamId=${args.teamId} channelId=${args.channelId}`,
    outputPreview: JSON.stringify({ posted: true, messageId: sent.id, sentAt: sent.sentAt }),
    toolName: 'teams_channel_message_send',
  }
}
