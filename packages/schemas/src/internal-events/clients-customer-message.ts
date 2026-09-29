import { z } from 'zod'

import { defineInternalEvent } from '../internal-event-definition.js'

/**
 * A customer's new message on a Clients channel wakes the channel's
 * responding agent (docs/plans/2026-09-28-comms/event-triggers.md §7). The
 * agent answers from the endpoint's activity room, one thread per
 * conversation, as itself; what the customer wrote reaches it only through
 * `clients_read`, quoted and framed — neither the payload nor the summary
 * carries it.
 */

/** The run purpose of a customer's wake: the send gate and serialization key on it. */
export const CLIENTS_REPLY_PURPOSE = 'clients.reply'

/** `suggest`: a person approves every reply. `automatic`: the agent replies on its own. */
export const ClientsResponseModeSchema = z.enum(['suggest', 'automatic'])
export type ClientsResponseMode = z.infer<typeof ClientsResponseModeSchema>

export const ClientsCustomerMessagePayloadSchema = z.object({
  conversationId: z.string().uuid(),
  endpointId: z.string().uuid(),
  provider: z.enum(['facebook', 'instagram', 'email']),
}).strict()
export type ClientsCustomerMessagePayload = z.infer<typeof ClientsCustomerMessagePayloadSchema>

export const ClientsCustomerMessageSummarySchema = z.object({
  conversationId: z.string().uuid(),
  endpointId: z.string().uuid(),
  messageId: z.string().uuid(),
}).strict()

export const CLIENTS_CUSTOMER_MESSAGE_SKIP_SENTENCES = {
  person_owns: 'A person is handling this conversation, so the agent was not woken.',
  paused: 'Automatic replies to this conversation are paused, so the agent was not woken.',
  channel_not_sending: 'This channel is not sending replies, so the agent was not woken.',
  needs_routing: 'This conversation is waiting to be routed, so the agent was not woken.',
  limit_reached: 'The agent already replied as often as a conversation allows; automatic replies are paused '
    + 'and a person has been told.',
  no_longer_owed: 'Every message was answered before the run started, so it did nothing.',
} as const

export type ClientsCustomerMessageSkipReason = keyof typeof CLIENTS_CUSTOMER_MESSAGE_SKIP_SENTENCES

export const CLIENTS_CUSTOMER_MESSAGE_EVENT = defineInternalEvent({
  name: 'clients.customer_message',
  labelKey: 'internalEvents.clients.customer_message.label',
  descriptionKey: 'internalEvents.clients.customer_message.description',
  description: 'Wakes the agent for every new customer message on one Facebook or Instagram channel, in that '
    + 'conversation\'s own thread.',
  purpose: CLIENTS_REPLY_PURPOSE,
  payloadSchema: ClientsCustomerMessagePayloadSchema,
  summarySchema: ClientsCustomerMessageSummarySchema,
  scope: { kind: 'comms_endpoint', configKey: 'endpointId' },
  threads: 'per_subject',
  subjectNoun: 'conversation',
  // A stranger may write as often as they like; replies are capped by the
  // send's claim, and runs by this.
  subjectWakeLimits: { perHour: 12, perDay: 40 },
  trust: 'untrusted',
  toolCategories: { clients: 'all', knowledge: 'safe_only' },
  // It reads the platform's own documentation and records no source, so what
  // it returned could reach a customer without anyone seeing where it came from.
  excludedTools: ['document_read'],
  targetChannel: 'event_owned',
  config: {
    endpointId: z.string().uuid().describe('The Clients channel (a Facebook or Instagram endpoint) the agent answers.'),
    mode: ClientsResponseModeSchema.describe(
      'suggest: the agent drafts a reply to every new customer message and a person approves each one. '
      + 'automatic: it replies on its own and hands over when it cannot help.'),
    instructions: z.object({
      general: z.string().trim().min(1).max(4_000)
        .describe('What the agent should know about answering this channel.'),
    }).strict().optional().describe('Standing instructions, shown in every wake.'),
  },
  result: null,
  oneLivePerScope: true,
  skipReasons: CLIENTS_CUSTOMER_MESSAGE_SKIP_SENTENCES,
})
