type ToolReceipt = {
  inputSummary: string
  outputPreview: string | null
  success: boolean | null
  toolName: string
}

// Only protocol enums enter the report. Tool arguments, previews, messages,
// identifiers and unexpected values can contain credentials or private content.
const reasons: ReadonlySet<string> = new Set([
  'wrong_namespace', 'unknown_id', 'reference_only', 'schema_too_large',
  'unknown_tool', 'agent_policy_denied', 'personal_assistant_only', 'shared_agent_only',
  'live_requester_required', 'tool_not_granted', 'parent_agent_subtask_denied',
  'global_agent_handoff_denied', 'auto_review_denied', 'approval_required', 'explicit_policy_deny',
  'private_conversation_disclosure_required', 'tool_arguments_invalid', 'attachment_unavailable',
  'ticket_work_standing', 'clients_reply_confined', 'internal_event_confined',
  'clients_service_confined', 'browser_grant_revoked',
])

const object = (text: string | null): Record<string, unknown> | null => {
  if (!text || text.length > 16_384) return null
  try {
    const value: unknown = JSON.parse(text)
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown> : null
  } catch { return null }
}

/** Content-free receipts keep a failed guide distinct from a failed load. */
export const multiSmokeToolDiagnostics = (calls: readonly ToolReceipt[]): string => JSON.stringify({
  count: calls.length,
  calls: calls.slice(0, 10).map(call => {
    const input = object(call.inputSummary)
    const output = object(call.outputPreview)
    return {
      tool: ['tool_catalog', 'channel_list'].includes(call.toolName) ? call.toolName : 'unexpected',
      ...(call.toolName === 'tool_catalog'
        ? { action: input?.action === 'open' || input?.action === 'load' ? input.action : 'unexpected' } : {}),
      success: call.success,
      ...(call.success !== true ? {
        reason: typeof output?.reason === 'string' && reasons.has(output.reason) ? output.reason : 'unclassified',
        format: output ? 'json_object' : 'unstructured',
      } : {}),
    }
  }),
  omitted: Math.max(0, calls.length - 10),
})
