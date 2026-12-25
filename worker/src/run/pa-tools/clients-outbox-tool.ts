import { createHash } from 'node:crypto'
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
  outboxRevisionChannel,
  prepareOutboxItems,
  resolveAgentDraftFrom,
  reviseOutboxItems,
  teamScope,
  type AgentClientChannel,
} from '@nessie/team-admin'
import { hasEmailBodyMedia } from '@nessie/team-admin/email-media'
import type { ZodError } from 'zod'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { assertRunWriteReleasable } from '../execute/requester-authority.js'
import { delegatedDraftRequester } from '../delegation/chat-requester.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { type ChannelChecks, agentClientChannels, channelName, chooseAgentChannel, stampClientsRead } from './clients-conversations.js'
import { postOutboxRequestCard } from './outbox-request-card.js'
import { agentEmailMedia } from './email-body-media.js'
import { hashJsonValue } from '../tool-util.js'
import type { WorkReceiptDraft } from '../execute/run-work-state.js'
import { outboxReceipts } from '../work-receipts.js'
export { runClientsOutboxReadTool } from './clients-outbox-read.js'

/*
 * `clients_message_prepare`, `clients_message_revise` and `clients_outbox_read`
 * (docs/standards/clients-outbox.md → "Agent tools"). The agent prepares one
 * message per person and a person sends it; nothing here sends. What is
 * refused is refused structurally — a channel the agent is not on, an address
 * that cannot be sent to, a size — and never because of what a message says.
 */

type ToolResult = { outputPreview: string; workReceipts?: WorkReceiptDraft[] }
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

const callKey = (context: BuiltinToolRuntimeContext, input: Record<string, unknown>) =>
  createHash('sha256').update(JSON.stringify([context.run.id, context.toolCallId ?? input])).digest('hex')

const scopeOf = (context: BuiltinToolRuntimeContext) => ({
  agentId: context.agentId, organizationId: context.channel.organizationId, teamId: resolveRunTeamId(context),
})

/**
 * An Outbox item has no disclosure basis: every member of its channel's team
 * reads it, and a customer once it is sent. So what the run read must be the
 * team's to read (`teamAudienceBeyondTeamReadable`: the team, its public
 * projects and rooms, its team-readable agents), or the person whose live turn
 * this is must be in that team and able to read every other source right now
 * (`assertRunWriteReleasable`). A specialist can trace the same person through
 * the original chat delivery. Scheduled and unattended work still uses only
 * team-readable material.
 */
export const assertOutboxSourcesShareable = async (context: BuiltinToolRuntimeContext, toolName: string) => {
  const draftRequester = await delegatedDraftRequester(context.prisma, context.actorContext, {
    ...scopeOf(context), toolName, runId: context.run.id, rootRunId: context.runContext?.run?.delegationRootRunId,
  })
  await assertRunWriteReleasable(context, {
    toolName, surface: 'the Outbox', outcome: 'nothing was prepared', draftRequester,
  })
  return draftRequester?.userId ?? null
}

const prepareReviewedEmailBodies = async (context: BuiltinToolRuntimeContext, toolName: string,
  bodies: readonly string[]) => {
  const media = agentEmailMedia(context, 'review')
  for (const body of bodies) await media.admit(body)
  const requesterId = await assertOutboxSourcesShareable(context, toolName)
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
  return requesterId
}

export const runClientsMessagePrepareTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolResult> => {
  const parsed = ClientsMessagePrepareInputSchema.safeParse(input)
  if (!parsed.success) throw new Error(invalidInput(parsed.error))
  const args = parsed.data
  const mediaBodies = args.messages.map(message => message.body).filter(hasEmailBodyMedia)
  let delegatedUserId = mediaBodies.length ? null
    : await assertOutboxSourcesShareable(context, CLIENTS_MESSAGE_PREPARE_TOOL_ID)
  const checks: ChannelChecks = new Map()
  const ownerUserId = resolveEffectiveUserId(context)
  const senderContext = { ...scopeOf(context), runId: context.run.id, threadId: context.run.threadId,
    requestedByUserId: context.run.interactive ? ownerUserId : null }
  const liveOwner = context.run.interactive && context.actorContext.actor.actorType === 'user'
    && context.actorContext.actor.actorId === ownerUserId
  const privateFrom = args.privateFrom && ownerUserId ? { address: args.privateFrom, ownerUserId,
    ...(liveOwner ? { requesterMessageId: context.run.messageId } : {}) } : undefined
  if (args.privateFrom && !ownerUserId)
    throw new Error('Preparing from a private address needs its owner as the requester or the owner of the scheduled task.')
  const channel = await chooseAgentChannel(context, args.endpointId,
    (candidate): candidate is OutboxAgentChannel => isOutboxChannel(candidate) && (!args.privateFrom || candidate.provider === 'email'),
    'You were not added to an SMS or email channel, so there is no account a message could leave from.', checks)
  if (mediaBodies.length) {
    if (privateFrom) await resolveAgentDraftFrom(context.prisma, senderContext, privateFrom)
    delegatedUserId = await prepareReviewedEmailBodies(context, CLIENTS_MESSAGE_PREPARE_TOOL_ID,
      channel.provider === 'email' ? mediaBodies : [])
  }
  stampClientsRead(context, [channel])
  const batchKey = args.idempotencyKey ?? callKey(context, input)
  const readableEndpointIds = args.messages.some(message => message.inReplyToMessageId)
    ? (await agentClientChannels(context, 'read')).map(channel => channel.endpointId) : undefined
  const implicitIntentIds = new Set<string>()
  const messages = args.messages.map((message, index) => {
    if (message.intentId || message.replacesItemId || !(args.planningToken || args.idempotencyKey)) return message
    const intentId = createHash('sha256').update(JSON.stringify([batchKey, index])).digest('hex')
    implicitIntentIds.add(intentId)
    return { ...message, intentId }
  })
  const prepared = await context.prisma.$transaction((tx) => prepareOutboxItems(tx, {
    ...senderContext, channel: channel.provider, endpointId: channel.endpointId, messages, privateFrom,
    firstContactOnly: args.firstContactOnly, implicitIntentIds,
    requestedByUserId: delegatedUserId ?? senderContext.requestedByUserId,
    ...(readableEndpointIds ? { readableEndpointIds } : {}),
    now: new Date(), idempotencyKey: batchKey, recheck: checks.get(channel.endpointId),
    request: args.requestId ? { id: args.requestId } : { title: args.request!,
      planningToken: args.planningToken ?? batchKey, allowLegacyReplay: !args.planningToken },
    teamId: channel.teamId,
  })).catch((error: unknown) => { throw refusal(error) })
  // One card per request, in the conversation it came from; a later call adds to the same card's request.
  if (prepared.request.created && !prepared.request.cardMessageId) {
    const card = await postOutboxRequestCard(context, prepared.request)
    if (card) {
      await context.prisma.outboxRequest.update({ where: { id: prepared.request.id },
        data: { cardMessageId: card.messageId } })
    }
  }
  if (!prepared.replayed && (prepared.created.length > 0 || prepared.replaced.length > 0)) {
    await context.realtimeTransport?.publishWs([teamScope(context.channel.organizationId, channel.teamId)], {
      event: 'comms.outbox.updated', data: { action: 'prepared' },
    }).catch(() => undefined)
  }
  const result = {
    added: prepared.replayed ? 0 : prepared.created.length, items: prepared.created,
    replayed: Boolean(prepared.replayed), replaced: prepared.replayed ? [] : prepared.replaced,
    duplicates: prepared.duplicates, outbox: outboxRequestPath(prepared.request.id),
    refused: prepared.refused, requestId: prepared.request.id,
  }
  const sentence = prepared.replayed
    ? 'This is the receipt for an earlier batch. No drafts were added or changed. Count each item ID only once.'
    : prepared.created.length === 0
    ? prepared.replaced.length ? `${prepared.replaced.length} existing draft(s) updated for review.` : 'Nothing new was added.'
    : `${prepared.created.length} ${prepared.created.length === 1 ? 'message waits' : 'messages wait'} in Clients › `
      + `Outbox for “${prepared.request.title}”, from ${args.privateFrom ?? channelName(channel)}. Nothing was sent; a person reviews `
      + 'each one and sends it now or at a time they choose.'
  return { outputPreview: `${JSON.stringify(result)}\n${sentence}${prepared.refused.length > 0
    ? ' Leave blocked addresses out. Retry only corrected entries with this requestId and a new batch key.' : ''}`,
  workReceipts: prepared.replayed ? [] : outboxReceipts(prepared.created, prepared.replaced) }
}

export const runClientsMessageReviseTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolResult> => {
  const parsed = ClientsMessageReviseInputSchema.safeParse(input)
  if (!parsed.success) throw new Error(invalidInput(parsed.error))
  const mediaRevisions = parsed.data.messages.filter(message => hasEmailBodyMedia(message.body))
  if (!mediaRevisions.length) await assertOutboxSourcesShareable(context, CLIENTS_MESSAGE_REVISE_TOOL_ID)
  // Recheck the draft's authoring channel even when a reviewer selected a private From address.
  const checks: ChannelChecks = new Map()
  const channels = await agentClientChannels(context, 'write', false, checks)
  const writable = new Map(channels.map(channel => [channel.endpointId, channel.provider]))
  const writableEndpoints = [...writable.keys()]
  if (mediaRevisions.length) {
    const items = await context.prisma.outboxItem.findMany({
      where: { id: { in: mediaRevisions.map(message => message.itemId) },
        organizationId: context.channel.organizationId, teamId: resolveRunTeamId(context) },
      select: { id: true, endpointId: true, emailSenderEndpointId: true, status: true, revision: true,
        request: { select: { agentId: true } } },
    })
    const byId = new Map(items.map(item => [item.id, item]))
    const revisionChannel = await outboxRevisionChannel(context.prisma, scopeOf(context), items)
    const bodies = mediaRevisions.flatMap(message => {
      const item = byId.get(message.itemId)
      if (!item || item.request?.agentId !== context.agentId
        || writable.get(revisionChannel(item)) !== 'email') return []
      const current = message.expectedRevision === item.revision
      if (item.status === 'to_review' ? !current
        : item.status !== 'with_agent' || message.expectedRevision !== undefined && !current) return []
      return [message.body]
    })
    await prepareReviewedEmailBodies(context, CLIENTS_MESSAGE_REVISE_TOOL_ID, bodies)
  }
  stampClientsRead(context, [{ teamId: resolveRunTeamId(context) }])
  const result = await context.prisma.$transaction((tx) => reviseOutboxItems(tx, scopeOf(context),
    parsed.data.messages, new Date(), { writableEndpoints, checks,
      key: parsed.data.idempotencyKey ?? callKey(context, input) }))
  if (result.revised.length > 0) {
    await context.realtimeTransport?.publishWs([teamScope(context.channel.organizationId, resolveRunTeamId(context))], {
      event: 'comms.outbox.updated', data: { action: 'rewritten' },
    }).catch(() => undefined)
  }
  const { refused, replayed } = result
  const sentence = result.revised.length === 0 ? 'Nothing was rewritten.'
    : `${result.revised.length} rewritten ${result.revised.length === 1 ? 'message is' : 'messages are'} back in `
      + 'To review, beside the person’s note. Nothing was sent.'
  const retry = replayed.length ? ' Earlier revisions are listed under replayed. No new change was made to them.' : ''
  return { outputPreview: `${JSON.stringify({ revised: result.revised, refused, replayed })}\n${sentence}${retry}`,
    workReceipts: outboxReceipts([], result.revised) }
}
