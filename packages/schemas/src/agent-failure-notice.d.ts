import { z } from 'zod';
/** Server-generated copy is a key; clients translate it for the viewer. */
export declare const AgentFailureNoticeKeySchema: z.ZodEnum<["skill_unavailable", "skill_context_limit", "skill_parent_policy", "credentials_missing", "credentials_scope", "auth_permanent", "auth", "provider_forbidden", "rate_limit", "root_usage_unknown", "requester_identity", "identity_authority_unavailable", "billing", "billing_configuration", "provider_connection_unavailable", "context_overflow", "transient", "overloaded", "model_not_found", "content_filter", "private_agent_placement", "global_agent_placement", "format", "empty_response", "provider_output_limit", "unknown", "provider_rejected", "image_rejected", "timeout", "credits_exhausted", "root_allowance_exhausted", "root_input_allowance", "local_inference", "local_source_permission", "local_configuration", "local_endpoint_unavailable", "local_endpoint_protocol", "local_response_too_large", "local_context_overflow", "local_receipt_missing", "local_connection_lost", "local_pickup_deadline", "local_generation_deadline", "local_cli_signed_out", "local_cli_not_installed", "local_cli_unsupported", "local_cli_stopped", "local_cli_incomplete", "local_cli_changed", "work_idle", "context_evidence_capacity"]>;
export type AgentFailureNoticeKey = z.infer<typeof AgentFailureNoticeKeySchema>;
export declare const AgentFailureNoticeSchema: z.ZodObject<{
    key: z.ZodEnum<["skill_unavailable", "skill_context_limit", "skill_parent_policy", "credentials_missing", "credentials_scope", "auth_permanent", "auth", "provider_forbidden", "rate_limit", "root_usage_unknown", "requester_identity", "identity_authority_unavailable", "billing", "billing_configuration", "provider_connection_unavailable", "context_overflow", "transient", "overloaded", "model_not_found", "content_filter", "private_agent_placement", "global_agent_placement", "format", "empty_response", "provider_output_limit", "unknown", "provider_rejected", "image_rejected", "timeout", "credits_exhausted", "root_allowance_exhausted", "root_input_allowance", "local_inference", "local_source_permission", "local_configuration", "local_endpoint_unavailable", "local_endpoint_protocol", "local_response_too_large", "local_context_overflow", "local_receipt_missing", "local_connection_lost", "local_pickup_deadline", "local_generation_deadline", "local_cli_signed_out", "local_cli_not_installed", "local_cli_unsupported", "local_cli_stopped", "local_cli_incomplete", "local_cli_changed", "work_idle", "context_evidence_capacity"]>;
    provider: z.ZodOptional<z.ZodString>;
    model: z.ZodOptional<z.ZodString>;
    /** `work_idle`: the agent that stopped waiting, what it waited on, and the limit in minutes. */
    agent: z.ZodOptional<z.ZodString>;
    subject: z.ZodOptional<z.ZodString>;
    minutes: z.ZodOptional<z.ZodNumber>;
    /** `local_cli_*`: the computer the engine (`subject`) is on, and the command that signs it in. */
    computer: z.ZodOptional<z.ZodString>;
    command: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    key: "unknown" | "skill_unavailable" | "skill_context_limit" | "skill_parent_policy" | "credentials_missing" | "credentials_scope" | "auth_permanent" | "auth" | "provider_forbidden" | "rate_limit" | "root_usage_unknown" | "requester_identity" | "identity_authority_unavailable" | "billing" | "billing_configuration" | "provider_connection_unavailable" | "context_overflow" | "transient" | "overloaded" | "model_not_found" | "content_filter" | "private_agent_placement" | "global_agent_placement" | "format" | "empty_response" | "provider_output_limit" | "provider_rejected" | "image_rejected" | "timeout" | "credits_exhausted" | "root_allowance_exhausted" | "root_input_allowance" | "local_inference" | "local_source_permission" | "local_configuration" | "local_endpoint_unavailable" | "local_endpoint_protocol" | "local_response_too_large" | "local_context_overflow" | "local_receipt_missing" | "local_connection_lost" | "local_pickup_deadline" | "local_generation_deadline" | "local_cli_signed_out" | "local_cli_not_installed" | "local_cli_unsupported" | "local_cli_stopped" | "local_cli_incomplete" | "local_cli_changed" | "work_idle" | "context_evidence_capacity";
    provider?: string | undefined;
    agent?: string | undefined;
    model?: string | undefined;
    subject?: string | undefined;
    computer?: string | undefined;
    minutes?: number | undefined;
    command?: string | undefined;
}, {
    key: "unknown" | "skill_unavailable" | "skill_context_limit" | "skill_parent_policy" | "credentials_missing" | "credentials_scope" | "auth_permanent" | "auth" | "provider_forbidden" | "rate_limit" | "root_usage_unknown" | "requester_identity" | "identity_authority_unavailable" | "billing" | "billing_configuration" | "provider_connection_unavailable" | "context_overflow" | "transient" | "overloaded" | "model_not_found" | "content_filter" | "private_agent_placement" | "global_agent_placement" | "format" | "empty_response" | "provider_output_limit" | "provider_rejected" | "image_rejected" | "timeout" | "credits_exhausted" | "root_allowance_exhausted" | "root_input_allowance" | "local_inference" | "local_source_permission" | "local_configuration" | "local_endpoint_unavailable" | "local_endpoint_protocol" | "local_response_too_large" | "local_context_overflow" | "local_receipt_missing" | "local_connection_lost" | "local_pickup_deadline" | "local_generation_deadline" | "local_cli_signed_out" | "local_cli_not_installed" | "local_cli_unsupported" | "local_cli_stopped" | "local_cli_incomplete" | "local_cli_changed" | "work_idle" | "context_evidence_capacity";
    provider?: string | undefined;
    agent?: string | undefined;
    model?: string | undefined;
    subject?: string | undefined;
    computer?: string | undefined;
    minutes?: number | undefined;
    command?: string | undefined;
}>;
export type AgentFailureNotice = z.infer<typeof AgentFailureNoticeSchema>;
export declare const readAgentFailureNotice: (metadata: unknown) => AgentFailureNotice | null;
