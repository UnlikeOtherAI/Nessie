import { CLIENTS_AGENT_REPLY_CAPS } from '@nessie/schemas'
import {
  resolveCommsSmsRuntime, smsAgentPrepaidAuthority, smsReplyDependencies, SmsDomainError, startCommsSmsConversation,
} from '@nessie/team-admin'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { agentClientChannels, channelName } from './clients-conversations.js'
import { clientsReplySendKey } from './clients-reply-token.js'
import { CLIENTS_NOT_SENT, roleStillAuthorized } from './clients-tools.js'

const TextSchema = z.object({
  endpointId: z.string().max(100).optional(),
  to: z.string().trim().min(1).max(32),
  text: z.string().trim().min(1).max(1_600),
}).strict()

const refusal = (code: string): string => {
  switch (code) {
    case 'ADDRESS_INVALID':
      return 'That is not a mobile number in international form. Write it with its country code, like +447700900123.'
    case 'MESSAGE_TOO_LONG':
      return 'The text is too long for SMS (at most 1,600 characters). Shorten it.'
    case 'DELIVERY_UNKNOWN':
      return 'The text may or may not have been delivered. Do not send it again.'
    case 'REPLY_LIMIT_REACHED':
      return 'Agents have already sent as many texts to this customer as they may for now. Hand it to a person.'
    default:
      return CLIENTS_NOT_SENT
  }
}

/**
 * `clients_text`: the agent texts a customer first from an SMS channel it was added to. The send is the reply's
 * own (`startCommsSmsConversation`): the channel role, its grantor's standing, the conversation fences, the agent
 * limits, the prepaid hold and the destination check; the run's gate has already had a person approve it.
 */
export const runClientsTextTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<{ outputPreview: string }> => {
  const args = TextSchema.parse(input)
  const sms = (await agentClientChannels(context)).filter((channel) => channel.provider === 'sms')
  const channel = args.endpointId ? sms.find((row) => row.endpointId === args.endpointId)
    : sms.length === 1 ? sms[0] : undefined
  if (!channel) {
    throw new Error(sms.length === 0 ? 'You were not added to an SMS channel, so you cannot text a customer.'
      : args.endpointId ? 'That is not an SMS channel you were added to.'
        : `Say which SMS channel to send from: ${sms.map((row) => `${row.endpointId} (${channelName(row)})`).join(', ')}.`)
  }
  if (!context.toolCallId) throw new Error(CLIENTS_NOT_SENT)
  const runtime = context.commsSmsRuntime !== undefined ? context.commsSmsRuntime
    : resolveCommsSmsRuntime({ prisma: context.prisma, env: process.env, warn: () => undefined })
  if (!runtime) throw new Error('SMS is not configured on this deployment, so nothing can be sent.')
  const send = {
    organizationId: context.channel.organizationId,
    idempotencyKey: clientsReplySendKey(context.run.id, context.toolCallId),
    body: args.text,
    author: { kind: 'agent' as const, agentId: context.agentId },
    authorize: () => roleStillAuthorized(context, channel),
    limits: {
      perHour: CLIENTS_AGENT_REPLY_CAPS.perConversationPerHour, perDay: CLIENTS_AGENT_REPLY_CAPS.perConversationPerDay,
    },
    prepaid: await smsAgentPrepaidAuthority(context.prisma, { organizationId: context.channel.organizationId,
      endpointId: channel.endpointId, agentId: context.agentId, provider: runtime.provider }),
  }
  try {
    const started = await startCommsSmsConversation(context.prisma, { ...send, endpointId: channel.endpointId,
      to: args.to }, smsReplyDependencies(runtime, send))
    if (started.existing) {
      return { outputPreview: `This number already has a conversation on ${channelName(channel)}: `
        + `${started.conversationId}. Nothing was sent. Read it with clients_read and reply there.` }
    }
    return { outputPreview: started.deliveryState === 'sent'
      ? `Sent. The conversation is ${started.conversationId}.`
      : `The text may or may not have been delivered. Do not send it again. The conversation is ${started.conversationId}.` }
  } catch (error) {
    if (error instanceof SmsDomainError) throw new Error(refusal(error.code))
    throw error
  }
}
