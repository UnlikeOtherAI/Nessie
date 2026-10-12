import { z } from 'zod'

export const SYSTEM_TOOL_FEEDBACK_TOOL_ID = 'system_tool_feedback'
export const SYSTEM_TOOL_FEEDBACK_EMBED_TOPIC = 'system-tool-feedback.embed'
export const SYSTEM_TOOL_FEEDBACK_INSTRUCTION = 'When unclear Nessie system-tool procedures or app/MCP connection steps waste substantial time or tokens, call system_tool_feedback with the missing guidance, discovery and wasted effort; report procedures only, never users, company-proprietary or private data, secrets or connected-app internals.'

export const SystemToolFeedbackInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  expected: z.string().trim().min(1).max(2000),
  discovered: z.string().trim().min(1).max(2000),
  effort: z.string().trim().min(1).max(1000),
  tools: z.array(z.string().trim().min(1).max(100)).min(1).max(20),
  suggestedFix: z.string().trim().max(2000).optional(),
}).strict()

export const SystemToolFeedbackEmbedPayloadSchema = z.object({
  reportId: z.string().uuid(),
  embeddingModel: z.string().optional(),
}).strict()

export const SystemToolFeedbackQuerySchema = z.object({
  query: z.string().trim().max(500).default(''),
  tool: z.string().trim().max(100).default(''),
  status: z.enum(['all', 'pending', 'indexed', 'failed']).default('all'),
  sort: z.enum(['newest', 'oldest', 'similarity']).default('newest'),
  similarTo: z.string().uuid().optional(),
  minimumSimilarity: z.coerce.number().min(0).max(1).default(0.7),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
}).strict()

export const SystemToolFeedbackReportSchema = SystemToolFeedbackInputSchema.extend({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  teamId: z.string().uuid().nullable(),
  agentId: z.string().uuid(),
  runId: z.string().uuid().nullable(),
  voiceSessionId: z.string().uuid().nullable(),
  userId: z.string().uuid().nullable(),
  createdAt: z.string(),
  embeddingStatus: z.enum(['pending', 'indexed', 'failed']),
  embeddingModel: z.string().nullable(),
  similarity: z.number().nullable(),
})
export const SystemToolFeedbackListSchema = z.object({
  reports: z.array(SystemToolFeedbackReportSchema),
  total: z.number().int(),
  semanticAvailable: z.boolean(),
})
export type SystemToolFeedbackInput = z.infer<typeof SystemToolFeedbackInputSchema>
export type SystemToolFeedbackReport = z.infer<typeof SystemToolFeedbackReportSchema>
export type SystemToolFeedbackQuery = z.infer<typeof SystemToolFeedbackQuerySchema>

export type SystemToolFeedbackList = z.infer<typeof SystemToolFeedbackListSchema>
