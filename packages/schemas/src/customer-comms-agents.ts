import { z } from 'zod'
import { MAX_PAGE_LIMIT } from '@nessie/executor-protocol/api'

import { AgentVisibilitySchema, ChannelRecordSchema } from './team-records.js'

/**
 * Agents on a Clients channel (docs/plans/2026-09-28-comms/meta-channel-agents.md).
 * One access row gives an agent a channel; at most one agent per channel is in
 * `draft` or `auto`, the role that customers' messages wake.
 */
export const CommsAgentModeSchema = z.enum(['on_request', 'draft', 'auto'])
export type CommsAgentMode = z.infer<typeof CommsAgentModeSchema>
/** Ordinary Clients email prepares drafts; a legacy auto row grants no standing send authority. */
export const EmailCommsAgentModeSchema = z.enum(['on_request', 'draft'])

/** The run purpose of a customer's wake. */
export const CLIENTS_REPLY_PURPOSE = 'clients.reply'

export const COMMS_AGENT_WAKE_TOPIC = 'comms.agent.wake'
export const CommsAgentWakeJobPayloadSchema = z.object({
  conversationId: z.string().uuid(),
  /** Server-created Share answer wake; ordinary resume requests never supply this. */
  questionAnswerId: z.string().uuid().optional(),
  /** Server-created customer-service result wake (docs/standards/clients-services.md). */
  serviceRequestId: z.string().uuid().optional(),
})
export type CommsAgentWakeJobPayload = z.infer<typeof CommsAgentWakeJobPayloadSchema>

/** Automatic replies one conversation may receive before it pauses for a person. */
export const CLIENTS_AGENT_REPLY_CAPS = { perConversationPerHour: 8, perConversationPerDay: 30 } as const

export const CommsEndpointAgentSchema = z.object({
  agentId: z.string().uuid(),
  name: z.string(),
  visibility: AgentVisibilitySchema,
  mode: CommsAgentModeSchema,
  /** False when the person who set this role no longer manages the channel. */
  authorized: z.boolean(),
  questionChannelId: z.string().uuid().nullable().default(null),
  questionToolPolicy: z.enum(['default', 'enabled', 'disabled']).default('default'),
  questionChannels: z.array(z.object({ id: z.string().uuid(), label: z.string(), project: z.string() })).default([]),
})
export type CommsEndpointAgent = z.infer<typeof CommsEndpointAgentSchema>

export const CommsEndpointAgentsSchema = z.object({
  agents: z.array(CommsEndpointAgentSchema),
  roomChannelId: z.string().uuid().nullable(),
})
export type CommsEndpointAgents = z.infer<typeof CommsEndpointAgentsSchema>

/** Agents the viewer may see that are eligible and not yet on the channel. */
export const CommsEndpointAgentCandidatesSchema = z.object({
  agents: z.array(z.object({
    agentId: z.string().uuid(), name: z.string(), visibility: AgentVisibilitySchema,
  })),
})
export type CommsEndpointAgentCandidates = z.infer<typeof CommsEndpointAgentCandidatesSchema>

export const CommsEndpointAgentInputSchema = z.object({
  mode: CommsAgentModeSchema,
  questionChannelId: z.string().uuid().nullable().optional(),
}).strict()
export type CommsEndpointAgentInput = z.infer<typeof CommsEndpointAgentInputSchema>

export const ClientsAskInputSchema = z.object({
  replyToken: z.string().max(1000), question: z.string().trim().min(1).max(2000),
}).strict()

export const CommsAutomationStateSchema = z.enum([
  'off', 'on', 'working', 'awaiting_approval',
  'paused_by_person', 'paused_by_agent', 'paused_limit', 'paused_authority',
])
export type CommsAutomationState = z.infer<typeof CommsAutomationStateSchema>

/** Whether an agent answers a conversation, derived on read. */
export const CommsAutomationSchema = z.object({
  state: CommsAutomationStateSchema,
  agent: z.object({ id: z.string().uuid(), name: z.string() }).nullable(),
  mode: CommsAgentModeSchema.nullable(),
  /** The agent's own words when it asked for help. */
  detail: z.string().nullable(),
  /** Where the agent's work on this conversation can be read. */
  activity: z.object({
    channelId: z.string().uuid(), threadId: z.string().uuid(),
  }).nullable(),
  canResume: z.boolean(),
})
export type CommsAutomation = z.infer<typeof CommsAutomationSchema>

/** The read-only internal activity surface belonging to one Clients account. */
export const CommsAccountActivitySchema = z.object({
  label: z.string(), channel: ChannelRecordSchema,
  threadId: z.string().uuid(), agentId: z.string().uuid().nullable(),
}).strict()
export type CommsAccountActivity = z.infer<typeof CommsAccountActivitySchema>

/** Metadata only: internal kickoff prompts never appear in an account's history. */
export const CommsActivityThreadSchema = z.object({
  id: z.string().uuid(), title: z.string().nullable(), createdAt: z.string().datetime(),
  lastUpdateAt: z.string().datetime().nullable(),
}).strict()
export type CommsActivityThread = z.infer<typeof CommsActivityThreadSchema>
export const CommsActivityHistorySchema = z.object({
  label: z.string(), threads: z.array(CommsActivityThreadSchema).max(MAX_PAGE_LIMIT),
}).strict()
export type CommsActivityHistory = z.infer<typeof CommsActivityHistorySchema>
