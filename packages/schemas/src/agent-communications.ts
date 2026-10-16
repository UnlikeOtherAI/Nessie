import { AgentMessageNoticeSchema } from './agent-run-notice.js'
import { z } from 'zod'
import { AgentIdSchema, ChannelIdSchema, ThreadIdSchema } from './ids.js'
import { TimestampSchema } from './schema-primitives.js'
import { ChannelDefaultTitleKindSchema } from './team-records.js'

export const AgentCommunicationParticipantSchema = z.object({
  id: AgentIdSchema,
  name: z.string(),
  avatarAttachmentId: z.string().uuid().nullable().optional(),
})
export type AgentCommunicationParticipant = z.infer<typeof AgentCommunicationParticipantSchema>

export const AgentCommunicationSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  lastActivityAt: TimestampSchema,
  participants: z.array(AgentCommunicationParticipantSchema),
  lastMessagePreview: z.string(),
  lastMessageNotice: AgentMessageNoticeSchema.optional(),
  threadId: ThreadIdSchema,
  channel: z.object({
    id: ChannelIdSchema,
    label: z.string(),
    defaultTitleKind: ChannelDefaultTitleKindSchema.nullable().optional(),
  }),
})
export type AgentCommunicationSummary = z.infer<typeof AgentCommunicationSummarySchema>

export const AgentCommunicationMessageSchema = z.object({
  id: z.string(),
  agentId: AgentIdSchema,
  threadId: ThreadIdSchema,
  content: z.string(),
  notice: AgentMessageNoticeSchema.optional(),
  createdAt: TimestampSchema,
})
export const AgentCommunicationDetailSchema = AgentCommunicationSummarySchema.extend({
  messages: z.array(AgentCommunicationMessageSchema),
  outcome: z.enum(['failed', 'cancelled']).optional(),
})
export type AgentCommunicationDetail = z.infer<typeof AgentCommunicationDetailSchema>

export const AgentCommunicationPageSchema = z.object({ items: z.array(AgentCommunicationSummarySchema) })
export type AgentCommunicationPage = z.infer<typeof AgentCommunicationPageSchema>
