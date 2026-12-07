import { z } from 'zod';
export declare const AgentCommunicationParticipantSchema: z.ZodObject<{
    id: any;
    name: z.ZodString;
    avatarAttachmentId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    id?: unknown;
    name?: unknown;
    avatarAttachmentId?: unknown;
}, {
    [x: string]: any;
    id?: unknown;
    name?: unknown;
    avatarAttachmentId?: unknown;
}>;
export type AgentCommunicationParticipant = z.infer<typeof AgentCommunicationParticipantSchema>;
export declare const AgentCommunicationSummarySchema: z.ZodObject<{
    id: z.ZodString;
    title: z.ZodString;
    lastActivityAt: any;
    participants: z.ZodArray<z.ZodObject<{
        id: any;
        name: z.ZodString;
        avatarAttachmentId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
        avatarAttachmentId?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
        avatarAttachmentId?: unknown;
    }>, "many">;
    lastMessagePreview: z.ZodString;
    lastMessageNotice: z.ZodOptional<z.ZodUnion<[z.ZodObject<{
        key: z.ZodEnum<["skill_unavailable", "skill_context_limit", "skill_parent_policy", "credentials_missing", "credentials_scope", "auth_permanent", "auth", "provider_forbidden", "rate_limit", "root_usage_unknown", "requester_identity", "identity_authority_unavailable", "billing", "billing_configuration", "provider_connection_unavailable", "context_overflow", "transient", "overloaded", "model_not_found", "content_filter", "private_agent_placement", "global_agent_placement", "format", "empty_response", "provider_output_limit", "unknown", "provider_rejected", "image_rejected", "timeout", "credits_exhausted", "root_allowance_exhausted", "root_input_allowance", "local_inference", "local_source_permission", "local_configuration", "local_endpoint_unavailable", "local_endpoint_protocol", "local_response_too_large", "local_context_overflow", "local_receipt_missing", "local_connection_lost", "local_pickup_deadline", "local_generation_deadline", "local_cli_signed_out", "local_cli_not_installed", "local_cli_unsupported", "local_cli_stopped", "local_cli_incomplete", "local_cli_changed", "work_idle", "context_evidence_capacity"]>;
        provider: z.ZodOptional<z.ZodString>;
        model: z.ZodOptional<z.ZodString>;
        agent: z.ZodOptional<z.ZodString>;
        subject: z.ZodOptional<z.ZodString>;
        minutes: z.ZodOptional<z.ZodNumber>;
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
    }>, z.ZodDiscriminatedUnion<"key", [z.ZodObject<{
        key: z.ZodLiteral<"budget">;
        reason: z.ZodEnum<["iteration_limit", "tool_call_limit", "time_limit", "token_limit", "cost_limit", "org_budget_blocked", "repeated_tool_calls", "root_allowance"]>;
        iterations: z.ZodNumber;
        toolCalls: z.ZodNumber;
        seconds: z.ZodNumber;
        tokens: z.ZodNumber;
        rootInputAllowanceDenied: z.ZodBoolean;
        continuation: z.ZodEnum<["auto", "reply", "none"]>;
        part: z.ZodOptional<z.ZodNumber>;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        reason: "iteration_limit" | "tool_call_limit" | "time_limit" | "token_limit" | "cost_limit" | "org_budget_blocked" | "repeated_tool_calls" | "root_allowance";
        partial: boolean;
        version: 1;
        iterations: number;
        key: "budget";
        toolCalls: number;
        seconds: number;
        tokens: number;
        rootInputAllowanceDenied: boolean;
        continuation: "none" | "reply" | "auto";
        part?: number | undefined;
    }, {
        reason: "iteration_limit" | "tool_call_limit" | "time_limit" | "token_limit" | "cost_limit" | "org_budget_blocked" | "repeated_tool_calls" | "root_allowance";
        partial: boolean;
        version: 1;
        iterations: number;
        key: "budget";
        toolCalls: number;
        seconds: number;
        tokens: number;
        rootInputAllowanceDenied: boolean;
        continuation: "none" | "reply" | "auto";
        part?: number | undefined;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"paused">;
        continuable: z.ZodBoolean;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "paused";
        continuable: boolean;
    }, {
        partial: boolean;
        version: 1;
        key: "paused";
        continuable: boolean;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"cancelled">;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "cancelled";
    }, {
        partial: boolean;
        version: 1;
        key: "cancelled";
    }>, z.ZodObject<{
        key: z.ZodLiteral<"approval_tool">;
        toolName: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "approval_tool";
        toolName: string;
    }, {
        partial: boolean;
        version: 1;
        key: "approval_tool";
        toolName: string;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"email_review_closed">;
        outcome: z.ZodLiteral<"expired">;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        outcome: "expired";
        partial: boolean;
        version: 1;
        key: "email_review_closed";
    }, {
        outcome: "expired";
        partial: boolean;
        version: 1;
        key: "email_review_closed";
    }>, z.ZodObject<{
        key: z.ZodLiteral<"approval_review">;
        toolName: z.ZodString;
        reason: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        reason: string;
        partial: boolean;
        version: 1;
        key: "approval_review";
        toolName: string;
    }, {
        reason: string;
        partial: boolean;
        version: 1;
        key: "approval_review";
        toolName: string;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"approval_review_unavailable">;
        toolName: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "approval_review_unavailable";
        toolName: string;
    }, {
        partial: boolean;
        version: 1;
        key: "approval_review_unavailable";
        toolName: string;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"approval_review_unreliable">;
        toolName: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "approval_review_unreliable";
        toolName: string;
    }, {
        partial: boolean;
        version: 1;
        key: "approval_review_unreliable";
        toolName: string;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"approval_ticket">;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "approval_ticket";
    }, {
        partial: boolean;
        version: 1;
        key: "approval_ticket";
    }>, z.ZodObject<{
        key: z.ZodLiteral<"deepcrm_approval">;
        toolName: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "deepcrm_approval";
        toolName: string;
    }, {
        partial: boolean;
        version: 1;
        key: "deepcrm_approval";
        toolName: string;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"deepcrm_confirm">;
        toolName: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "deepcrm_confirm";
        toolName: string;
    }, {
        partial: boolean;
        version: 1;
        key: "deepcrm_confirm";
        toolName: string;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"access">;
        resourceRef: z.ZodString;
        operation: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "access";
        resourceRef: string;
        operation: string;
    }, {
        partial: boolean;
        version: 1;
        key: "access";
        resourceRef: string;
        operation: string;
    }>]>]>>;
    threadId: any;
    channel: z.ZodObject<{
        id: any;
        label: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        label?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        label?: unknown;
    }>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    id?: unknown;
    title?: unknown;
    lastActivityAt?: unknown;
    participants?: unknown;
    lastMessagePreview?: unknown;
    lastMessageNotice?: unknown;
    threadId?: unknown;
    channel?: unknown;
}, {
    [x: string]: any;
    id?: unknown;
    title?: unknown;
    lastActivityAt?: unknown;
    participants?: unknown;
    lastMessagePreview?: unknown;
    lastMessageNotice?: unknown;
    threadId?: unknown;
    channel?: unknown;
}>;
export type AgentCommunicationSummary = z.infer<typeof AgentCommunicationSummarySchema>;
export declare const AgentCommunicationMessageSchema: z.ZodObject<{
    id: z.ZodString;
    agentId: any;
    threadId: any;
    content: z.ZodString;
    notice: z.ZodOptional<z.ZodUnion<[z.ZodObject<{
        key: z.ZodEnum<["skill_unavailable", "skill_context_limit", "skill_parent_policy", "credentials_missing", "credentials_scope", "auth_permanent", "auth", "provider_forbidden", "rate_limit", "root_usage_unknown", "requester_identity", "identity_authority_unavailable", "billing", "billing_configuration", "provider_connection_unavailable", "context_overflow", "transient", "overloaded", "model_not_found", "content_filter", "private_agent_placement", "global_agent_placement", "format", "empty_response", "provider_output_limit", "unknown", "provider_rejected", "image_rejected", "timeout", "credits_exhausted", "root_allowance_exhausted", "root_input_allowance", "local_inference", "local_source_permission", "local_configuration", "local_endpoint_unavailable", "local_endpoint_protocol", "local_response_too_large", "local_context_overflow", "local_receipt_missing", "local_connection_lost", "local_pickup_deadline", "local_generation_deadline", "local_cli_signed_out", "local_cli_not_installed", "local_cli_unsupported", "local_cli_stopped", "local_cli_incomplete", "local_cli_changed", "work_idle", "context_evidence_capacity"]>;
        provider: z.ZodOptional<z.ZodString>;
        model: z.ZodOptional<z.ZodString>;
        agent: z.ZodOptional<z.ZodString>;
        subject: z.ZodOptional<z.ZodString>;
        minutes: z.ZodOptional<z.ZodNumber>;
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
    }>, z.ZodDiscriminatedUnion<"key", [z.ZodObject<{
        key: z.ZodLiteral<"budget">;
        reason: z.ZodEnum<["iteration_limit", "tool_call_limit", "time_limit", "token_limit", "cost_limit", "org_budget_blocked", "repeated_tool_calls", "root_allowance"]>;
        iterations: z.ZodNumber;
        toolCalls: z.ZodNumber;
        seconds: z.ZodNumber;
        tokens: z.ZodNumber;
        rootInputAllowanceDenied: z.ZodBoolean;
        continuation: z.ZodEnum<["auto", "reply", "none"]>;
        part: z.ZodOptional<z.ZodNumber>;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        reason: "iteration_limit" | "tool_call_limit" | "time_limit" | "token_limit" | "cost_limit" | "org_budget_blocked" | "repeated_tool_calls" | "root_allowance";
        partial: boolean;
        version: 1;
        iterations: number;
        key: "budget";
        toolCalls: number;
        seconds: number;
        tokens: number;
        rootInputAllowanceDenied: boolean;
        continuation: "none" | "reply" | "auto";
        part?: number | undefined;
    }, {
        reason: "iteration_limit" | "tool_call_limit" | "time_limit" | "token_limit" | "cost_limit" | "org_budget_blocked" | "repeated_tool_calls" | "root_allowance";
        partial: boolean;
        version: 1;
        iterations: number;
        key: "budget";
        toolCalls: number;
        seconds: number;
        tokens: number;
        rootInputAllowanceDenied: boolean;
        continuation: "none" | "reply" | "auto";
        part?: number | undefined;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"paused">;
        continuable: z.ZodBoolean;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "paused";
        continuable: boolean;
    }, {
        partial: boolean;
        version: 1;
        key: "paused";
        continuable: boolean;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"cancelled">;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "cancelled";
    }, {
        partial: boolean;
        version: 1;
        key: "cancelled";
    }>, z.ZodObject<{
        key: z.ZodLiteral<"approval_tool">;
        toolName: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "approval_tool";
        toolName: string;
    }, {
        partial: boolean;
        version: 1;
        key: "approval_tool";
        toolName: string;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"email_review_closed">;
        outcome: z.ZodLiteral<"expired">;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        outcome: "expired";
        partial: boolean;
        version: 1;
        key: "email_review_closed";
    }, {
        outcome: "expired";
        partial: boolean;
        version: 1;
        key: "email_review_closed";
    }>, z.ZodObject<{
        key: z.ZodLiteral<"approval_review">;
        toolName: z.ZodString;
        reason: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        reason: string;
        partial: boolean;
        version: 1;
        key: "approval_review";
        toolName: string;
    }, {
        reason: string;
        partial: boolean;
        version: 1;
        key: "approval_review";
        toolName: string;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"approval_review_unavailable">;
        toolName: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "approval_review_unavailable";
        toolName: string;
    }, {
        partial: boolean;
        version: 1;
        key: "approval_review_unavailable";
        toolName: string;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"approval_review_unreliable">;
        toolName: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "approval_review_unreliable";
        toolName: string;
    }, {
        partial: boolean;
        version: 1;
        key: "approval_review_unreliable";
        toolName: string;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"approval_ticket">;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "approval_ticket";
    }, {
        partial: boolean;
        version: 1;
        key: "approval_ticket";
    }>, z.ZodObject<{
        key: z.ZodLiteral<"deepcrm_approval">;
        toolName: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "deepcrm_approval";
        toolName: string;
    }, {
        partial: boolean;
        version: 1;
        key: "deepcrm_approval";
        toolName: string;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"deepcrm_confirm">;
        toolName: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "deepcrm_confirm";
        toolName: string;
    }, {
        partial: boolean;
        version: 1;
        key: "deepcrm_confirm";
        toolName: string;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"access">;
        resourceRef: z.ZodString;
        operation: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "access";
        resourceRef: string;
        operation: string;
    }, {
        partial: boolean;
        version: 1;
        key: "access";
        resourceRef: string;
        operation: string;
    }>]>]>>;
    createdAt: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    id?: unknown;
    agentId?: unknown;
    threadId?: unknown;
    content?: unknown;
    notice?: unknown;
    createdAt?: unknown;
}, {
    [x: string]: any;
    id?: unknown;
    agentId?: unknown;
    threadId?: unknown;
    content?: unknown;
    notice?: unknown;
    createdAt?: unknown;
}>;
export declare const AgentCommunicationDetailSchema: z.ZodObject<{
    id: z.ZodString;
    title: z.ZodString;
    lastActivityAt: any;
    participants: z.ZodArray<z.ZodObject<{
        id: any;
        name: z.ZodString;
        avatarAttachmentId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
        avatarAttachmentId?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
        avatarAttachmentId?: unknown;
    }>, "many">;
    lastMessagePreview: z.ZodString;
    lastMessageNotice: z.ZodOptional<z.ZodUnion<[z.ZodObject<{
        key: z.ZodEnum<["skill_unavailable", "skill_context_limit", "skill_parent_policy", "credentials_missing", "credentials_scope", "auth_permanent", "auth", "provider_forbidden", "rate_limit", "root_usage_unknown", "requester_identity", "identity_authority_unavailable", "billing", "billing_configuration", "provider_connection_unavailable", "context_overflow", "transient", "overloaded", "model_not_found", "content_filter", "private_agent_placement", "global_agent_placement", "format", "empty_response", "provider_output_limit", "unknown", "provider_rejected", "image_rejected", "timeout", "credits_exhausted", "root_allowance_exhausted", "root_input_allowance", "local_inference", "local_source_permission", "local_configuration", "local_endpoint_unavailable", "local_endpoint_protocol", "local_response_too_large", "local_context_overflow", "local_receipt_missing", "local_connection_lost", "local_pickup_deadline", "local_generation_deadline", "local_cli_signed_out", "local_cli_not_installed", "local_cli_unsupported", "local_cli_stopped", "local_cli_incomplete", "local_cli_changed", "work_idle", "context_evidence_capacity"]>;
        provider: z.ZodOptional<z.ZodString>;
        model: z.ZodOptional<z.ZodString>;
        agent: z.ZodOptional<z.ZodString>;
        subject: z.ZodOptional<z.ZodString>;
        minutes: z.ZodOptional<z.ZodNumber>;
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
    }>, z.ZodDiscriminatedUnion<"key", [z.ZodObject<{
        key: z.ZodLiteral<"budget">;
        reason: z.ZodEnum<["iteration_limit", "tool_call_limit", "time_limit", "token_limit", "cost_limit", "org_budget_blocked", "repeated_tool_calls", "root_allowance"]>;
        iterations: z.ZodNumber;
        toolCalls: z.ZodNumber;
        seconds: z.ZodNumber;
        tokens: z.ZodNumber;
        rootInputAllowanceDenied: z.ZodBoolean;
        continuation: z.ZodEnum<["auto", "reply", "none"]>;
        part: z.ZodOptional<z.ZodNumber>;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        reason: "iteration_limit" | "tool_call_limit" | "time_limit" | "token_limit" | "cost_limit" | "org_budget_blocked" | "repeated_tool_calls" | "root_allowance";
        partial: boolean;
        version: 1;
        iterations: number;
        key: "budget";
        toolCalls: number;
        seconds: number;
        tokens: number;
        rootInputAllowanceDenied: boolean;
        continuation: "none" | "reply" | "auto";
        part?: number | undefined;
    }, {
        reason: "iteration_limit" | "tool_call_limit" | "time_limit" | "token_limit" | "cost_limit" | "org_budget_blocked" | "repeated_tool_calls" | "root_allowance";
        partial: boolean;
        version: 1;
        iterations: number;
        key: "budget";
        toolCalls: number;
        seconds: number;
        tokens: number;
        rootInputAllowanceDenied: boolean;
        continuation: "none" | "reply" | "auto";
        part?: number | undefined;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"paused">;
        continuable: z.ZodBoolean;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "paused";
        continuable: boolean;
    }, {
        partial: boolean;
        version: 1;
        key: "paused";
        continuable: boolean;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"cancelled">;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "cancelled";
    }, {
        partial: boolean;
        version: 1;
        key: "cancelled";
    }>, z.ZodObject<{
        key: z.ZodLiteral<"approval_tool">;
        toolName: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "approval_tool";
        toolName: string;
    }, {
        partial: boolean;
        version: 1;
        key: "approval_tool";
        toolName: string;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"email_review_closed">;
        outcome: z.ZodLiteral<"expired">;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        outcome: "expired";
        partial: boolean;
        version: 1;
        key: "email_review_closed";
    }, {
        outcome: "expired";
        partial: boolean;
        version: 1;
        key: "email_review_closed";
    }>, z.ZodObject<{
        key: z.ZodLiteral<"approval_review">;
        toolName: z.ZodString;
        reason: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        reason: string;
        partial: boolean;
        version: 1;
        key: "approval_review";
        toolName: string;
    }, {
        reason: string;
        partial: boolean;
        version: 1;
        key: "approval_review";
        toolName: string;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"approval_review_unavailable">;
        toolName: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "approval_review_unavailable";
        toolName: string;
    }, {
        partial: boolean;
        version: 1;
        key: "approval_review_unavailable";
        toolName: string;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"approval_review_unreliable">;
        toolName: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "approval_review_unreliable";
        toolName: string;
    }, {
        partial: boolean;
        version: 1;
        key: "approval_review_unreliable";
        toolName: string;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"approval_ticket">;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "approval_ticket";
    }, {
        partial: boolean;
        version: 1;
        key: "approval_ticket";
    }>, z.ZodObject<{
        key: z.ZodLiteral<"deepcrm_approval">;
        toolName: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "deepcrm_approval";
        toolName: string;
    }, {
        partial: boolean;
        version: 1;
        key: "deepcrm_approval";
        toolName: string;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"deepcrm_confirm">;
        toolName: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "deepcrm_confirm";
        toolName: string;
    }, {
        partial: boolean;
        version: 1;
        key: "deepcrm_confirm";
        toolName: string;
    }>, z.ZodObject<{
        key: z.ZodLiteral<"access">;
        resourceRef: z.ZodString;
        operation: z.ZodString;
        version: z.ZodLiteral<1>;
        partial: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        partial: boolean;
        version: 1;
        key: "access";
        resourceRef: string;
        operation: string;
    }, {
        partial: boolean;
        version: 1;
        key: "access";
        resourceRef: string;
        operation: string;
    }>]>]>>;
    threadId: any;
    channel: z.ZodObject<{
        id: any;
        label: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        label?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        label?: unknown;
    }>;
} & {
    messages: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        agentId: any;
        threadId: any;
        content: z.ZodString;
        notice: z.ZodOptional<z.ZodUnion<[z.ZodObject<{
            key: z.ZodEnum<["skill_unavailable", "skill_context_limit", "skill_parent_policy", "credentials_missing", "credentials_scope", "auth_permanent", "auth", "provider_forbidden", "rate_limit", "root_usage_unknown", "requester_identity", "identity_authority_unavailable", "billing", "billing_configuration", "provider_connection_unavailable", "context_overflow", "transient", "overloaded", "model_not_found", "content_filter", "private_agent_placement", "global_agent_placement", "format", "empty_response", "provider_output_limit", "unknown", "provider_rejected", "image_rejected", "timeout", "credits_exhausted", "root_allowance_exhausted", "root_input_allowance", "local_inference", "local_source_permission", "local_configuration", "local_endpoint_unavailable", "local_endpoint_protocol", "local_response_too_large", "local_context_overflow", "local_receipt_missing", "local_connection_lost", "local_pickup_deadline", "local_generation_deadline", "local_cli_signed_out", "local_cli_not_installed", "local_cli_unsupported", "local_cli_stopped", "local_cli_incomplete", "local_cli_changed", "work_idle", "context_evidence_capacity"]>;
            provider: z.ZodOptional<z.ZodString>;
            model: z.ZodOptional<z.ZodString>;
            agent: z.ZodOptional<z.ZodString>;
            subject: z.ZodOptional<z.ZodString>;
            minutes: z.ZodOptional<z.ZodNumber>;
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
        }>, z.ZodDiscriminatedUnion<"key", [z.ZodObject<{
            key: z.ZodLiteral<"budget">;
            reason: z.ZodEnum<["iteration_limit", "tool_call_limit", "time_limit", "token_limit", "cost_limit", "org_budget_blocked", "repeated_tool_calls", "root_allowance"]>;
            iterations: z.ZodNumber;
            toolCalls: z.ZodNumber;
            seconds: z.ZodNumber;
            tokens: z.ZodNumber;
            rootInputAllowanceDenied: z.ZodBoolean;
            continuation: z.ZodEnum<["auto", "reply", "none"]>;
            part: z.ZodOptional<z.ZodNumber>;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            reason: "iteration_limit" | "tool_call_limit" | "time_limit" | "token_limit" | "cost_limit" | "org_budget_blocked" | "repeated_tool_calls" | "root_allowance";
            partial: boolean;
            version: 1;
            iterations: number;
            key: "budget";
            toolCalls: number;
            seconds: number;
            tokens: number;
            rootInputAllowanceDenied: boolean;
            continuation: "none" | "reply" | "auto";
            part?: number | undefined;
        }, {
            reason: "iteration_limit" | "tool_call_limit" | "time_limit" | "token_limit" | "cost_limit" | "org_budget_blocked" | "repeated_tool_calls" | "root_allowance";
            partial: boolean;
            version: 1;
            iterations: number;
            key: "budget";
            toolCalls: number;
            seconds: number;
            tokens: number;
            rootInputAllowanceDenied: boolean;
            continuation: "none" | "reply" | "auto";
            part?: number | undefined;
        }>, z.ZodObject<{
            key: z.ZodLiteral<"paused">;
            continuable: z.ZodBoolean;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            partial: boolean;
            version: 1;
            key: "paused";
            continuable: boolean;
        }, {
            partial: boolean;
            version: 1;
            key: "paused";
            continuable: boolean;
        }>, z.ZodObject<{
            key: z.ZodLiteral<"cancelled">;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            partial: boolean;
            version: 1;
            key: "cancelled";
        }, {
            partial: boolean;
            version: 1;
            key: "cancelled";
        }>, z.ZodObject<{
            key: z.ZodLiteral<"approval_tool">;
            toolName: z.ZodString;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            partial: boolean;
            version: 1;
            key: "approval_tool";
            toolName: string;
        }, {
            partial: boolean;
            version: 1;
            key: "approval_tool";
            toolName: string;
        }>, z.ZodObject<{
            key: z.ZodLiteral<"email_review_closed">;
            outcome: z.ZodLiteral<"expired">;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            outcome: "expired";
            partial: boolean;
            version: 1;
            key: "email_review_closed";
        }, {
            outcome: "expired";
            partial: boolean;
            version: 1;
            key: "email_review_closed";
        }>, z.ZodObject<{
            key: z.ZodLiteral<"approval_review">;
            toolName: z.ZodString;
            reason: z.ZodString;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            reason: string;
            partial: boolean;
            version: 1;
            key: "approval_review";
            toolName: string;
        }, {
            reason: string;
            partial: boolean;
            version: 1;
            key: "approval_review";
            toolName: string;
        }>, z.ZodObject<{
            key: z.ZodLiteral<"approval_review_unavailable">;
            toolName: z.ZodString;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            partial: boolean;
            version: 1;
            key: "approval_review_unavailable";
            toolName: string;
        }, {
            partial: boolean;
            version: 1;
            key: "approval_review_unavailable";
            toolName: string;
        }>, z.ZodObject<{
            key: z.ZodLiteral<"approval_review_unreliable">;
            toolName: z.ZodString;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            partial: boolean;
            version: 1;
            key: "approval_review_unreliable";
            toolName: string;
        }, {
            partial: boolean;
            version: 1;
            key: "approval_review_unreliable";
            toolName: string;
        }>, z.ZodObject<{
            key: z.ZodLiteral<"approval_ticket">;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            partial: boolean;
            version: 1;
            key: "approval_ticket";
        }, {
            partial: boolean;
            version: 1;
            key: "approval_ticket";
        }>, z.ZodObject<{
            key: z.ZodLiteral<"deepcrm_approval">;
            toolName: z.ZodString;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            partial: boolean;
            version: 1;
            key: "deepcrm_approval";
            toolName: string;
        }, {
            partial: boolean;
            version: 1;
            key: "deepcrm_approval";
            toolName: string;
        }>, z.ZodObject<{
            key: z.ZodLiteral<"deepcrm_confirm">;
            toolName: z.ZodString;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            partial: boolean;
            version: 1;
            key: "deepcrm_confirm";
            toolName: string;
        }, {
            partial: boolean;
            version: 1;
            key: "deepcrm_confirm";
            toolName: string;
        }>, z.ZodObject<{
            key: z.ZodLiteral<"access">;
            resourceRef: z.ZodString;
            operation: z.ZodString;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            partial: boolean;
            version: 1;
            key: "access";
            resourceRef: string;
            operation: string;
        }, {
            partial: boolean;
            version: 1;
            key: "access";
            resourceRef: string;
            operation: string;
        }>]>]>>;
        createdAt: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        agentId?: unknown;
        threadId?: unknown;
        content?: unknown;
        notice?: unknown;
        createdAt?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        agentId?: unknown;
        threadId?: unknown;
        content?: unknown;
        notice?: unknown;
        createdAt?: unknown;
    }>, "many">;
    outcome: z.ZodOptional<z.ZodEnum<["failed", "cancelled"]>>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    id?: unknown;
    title?: unknown;
    lastActivityAt?: unknown;
    participants?: unknown;
    lastMessagePreview?: unknown;
    lastMessageNotice?: unknown;
    threadId?: unknown;
    channel?: unknown;
    messages?: unknown;
    outcome?: unknown;
}, {
    [x: string]: any;
    id?: unknown;
    title?: unknown;
    lastActivityAt?: unknown;
    participants?: unknown;
    lastMessagePreview?: unknown;
    lastMessageNotice?: unknown;
    threadId?: unknown;
    channel?: unknown;
    messages?: unknown;
    outcome?: unknown;
}>;
export type AgentCommunicationDetail = z.infer<typeof AgentCommunicationDetailSchema>;
export declare const AgentCommunicationPageSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        title: z.ZodString;
        lastActivityAt: any;
        participants: z.ZodArray<z.ZodObject<{
            id: any;
            name: z.ZodString;
            avatarAttachmentId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        }, "strip", z.ZodTypeAny, {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
            avatarAttachmentId?: unknown;
        }, {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
            avatarAttachmentId?: unknown;
        }>, "many">;
        lastMessagePreview: z.ZodString;
        lastMessageNotice: z.ZodOptional<z.ZodUnion<[z.ZodObject<{
            key: z.ZodEnum<["skill_unavailable", "skill_context_limit", "skill_parent_policy", "credentials_missing", "credentials_scope", "auth_permanent", "auth", "provider_forbidden", "rate_limit", "root_usage_unknown", "requester_identity", "identity_authority_unavailable", "billing", "billing_configuration", "provider_connection_unavailable", "context_overflow", "transient", "overloaded", "model_not_found", "content_filter", "private_agent_placement", "global_agent_placement", "format", "empty_response", "provider_output_limit", "unknown", "provider_rejected", "image_rejected", "timeout", "credits_exhausted", "root_allowance_exhausted", "root_input_allowance", "local_inference", "local_source_permission", "local_configuration", "local_endpoint_unavailable", "local_endpoint_protocol", "local_response_too_large", "local_context_overflow", "local_receipt_missing", "local_connection_lost", "local_pickup_deadline", "local_generation_deadline", "local_cli_signed_out", "local_cli_not_installed", "local_cli_unsupported", "local_cli_stopped", "local_cli_incomplete", "local_cli_changed", "work_idle", "context_evidence_capacity"]>;
            provider: z.ZodOptional<z.ZodString>;
            model: z.ZodOptional<z.ZodString>;
            agent: z.ZodOptional<z.ZodString>;
            subject: z.ZodOptional<z.ZodString>;
            minutes: z.ZodOptional<z.ZodNumber>;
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
        }>, z.ZodDiscriminatedUnion<"key", [z.ZodObject<{
            key: z.ZodLiteral<"budget">;
            reason: z.ZodEnum<["iteration_limit", "tool_call_limit", "time_limit", "token_limit", "cost_limit", "org_budget_blocked", "repeated_tool_calls", "root_allowance"]>;
            iterations: z.ZodNumber;
            toolCalls: z.ZodNumber;
            seconds: z.ZodNumber;
            tokens: z.ZodNumber;
            rootInputAllowanceDenied: z.ZodBoolean;
            continuation: z.ZodEnum<["auto", "reply", "none"]>;
            part: z.ZodOptional<z.ZodNumber>;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            reason: "iteration_limit" | "tool_call_limit" | "time_limit" | "token_limit" | "cost_limit" | "org_budget_blocked" | "repeated_tool_calls" | "root_allowance";
            partial: boolean;
            version: 1;
            iterations: number;
            key: "budget";
            toolCalls: number;
            seconds: number;
            tokens: number;
            rootInputAllowanceDenied: boolean;
            continuation: "none" | "reply" | "auto";
            part?: number | undefined;
        }, {
            reason: "iteration_limit" | "tool_call_limit" | "time_limit" | "token_limit" | "cost_limit" | "org_budget_blocked" | "repeated_tool_calls" | "root_allowance";
            partial: boolean;
            version: 1;
            iterations: number;
            key: "budget";
            toolCalls: number;
            seconds: number;
            tokens: number;
            rootInputAllowanceDenied: boolean;
            continuation: "none" | "reply" | "auto";
            part?: number | undefined;
        }>, z.ZodObject<{
            key: z.ZodLiteral<"paused">;
            continuable: z.ZodBoolean;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            partial: boolean;
            version: 1;
            key: "paused";
            continuable: boolean;
        }, {
            partial: boolean;
            version: 1;
            key: "paused";
            continuable: boolean;
        }>, z.ZodObject<{
            key: z.ZodLiteral<"cancelled">;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            partial: boolean;
            version: 1;
            key: "cancelled";
        }, {
            partial: boolean;
            version: 1;
            key: "cancelled";
        }>, z.ZodObject<{
            key: z.ZodLiteral<"approval_tool">;
            toolName: z.ZodString;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            partial: boolean;
            version: 1;
            key: "approval_tool";
            toolName: string;
        }, {
            partial: boolean;
            version: 1;
            key: "approval_tool";
            toolName: string;
        }>, z.ZodObject<{
            key: z.ZodLiteral<"email_review_closed">;
            outcome: z.ZodLiteral<"expired">;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            outcome: "expired";
            partial: boolean;
            version: 1;
            key: "email_review_closed";
        }, {
            outcome: "expired";
            partial: boolean;
            version: 1;
            key: "email_review_closed";
        }>, z.ZodObject<{
            key: z.ZodLiteral<"approval_review">;
            toolName: z.ZodString;
            reason: z.ZodString;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            reason: string;
            partial: boolean;
            version: 1;
            key: "approval_review";
            toolName: string;
        }, {
            reason: string;
            partial: boolean;
            version: 1;
            key: "approval_review";
            toolName: string;
        }>, z.ZodObject<{
            key: z.ZodLiteral<"approval_review_unavailable">;
            toolName: z.ZodString;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            partial: boolean;
            version: 1;
            key: "approval_review_unavailable";
            toolName: string;
        }, {
            partial: boolean;
            version: 1;
            key: "approval_review_unavailable";
            toolName: string;
        }>, z.ZodObject<{
            key: z.ZodLiteral<"approval_review_unreliable">;
            toolName: z.ZodString;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            partial: boolean;
            version: 1;
            key: "approval_review_unreliable";
            toolName: string;
        }, {
            partial: boolean;
            version: 1;
            key: "approval_review_unreliable";
            toolName: string;
        }>, z.ZodObject<{
            key: z.ZodLiteral<"approval_ticket">;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            partial: boolean;
            version: 1;
            key: "approval_ticket";
        }, {
            partial: boolean;
            version: 1;
            key: "approval_ticket";
        }>, z.ZodObject<{
            key: z.ZodLiteral<"deepcrm_approval">;
            toolName: z.ZodString;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            partial: boolean;
            version: 1;
            key: "deepcrm_approval";
            toolName: string;
        }, {
            partial: boolean;
            version: 1;
            key: "deepcrm_approval";
            toolName: string;
        }>, z.ZodObject<{
            key: z.ZodLiteral<"deepcrm_confirm">;
            toolName: z.ZodString;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            partial: boolean;
            version: 1;
            key: "deepcrm_confirm";
            toolName: string;
        }, {
            partial: boolean;
            version: 1;
            key: "deepcrm_confirm";
            toolName: string;
        }>, z.ZodObject<{
            key: z.ZodLiteral<"access">;
            resourceRef: z.ZodString;
            operation: z.ZodString;
            version: z.ZodLiteral<1>;
            partial: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            partial: boolean;
            version: 1;
            key: "access";
            resourceRef: string;
            operation: string;
        }, {
            partial: boolean;
            version: 1;
            key: "access";
            resourceRef: string;
            operation: string;
        }>]>]>>;
        threadId: any;
        channel: z.ZodObject<{
            id: any;
            label: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            [x: string]: any;
            id?: unknown;
            label?: unknown;
        }, {
            [x: string]: any;
            id?: unknown;
            label?: unknown;
        }>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        title?: unknown;
        lastActivityAt?: unknown;
        participants?: unknown;
        lastMessagePreview?: unknown;
        lastMessageNotice?: unknown;
        threadId?: unknown;
        channel?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        title?: unknown;
        lastActivityAt?: unknown;
        participants?: unknown;
        lastMessagePreview?: unknown;
        lastMessageNotice?: unknown;
        threadId?: unknown;
        channel?: unknown;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    items: {
        [x: string]: any;
        id?: unknown;
        title?: unknown;
        lastActivityAt?: unknown;
        participants?: unknown;
        lastMessagePreview?: unknown;
        lastMessageNotice?: unknown;
        threadId?: unknown;
        channel?: unknown;
    }[];
}, {
    items: {
        [x: string]: any;
        id?: unknown;
        title?: unknown;
        lastActivityAt?: unknown;
        participants?: unknown;
        lastMessagePreview?: unknown;
        lastMessageNotice?: unknown;
        threadId?: unknown;
        channel?: unknown;
    }[];
}>;
export type AgentCommunicationPage = z.infer<typeof AgentCommunicationPageSchema>;
