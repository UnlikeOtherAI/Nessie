import {
  ClientsMessagePrepareInputSchema,
  ClientsMessageReviseInputSchema,
  ClientsOutboxReadInputSchema,
  OUTBOX_CHANNELS,
  outboxRequestPath,
  type OutboxChannel,
} from '@nessie/schemas'
import {
  OutboxError,
  prepareOutboxItems,
  readAgentOutbox,
  reviseOutboxItems,
  type AgentClientChannel,
} from '@nessie/team-admin'
import type { ZodError } from 'zod'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { agentClientChannels, channelName, chooseAgentChannel, stampClientsRead } from './clients-conversations.js'
import { postOutboxRequestCard } from './outbox-request-card.js'

/*
 * `clients_message_prepare`, `clients_message_revise` and `clients_outbox_read`
 * (docs/standards/clients-outbox.md → "Agent tools"). The agent prepares one
 * message per person and a person sends it; nothing here sends. What is
 * refused is refused structurally — a channel the agent is not on, an address
 * that cannot be sent to, a size — and never because of what a message says.
 */

type ToolResult = { outputPreview: string }
type OutboxAgentChannel = AgentClientChannel & { provider: OutboxChannel }

const isOutboxChannel = (channel: AgentClientChannel): channel is OutboxAgentChannel =>
  (OUTBOX_CHANNELS as readonly string[]).includes(channel.provider)

const invalidInput = (error: ZodError): string => `The messages are not complete: ${error.issues
  .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`).join('; ')}`

const refusal = (error: unknown): Error => {
  if (!(error instanceof OutboxError)) return error instanceof Error ? error : new Error('Nothing was prepared.')
  if (error.code === 'OUTBOX_REQUEST_NOT_FOUND') {
    return new Error('No request of yours has that requestId. Start one with `request` instead.')
  }
  if (error.code === 'OUTBOX_REQUEST_FULL') {
    return new Error(`${error.message}. Nothing from this call was added; start another request for the rest.`)
  }
  return new Error(`${error.message}.`)
}

const scopeOf = (context: BuiltinToolRuntimeContext) => ({
  agentId: context.agentId, organizationId: context.channel.organizationId, teamId: resolveRunTeamId(context),
})

export const runClientsMessagePrepareTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolResult> => {
  const parsed = ClientsMessagePrepareInputSchema.safeParse(input)
  if (!parsed.success) throw new Error(invalidInput(parsed.error))
  const args = parsed.data
  const channel = await chooseAgentChannel(context, args.endpointId, isOutboxChannel,
    'You were not added to an SMS or email channel, so there is no account a message could leave from.')
  stampClientsRead(context, [channel])
  const prepared = await context.prisma.$transaction((tx) => prepareOutboxItems(tx, {
    ...scopeOf(context), channel: channel.provider, endpointId: channel.endpointId, messages: args.messages,
    now: new Date(), request: args.requestId ? { id: args.requestId } : { title: args.request! },
    requestedByUserId: context.run.interactive ? resolveEffectiveUserId(context) ?? null : null,
    runId: context.run.id, teamId: channel.teamId, threadId: context.run.threadId,
  })).catch((error: unknown) => { throw refusal(error) })
  // One card per request, in the conversation it came from; a later call adds to the same card's request.
  if (prepared.request.created && !prepared.request.cardMessageId) {
    const card = await postOutboxRequestCard(context, prepared.request)
    if (card) {
      await context.prisma.outboxRequest.update({ where: { id: prepared.request.id },
        data: { cardMessageId: card.messageId } })
    }
  }
  const result = {
    added: prepared.created.length, duplicates: prepared.duplicates, outbox: outboxRequestPath(prepared.request.id),
    refused: prepared.refused, requestId: prepared.request.id,
  }
  const sentence = prepared.created.length === 0
    ? 'Nothing new was added.'
    : `${prepared.created.length} ${prepared.created.length === 1 ? 'message waits' : 'messages wait'} in Clients › `
      + `Outbox for “${prepared.request.title}”, from ${channelName(channel)}. Nothing was sent; a person reviews `
      + 'each one and sends it now or at a time they choose.'
  return { outputPreview: `${JSON.stringify(result)}\n${sentence}${prepared.refused.length > 0
    ? ' Fix the refused ones and prepare them again with this requestId.' : ''}` }
}

export const runClientsMessageReviseTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolResult> => {
  const parsed = ClientsMessageReviseInputSchema.safeParse(input)
  if (!parsed.success) throw new Error(invalidInput(parsed.error))
  stampClientsRead(context, [{ teamId: resolveRunTeamId(context) }])
  const result = await context.prisma.$transaction((tx) =>
    reviseOutboxItems(tx, scopeOf(context), parsed.data.messages, new Date()))
  const sentence = result.revised.length === 0 ? 'Nothing was rewritten.'
    : `${result.revised.length} rewritten ${result.revised.length === 1 ? 'message is' : 'messages are'} back in `
      + 'To review, beside the person’s note. Nothing was sent.'
  return { outputPreview: `${JSON.stringify(result)}\n${sentence}` }
}

export const runClientsOutboxReadTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolResult> => {
  const parsed = ClientsOutboxReadInputSchema.safeParse(input)
  if (!parsed.success) throw new Error(invalidInput(parsed.error))
  await agentClientChannels(context)
  stampClientsRead(context, [{ teamId: resolveRunTeamId(context) }])
  const rows = await readAgentOutbox(context.prisma, scopeOf(context), parsed.data)
  if (rows.length === 0) return { outputPreview: 'No messages are waiting for you to rewrite.' }
  const messages = rows.map((row) => ({
    itemId: row.id, request: { id: row.request.id, title: row.request.title }, channel: row.channel,
    to: { address: row.recipientAddress, name: row.recipientName, ...(row.recipientBusiness
      ? { business: row.recipientBusiness } : {}) },
    ...(row.subject ? { subject: row.subject } : {}), body: row.body, reason: row.reason, note: row.sentBackNote,
  }))
  return { outputPreview: `${JSON.stringify({ messages })}\nRewrite each one with clients_message_revise; `
    + 'the note says what the person wants changed.' }
}
