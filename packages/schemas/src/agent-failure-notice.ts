import { z } from 'zod'

/** Server-generated copy is a key; clients translate it for the viewer. */
export const AgentFailureNoticeKeySchema = z.enum([
  'skill_unavailable',
  'skill_context_limit',
  'skill_parent_policy',
  'credentials_missing',
  'credentials_scope',
  'auth_permanent',
  'auth',
  'provider_forbidden',
  'rate_limit',
  'root_usage_unknown',
  'requester_identity',
  'identity_authority_unavailable',
  'billing',
  'billing_configuration',
  'provider_connection_unavailable',
  'context_overflow',
  'transient',
  'overloaded',
  'model_not_found',
  'content_filter',
  'private_agent_placement',
  'global_agent_placement',
  'format',
  'empty_response',
  'provider_output_limit',
  'unknown',
  'provider_rejected',
  'image_rejected',
  'timeout',
  'credits_exhausted',
  'root_allowance_exhausted',
  'root_input_allowance',
  'local_inference',
  'local_source_permission',
  'local_configuration',
  'local_endpoint_unavailable',
  'local_endpoint_protocol',
  'local_response_too_large',
  'local_context_overflow',
  'local_receipt_missing',
  'local_connection_lost',
  'local_pickup_deadline',
  'local_generation_deadline',
  // Claude Code or Codex on the computer refused the turn (executor docs/local-cli-engines.md §3).
  'local_cli_signed_out',
  'local_cli_not_installed',
  'local_cli_unsupported',
  'local_cli_stopped',
  'local_cli_incomplete',
  'local_cli_changed',
  // A call or a model that showed no sign of life for the whole idle limit.
  'work_idle',
  // The run's retained tool originals could not fit its evidence allowance even after retiring old ones.
  'context_evidence_capacity',
])
export type AgentFailureNoticeKey = z.infer<typeof AgentFailureNoticeKeySchema>
export const AgentFailureNoticeSchema = z.object({
  key: AgentFailureNoticeKeySchema,
  provider: z.string().optional(),
  model: z.string().optional(),
  /** `work_idle`: the agent that stopped waiting, what it waited on, and the limit in minutes. */
  agent: z.string().optional(),
  subject: z.string().optional(),
  minutes: z.number().int().positive().optional(),
  /** `local_cli_*`: the computer the engine (`subject`) is on, and the command that signs it in. */
  computer: z.string().optional(),
  command: z.string().optional(),
})
export type AgentFailureNotice = z.infer<typeof AgentFailureNoticeSchema>

export const readAgentFailureNotice = (metadata: unknown): AgentFailureNotice | null => {
  const parsed = z.object({ agentFailureNotice: AgentFailureNoticeSchema }).safeParse(metadata)
  if (parsed.success) return parsed.data.agentFailureNotice
  return metadata && typeof metadata === 'object' && 'agentFailureNotice' in metadata
    ? { key: 'unknown' } : null
}
