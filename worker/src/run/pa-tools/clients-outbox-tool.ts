import {
  CLIENTS_MESSAGE_PREPARE_TOOL_ID,
  CLIENTS_MESSAGE_REVISE_TOOL_ID,
  ClientsMessagePrepareInputSchema,
  ClientsMessageReviseInputSchema,
  OUTBOX_CHANNELS,
  outboxRequestPath,
  type OutboxChannel,
} from '@nessie/schemas'
import {
  OutboxError,
  prepareOutboxItems,
  reviseOutboxItems,
  type AgentClientChannel,
} from '@nessie/team-admin'
import { hasEmailBodyMedia } from '@nessie/team-admin/email-media'
import type { ZodError } from 'zod'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import {
  consumeCrmWriteDisclosure, teamAudienceBeyondTeamReadable, teamAudienceRefusal,
} from '../execute/crm-write-disclosure.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { agentClientChannels, channelName, chooseAgentChannel, stampClientsRead } from './clients-conversations.js'
import { postOutboxRequestCard } from './outbox-request-card.js'
import { agentEmailMedia } from './email-body-media.js'
import { hashJsonValue } from '../tool-util.js'
export { runClientsOutboxReadTool } from './clients-outbox-read.js'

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

/**
 * An Outbox item has no disclosure basis: every member of its channel's team
 * reads it, and a customer once it is sent. So everything the run read must
 * be the team's to read (`teamAudienceBeyondTeamReadable`). A public project,
 * a public channel and a team-readable agent of the team are: every member
 * of the team may read them. A person's scope, a protected project's, a
 * restricted conversation or a private agent's material refuses, attended or
 * not, whoever the agent is: no permit releases it. A private
 * conversation's own words are the one exception: after a shared agent read them, a prepare or revise
 * needs the exact-request permit the run authorizer mints only when the live
 * person asking wrote every private source and asked for exactly this
 * (`crm-write-disclosure.ts`); it is consumed here, once, against this exact
 * call. The Personal Assistant's own conversation stays its owner's, as the
 * private-conversation gate leaves it.
 */
export const assertOutboxSourcesShareable = async (
  context: BuiltinToolRuntimeContext, toolName: string, args: Record<string, unknown>,
): Promise<void> => {
  const sources = context.consumedSources
  if (!sources) throw new Error('This run keeps no record of what it read, so nothing was prepared.')
  const { blocking } = await teamAudienceBeyondTeamReadable(context.prisma, sources, {
    organizationId: context.channel.organizationId, teamId: resolveRunTeamId(context) })
  if (blocking.length > 0) throw new Error(teamAudienceRefusal(blocking, 'the Outbox', 'nothing was prepared'))
  if (context.agentKind !== 'shared' || sources.privateConversationSources().length === 0) return
  const permit = context.crmWriteDisclosurePermit
  if (!permit || !await consumeCrmWriteDisclosure(permit, {
    actorContext: context.actorContext, agentId: context.agentId, runId: context.run.id,
    threadId: context.run.threadId, messageId: context.run.messageId, channelId: context.channel.id,
    organizationId: context.channel.organizationId, teamId: resolveRunTeamId(context),
    toolCallId: context.toolCallId ?? '', toolName, args, sources,
  })) {
    throw new Error('This run read private messages, so these messages need an exact request from the person '
      + 'who wrote all of them. Nothing was prepared.')
  }
}

const prepareReviewedEmailBodies = async (context: BuiltinToolRuntimeContext, toolName: string,
  args: Record<string, unknown>, bodies: readonly string[]): Promise<void> => {
  const media = agentEmailMedia(context, 'review')
  for (const body of bodies) await media.admit(body)
  await assertOutboxSourcesShareable(context, toolName, args)
  // A file or page can move while the approval is checked. A new audience or
  // private author needs its own admission before a rendition becomes public.
  const fingerprint = () => hashJsonValue([context.consumedSources?.list() ?? [],
    context.consumedSources?.privateConversationSources() ?? []])
  const admitted = fingerprint()
  for (const body of bodies) await media.prepare(body, () => {
    if (fingerprint() !== admitted) {
      throw new Error('Not prepared. The media’s source changed. Read it again before preparing.')
    }
  })
}

export const runClientsMessagePrepareTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolResult> => {
  const parsed = ClientsMessagePrepareInputSchema.safeParse(input)
  if (!parsed.success) throw new Error(invalidInput(parsed.error))
  const args = parsed.data
  const mediaBodies = args.messages.map(message => message.body).filter(hasEmailBodyMedia)
  if (!mediaBodies.length) await assertOutboxSourcesShareable(context, CLIENTS_MESSAGE_PREPARE_TOOL_ID, input)
  const channel = await chooseAgentChannel(context, args.endpointId, isOutboxChannel,
    'You were not added to an SMS or email channel, so there is no account a message could leave from.')
  if (mediaBodies.length) await prepareReviewedEmailBodies(context, CLIENTS_MESSAGE_PREPARE_TOOL_ID, input,
    channel.provider === 'email' ? mediaBodies : [])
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
  const mediaRevisions = parsed.data.messages.filter(message => hasEmailBodyMedia(message.body))
  if (!mediaRevisions.length) await assertOutboxSourcesShareable(context, CLIENTS_MESSAGE_REVISE_TOOL_ID, input)
  // A rewrite is a write on the channel the message leaves from: a channel the agent only reads refuses it.
  const channels = await agentClientChannels(context)
  const writable = new Map(channels.map((channel) => [channel.endpointId, channel.provider]))
  const items = await context.prisma.outboxItem.findMany({
    where: { id: { in: parsed.data.messages.map((message) => message.itemId) },
      organizationId: context.channel.organizationId, teamId: resolveRunTeamId(context) },
    select: { id: true, endpointId: true, status: true, request: { select: { agentId: true } } },
  })
  const readOnly = new Set(items.filter((item) => !writable.has(item.endpointId)).map((item) => item.id))
  const emailItems = new Set(items.filter(item => writable.get(item.endpointId) === 'email'
    && item.status === 'with_agent' && item.request.agentId === context.agentId).map(item => item.id))
  if (mediaRevisions.length) {
    const bodies = mediaRevisions.filter(message => emailItems.has(message.itemId)).map(message => message.body)
    await prepareReviewedEmailBodies(context, CLIENTS_MESSAGE_REVISE_TOOL_ID, input, bodies)
  }
  stampClientsRead(context, [{ teamId: resolveRunTeamId(context) }])
  const result = await context.prisma.$transaction((tx) => reviseOutboxItems(tx, scopeOf(context),
    parsed.data.messages.filter((message) => !readOnly.has(message.itemId)), new Date()))
  const refused = [...result.refused, ...[...readOnly].map((itemId) => ({ itemId,
    reason: 'you only read the channel it leaves from' }))]
  const sentence = result.revised.length === 0 ? 'Nothing was rewritten.'
    : `${result.revised.length} rewritten ${result.revised.length === 1 ? 'message is' : 'messages are'} back in `
      + 'To review, beside the person’s note. Nothing was sent.'
  return { outputPreview: `${JSON.stringify({ revised: result.revised, refused })}\n${sentence}` }
}
