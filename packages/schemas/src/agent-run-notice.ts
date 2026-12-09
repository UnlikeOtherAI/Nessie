import { z } from 'zod'
import { AgentFailureNoticeSchema, readAgentFailureNotice } from './agent-failure-notice.js'
import { isPersonAuthoredMessageMetadata } from '@nessie/executor-protocol/messaging'

const envelope = { version: z.literal(1), partial: z.boolean() }
export const AgentRunNoticeSchema = z.discriminatedUnion('key', [
  z.object({ ...envelope, key: z.literal('budget'), reason: z.enum([
    'iteration_limit', 'tool_call_limit', 'time_limit', 'token_limit', 'cost_limit',
    'org_budget_blocked', 'repeated_tool_calls', 'root_allowance',
  ]), iterations: z.number(), toolCalls: z.number(), seconds: z.number(), tokens: z.number(),
  // Only `token_limit` is still written. The other reasons and this flag are read from older messages.
  rootInputAllowanceDenied: z.boolean().optional(), continuation: z.enum(['auto', 'reply', 'none']),
  part: z.number().optional() }),
  // `no_progress`: the run paused itself after condensations with nothing new saved.
  z.object({ ...envelope, key: z.literal('paused'), continuable: z.boolean(),
    reason: z.literal('no_progress').optional() }),
  z.object({ ...envelope, key: z.literal('cancelled') }),
  // The model service has been too busy to answer for two hours; the run keeps waiting.
  z.object({ ...envelope, key: z.literal('provider_wait') }),
  z.object({ ...envelope, key: z.literal('approval_tool'), toolName: z.string() }),
  z.object({ ...envelope, key: z.literal('email_review_closed'), outcome: z.literal('expired') }),
  z.object({ ...envelope, key: z.literal('approval_review'), toolName: z.string(), reason: z.string() }),
  z.object({ ...envelope, key: z.literal('approval_review_unavailable'), toolName: z.string() }),
  z.object({ ...envelope, key: z.literal('approval_review_unreliable'), toolName: z.string() }),
  z.object({ ...envelope, key: z.literal('approval_ticket') }),
  z.object({ ...envelope, key: z.literal('deepcrm_approval'), toolName: z.string() }),
  z.object({ ...envelope, key: z.literal('deepcrm_confirm'), toolName: z.string() }),
  z.object({ ...envelope, key: z.literal('access'), resourceRef: z.string(), operation: z.string() }),
])
export type AgentRunNotice = z.infer<typeof AgentRunNoticeSchema>
export const AgentMessageNoticeSchema = z.union([AgentFailureNoticeSchema, AgentRunNoticeSchema])
export type AgentMessageNotice = z.infer<typeof AgentMessageNoticeSchema>

/** Only the explicit new notice envelope opts historical stop/card rows into localization. */
export const readAgentMessageNotice = (metadata: unknown): AgentMessageNotice | null => {
  const failure = readAgentFailureNotice(metadata)
  if (failure) return failure
  if (!metadata || typeof metadata !== 'object') return null
  const record = metadata as Record<string, unknown>
  const presentation = AgentMessageNoticeSchema.safeParse(record.agentPresentationNotice)
  if (presentation.success) return presentation.data
  for (const value of [record.runStop, record.approvalGate, record.accessNotice]) {
    const entry = value && typeof value === 'object' && 'notice' in value ? value.notice : undefined
    const parsed = AgentRunNoticeSchema.safeParse(entry)
    if (parsed.success) return parsed.data
    if (entry && typeof entry === 'object' && 'version' in entry && entry.version === 1) return { key: 'unknown' }
  }
  return null
}

export const agentNoticePreservesContent = (notice: AgentMessageNotice): boolean =>
  'version' in notice && notice.partial

/** Delegated owner posts retain attribution, but ordinary human content never opts in. */
export const readAgentMessageNoticeForMessage = (message: {
  role: string; metadata?: unknown;
}): AgentMessageNotice | null => {
  const notice = readAgentMessageNotice(message.metadata)
  if (!notice || isPersonAuthoredMessageMetadata(message.metadata)) return null
  if (message.role === 'assistant') return notice
  if (message.role !== 'user' || !('version' in notice)) return null
  return z.object({ delegatedByAgentId: z.string().uuid(), delegatedFromRunId: z.string().uuid() })
    .safeParse(message.metadata).success ? notice : null
}
