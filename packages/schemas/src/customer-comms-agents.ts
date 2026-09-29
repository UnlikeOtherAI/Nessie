import { z } from 'zod'

import { ClientsResponseModeSchema } from './internal-events/clients-customer-message.js'
import { SocialCommentModeSchema } from './internal-events/social-page-comment.js'
import { AgentVisibilitySchema } from './team-records.js'

/**
 * Agents on a Clients channel (docs/plans/2026-09-28-comms/event-triggers.md §7).
 * A channel's responding agent is the agent holding its one live `event`
 * trigger on `clients.customer_message`; the trigger's `mode` says how far it
 * goes alone. There is no access record: an agent asked by a person acts
 * within that person's reach.
 */
export {
  CLIENTS_REPLY_PURPOSE,
  ClientsResponseModeSchema,
  type ClientsResponseMode,
} from './internal-events/clients-customer-message.js'

export const COMMS_AGENT_WAKE_TOPIC = 'comms.agent.wake'
export const CommsAgentWakeJobPayloadSchema = z.object({ conversationId: z.string().uuid() })
export type CommsAgentWakeJobPayload = z.infer<typeof CommsAgentWakeJobPayloadSchema>

/** Automatic replies one conversation may receive before it pauses for a person. */
export const CLIENTS_AGENT_REPLY_CAPS = { perConversationPerHour: 8, perConversationPerDay: 30 } as const

/** The responding agent's trigger: `live` (on), `paused` (a person stopped it), `stopped` (its health stopped it). */
export const ClientsTriggerStateSchema = z.enum(['live', 'paused', 'stopped'])
export type ClientsTriggerState = z.infer<typeof ClientsTriggerStateSchema>

export const ClientsRespondingAgentSchema = z.object({
  triggerId: z.string().uuid(),
  agentId: z.string().uuid(),
  name: z.string(),
  visibility: AgentVisibilitySchema,
  mode: ClientsResponseModeSchema,
  /** The standing instructions shown in every wake, when a person wrote any. */
  instructions: z.object({ general: z.string() }).nullable(),
  state: ClientsTriggerStateSchema,
  healthReason: z.string().nullable(),
  healthDetail: z.string().nullable(),
  /** The person whose standing the wake re-checks, and whether it still holds. */
  installedBy: z.object({ userId: z.string().uuid(), authorized: z.boolean() }),
  /** The trigger's page, for a viewer the trigger reader admits. */
  triggerPath: z.string().nullable(),
})
export type ClientsRespondingAgent = z.infer<typeof ClientsRespondingAgentSchema>

export const ClientsRespondingAgentRecordSchema = z.object({
  agent: ClientsRespondingAgentSchema.nullable(),
  roomChannelId: z.string().uuid().nullable(),
})
export type ClientsRespondingAgentRecord = z.infer<typeof ClientsRespondingAgentRecordSchema>

export const ClientsRespondingAgentInputSchema = z.object({
  agentId: z.string().uuid(),
  mode: ClientsResponseModeSchema,
  instructions: z.object({ general: z.string().trim().min(1).max(4_000) }).strict().nullable().optional(),
}).strict()
export type ClientsRespondingAgentInput = z.infer<typeof ClientsRespondingAgentInputSchema>

export const ClientsRespondingAgentStopInputSchema = z.object({ stop: z.literal(true) }).strict()

/**
 * A Facebook or Instagram channel's comment agent: the agent holding its one
 * live `event` trigger on `social.page_comment`, read and chosen on the
 * channel's page beside the responding agent. The same record; `mode` is the
 * comment trigger's (`suggest`: a person approves every public reply).
 */
export const ClientsCommentAgentSchema = ClientsRespondingAgentSchema.extend({ mode: SocialCommentModeSchema })
export type ClientsCommentAgent = z.infer<typeof ClientsCommentAgentSchema>

export const ClientsCommentAgentRecordSchema = z.object({ agent: ClientsCommentAgentSchema.nullable() })
export type ClientsCommentAgentRecord = z.infer<typeof ClientsCommentAgentRecordSchema>

export const ClientsCommentAgentInputSchema = z.object({
  agentId: z.string().uuid(),
  mode: SocialCommentModeSchema,
  instructions: z.object({ general: z.string().trim().min(1).max(4_000) }).strict().nullable().optional(),
}).strict()
export type ClientsCommentAgentInput = z.infer<typeof ClientsCommentAgentInputSchema>

/** Agents the viewer may see that could answer the channel. */
export const CommsEndpointAgentCandidatesSchema = z.object({
  agents: z.array(z.object({
    agentId: z.string().uuid(), name: z.string(), visibility: AgentVisibilitySchema,
  })),
})
export type CommsEndpointAgentCandidates = z.infer<typeof CommsEndpointAgentCandidatesSchema>

export const CommsAutomationStateSchema = z.enum([
  'off', 'on', 'working', 'awaiting_approval',
  'paused_by_person', 'paused_by_agent', 'paused_limit', 'trigger_paused',
])
export type CommsAutomationState = z.infer<typeof CommsAutomationStateSchema>

/** Whether an agent answers a conversation, derived on read. */
export const CommsAutomationSchema = z.object({
  state: CommsAutomationStateSchema,
  agent: z.object({ id: z.string().uuid(), name: z.string() }).nullable(),
  mode: ClientsResponseModeSchema.nullable(),
  /** The agent's own words when it asked for help. */
  detail: z.string().nullable(),
  /** Where the agent's work on this conversation can be read. */
  activity: z.object({
    channelId: z.string().uuid(), threadId: z.string().uuid(),
  }).nullable(),
  canResume: z.boolean(),
  /** `trigger_paused`: the sentence the trigger's health reads as, for the line. */
  triggerNotice: z.string().nullable().default(null),
  /** `trigger_paused`: the health reason, so the line reads it in the viewer's language. */
  triggerHealthReason: z.string().nullable().default(null),
})
export type CommsAutomation = z.infer<typeof CommsAutomationSchema>
