import { z } from 'zod'
import { SiteAgentHostResourceReferenceSchema } from './site-agent-host-resource.js'

export const SiteAgentHostMessageSchema = z.object({
  role: z.enum(['user', 'assistant']), content: z.string().max(4000),
  cards:z.array(SiteAgentHostResourceReferenceSchema).min(1).max(4).optional(),
}).strict().refine((message)=> (!message.cards || message.role === 'assistant')
  && (Boolean(message.content.trim()) || Boolean(message.cards?.length)))
export const SiteAgentHostConversationSummarySchema = z.object({
  id: z.string().uuid(), title: z.string().min(1).max(120), updatedAt: z.string().datetime(),
  activityVersion: z.number().int().nonnegative(), readVersion: z.number().int().nonnegative(),
}).strict().refine((value) => value.readVersion <= value.activityVersion)
export const SiteAgentHostConversationListSchema = z.object({
  conversations: z.array(SiteAgentHostConversationSummarySchema).max(50),
  nextCursor: z.string().max(256).nullable(), unreadCount: z.number().int().nonnegative(),
}).strict()
export const SiteAgentHostTranscriptSchema = z.object({
  messages: z.array(SiteAgentHostMessageSchema).max(125), nextCursor: z.string().uuid().nullable(),
  activityVersion: z.number().int().nonnegative(), runningElsewhere: z.boolean(), interrupted: z.boolean(),
}).strict()
export const SiteAgentHostTurnSchema = z.object({
  conversationId: z.string().uuid(), turnId: z.string().uuid(),
  status: z.enum(['running', 'completed', 'needs_input', 'stopped', 'interrupted']),
}).strict()
