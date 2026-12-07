import { z } from 'zod';
/**
 * One image a tool call returned, as a person reads the call: the attachment
 * that holds it, never its bytes. Today these are an executor command's images
 * — a local program's screenshots, kept through `FileService`
 * (docs/standards/file-storage.md) — served by the ordinary attachment routes
 * to whoever `canAccessAttachment` admits, and listed only for such a viewer.
 * `byteLength` is the image as the program returned it; `hasThumbnail` says
 * whether the thumbnail route has a preview yet, else a surface paints the
 * original.
 */
export declare const ToolCallAttachmentSchema: z.ZodObject<{
    attachmentId: z.ZodString;
    byteLength: z.ZodNumber;
    filename: any;
    hasThumbnail: z.ZodBoolean;
    mimeType: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    attachmentId?: unknown;
    byteLength?: unknown;
    filename?: unknown;
    hasThumbnail?: unknown;
    mimeType?: unknown;
}, {
    [x: string]: any;
    attachmentId?: unknown;
    byteLength?: unknown;
    filename?: unknown;
    hasThumbnail?: unknown;
    mimeType?: unknown;
}>;
export type ToolCallAttachment = z.infer<typeof ToolCallAttachmentSchema>;
export declare const ToolCallEntrySchema: z.ZodObject<{
    id: z.ZodOptional<z.ZodString>;
    toolName: any;
    runId: any;
    startedAt: any;
    endedAt: any;
    durationMs: z.ZodOptional<z.ZodNumber>;
    success: z.ZodOptional<z.ZodBoolean>;
    inputSummary: z.ZodString;
    outputPreview: z.ZodOptional<z.ZodString>;
    attachments: z.ZodDefault<z.ZodArray<z.ZodObject<{
        attachmentId: z.ZodString;
        byteLength: z.ZodNumber;
        filename: any;
        hasThumbnail: z.ZodBoolean;
        mimeType: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        attachmentId?: unknown;
        byteLength?: unknown;
        filename?: unknown;
        hasThumbnail?: unknown;
        mimeType?: unknown;
    }, {
        [x: string]: any;
        attachmentId?: unknown;
        byteLength?: unknown;
        filename?: unknown;
        hasThumbnail?: unknown;
        mimeType?: unknown;
    }>, "many">>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    id?: unknown;
    toolName?: unknown;
    runId?: unknown;
    startedAt?: unknown;
    endedAt?: unknown;
    durationMs?: unknown;
    success?: unknown;
    inputSummary?: unknown;
    outputPreview?: unknown;
    attachments?: unknown;
}, {
    [x: string]: any;
    id?: unknown;
    toolName?: unknown;
    runId?: unknown;
    startedAt?: unknown;
    endedAt?: unknown;
    durationMs?: unknown;
    success?: unknown;
    inputSummary?: unknown;
    outputPreview?: unknown;
    attachments?: unknown;
}>;
export type ToolCallEntry = z.infer<typeof ToolCallEntrySchema>;
export declare const AgentStatusResponseSchema: z.ZodObject<{
    agentId: any;
    status: z.ZodEnum<["idle", "thinking", "executing", "waiting_approval", "waiting_input", "error", "offline"]>;
    since: any;
    currentRunId: any;
    currentToolName: z.ZodOptional<z.ZodString>;
    currentToolStartedAt: any;
    activeSubAgents: z.ZodArray<z.ZodObject<{
        agentId: any;
        status: z.ZodEnum<["idle", "thinking", "executing", "waiting_approval", "waiting_input", "error", "offline"]>;
        taskId: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        agentId?: unknown;
        status?: unknown;
        taskId?: unknown;
    }, {
        [x: string]: any;
        agentId?: unknown;
        status?: unknown;
        taskId?: unknown;
    }>, "many">;
    lastActivityAt: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    agentId?: unknown;
    status?: unknown;
    since?: unknown;
    currentRunId?: unknown;
    currentToolName?: unknown;
    currentToolStartedAt?: unknown;
    activeSubAgents?: unknown;
    lastActivityAt?: unknown;
}, {
    [x: string]: any;
    agentId?: unknown;
    status?: unknown;
    since?: unknown;
    currentRunId?: unknown;
    currentToolName?: unknown;
    currentToolStartedAt?: unknown;
    activeSubAgents?: unknown;
    lastActivityAt?: unknown;
}>;
export type AgentStatusResponse = z.infer<typeof AgentStatusResponseSchema>;
export declare const AgentActivityResponseSchema: z.ZodObject<{
    agentId: any;
    status: z.ZodEnum<["idle", "thinking", "executing", "waiting_approval", "waiting_input", "error", "offline"]>;
    currentRun: z.ZodOptional<z.ZodObject<{
        runId: any;
        status: z.ZodEnum<["pending", "running", "waiting_approval", "waiting_input", "completed", "failed", "cancelled"]>;
        startedAt: any;
        toolCalls: z.ZodArray<z.ZodObject<{
            id: z.ZodOptional<z.ZodString>;
            toolName: any;
            runId: any;
            startedAt: any;
            endedAt: any;
            durationMs: z.ZodOptional<z.ZodNumber>;
            success: z.ZodOptional<z.ZodBoolean>;
            inputSummary: z.ZodString;
            outputPreview: z.ZodOptional<z.ZodString>;
            attachments: z.ZodDefault<z.ZodArray<z.ZodObject<{
                attachmentId: z.ZodString;
                byteLength: z.ZodNumber;
                filename: any;
                hasThumbnail: z.ZodBoolean;
                mimeType: any;
            }, "strip", z.ZodTypeAny, {
                [x: string]: any;
                attachmentId?: unknown;
                byteLength?: unknown;
                filename?: unknown;
                hasThumbnail?: unknown;
                mimeType?: unknown;
            }, {
                [x: string]: any;
                attachmentId?: unknown;
                byteLength?: unknown;
                filename?: unknown;
                hasThumbnail?: unknown;
                mimeType?: unknown;
            }>, "many">>;
        }, "strip", z.ZodTypeAny, {
            [x: string]: any;
            id?: unknown;
            toolName?: unknown;
            runId?: unknown;
            startedAt?: unknown;
            endedAt?: unknown;
            durationMs?: unknown;
            success?: unknown;
            inputSummary?: unknown;
            outputPreview?: unknown;
            attachments?: unknown;
        }, {
            [x: string]: any;
            id?: unknown;
            toolName?: unknown;
            runId?: unknown;
            startedAt?: unknown;
            endedAt?: unknown;
            durationMs?: unknown;
            success?: unknown;
            inputSummary?: unknown;
            outputPreview?: unknown;
            attachments?: unknown;
        }>, "many">;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        runId?: unknown;
        status?: unknown;
        startedAt?: unknown;
        toolCalls?: unknown;
    }, {
        [x: string]: any;
        runId?: unknown;
        status?: unknown;
        startedAt?: unknown;
        toolCalls?: unknown;
    }>>;
    recentToolCalls: z.ZodArray<z.ZodObject<{
        id: z.ZodOptional<z.ZodString>;
        toolName: any;
        runId: any;
        startedAt: any;
        endedAt: any;
        durationMs: z.ZodOptional<z.ZodNumber>;
        success: z.ZodOptional<z.ZodBoolean>;
        inputSummary: z.ZodString;
        outputPreview: z.ZodOptional<z.ZodString>;
        attachments: z.ZodDefault<z.ZodArray<z.ZodObject<{
            attachmentId: z.ZodString;
            byteLength: z.ZodNumber;
            filename: any;
            hasThumbnail: z.ZodBoolean;
            mimeType: any;
        }, "strip", z.ZodTypeAny, {
            [x: string]: any;
            attachmentId?: unknown;
            byteLength?: unknown;
            filename?: unknown;
            hasThumbnail?: unknown;
            mimeType?: unknown;
        }, {
            [x: string]: any;
            attachmentId?: unknown;
            byteLength?: unknown;
            filename?: unknown;
            hasThumbnail?: unknown;
            mimeType?: unknown;
        }>, "many">>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        toolName?: unknown;
        runId?: unknown;
        startedAt?: unknown;
        endedAt?: unknown;
        durationMs?: unknown;
        success?: unknown;
        inputSummary?: unknown;
        outputPreview?: unknown;
        attachments?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        toolName?: unknown;
        runId?: unknown;
        startedAt?: unknown;
        endedAt?: unknown;
        durationMs?: unknown;
        success?: unknown;
        inputSummary?: unknown;
        outputPreview?: unknown;
        attachments?: unknown;
    }>, "many">;
    subAgents: z.ZodArray<z.ZodObject<{
        agentId: any;
        name: any;
        status: z.ZodEnum<["idle", "thinking", "executing", "waiting_approval", "waiting_input", "error", "offline"]>;
        taskId: any;
        purpose: z.ZodOptional<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        agentId?: unknown;
        name?: unknown;
        status?: unknown;
        taskId?: unknown;
        purpose?: unknown;
    }, {
        [x: string]: any;
        agentId?: unknown;
        name?: unknown;
        status?: unknown;
        taskId?: unknown;
        purpose?: unknown;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    agentId?: unknown;
    status?: unknown;
    currentRun?: unknown;
    recentToolCalls?: unknown;
    subAgents?: unknown;
}, {
    [x: string]: any;
    agentId?: unknown;
    status?: unknown;
    currentRun?: unknown;
    recentToolCalls?: unknown;
    subAgents?: unknown;
}>;
export type AgentActivityResponse = z.infer<typeof AgentActivityResponseSchema>;
export declare const AgentRunFailureRecordSchema: z.ZodObject<{
    runId: any;
    failedAt: any;
    message: z.ZodString;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    runId?: unknown;
    failedAt?: unknown;
    message?: unknown;
}, {
    [x: string]: any;
    runId?: unknown;
    failedAt?: unknown;
    message?: unknown;
}>;
export type AgentRunFailureRecord = z.infer<typeof AgentRunFailureRecordSchema>;
export declare const AgentRunFailuresResponseSchema: z.ZodObject<{
    failures: z.ZodArray<z.ZodObject<{
        runId: any;
        failedAt: any;
        message: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        runId?: unknown;
        failedAt?: unknown;
        message?: unknown;
    }, {
        [x: string]: any;
        runId?: unknown;
        failedAt?: unknown;
        message?: unknown;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    failures: {
        [x: string]: any;
        runId?: unknown;
        failedAt?: unknown;
        message?: unknown;
    }[];
}, {
    failures: {
        [x: string]: any;
        runId?: unknown;
        failedAt?: unknown;
        message?: unknown;
    }[];
}>;
export type AgentRunFailuresResponse = z.infer<typeof AgentRunFailuresResponseSchema>;
export declare const AgentMessageSchema: z.ZodObject<{
    messageId: any;
    role: any;
    contentPreview: z.ZodString;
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
    fullContent: z.ZodString;
    threadId: any;
    timestamp: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    messageId?: unknown;
    role?: unknown;
    contentPreview?: unknown;
    notice?: unknown;
    fullContent?: unknown;
    threadId?: unknown;
    timestamp?: unknown;
}, {
    [x: string]: any;
    messageId?: unknown;
    role?: unknown;
    contentPreview?: unknown;
    notice?: unknown;
    fullContent?: unknown;
    threadId?: unknown;
    timestamp?: unknown;
}>;
export type AgentMessage = z.infer<typeof AgentMessageSchema>;
/** One authorized history page. Pagination metadata stays in the API envelope. */
export declare const AgentMessagePageSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        messageId: any;
        role: any;
        contentPreview: z.ZodString;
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
        fullContent: z.ZodString;
        threadId: any;
        timestamp: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        messageId?: unknown;
        role?: unknown;
        contentPreview?: unknown;
        notice?: unknown;
        fullContent?: unknown;
        threadId?: unknown;
        timestamp?: unknown;
    }, {
        [x: string]: any;
        messageId?: unknown;
        role?: unknown;
        contentPreview?: unknown;
        notice?: unknown;
        fullContent?: unknown;
        threadId?: unknown;
        timestamp?: unknown;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    items: {
        [x: string]: any;
        messageId?: unknown;
        role?: unknown;
        contentPreview?: unknown;
        notice?: unknown;
        fullContent?: unknown;
        threadId?: unknown;
        timestamp?: unknown;
    }[];
}, {
    items: {
        [x: string]: any;
        messageId?: unknown;
        role?: unknown;
        contentPreview?: unknown;
        notice?: unknown;
        fullContent?: unknown;
        threadId?: unknown;
        timestamp?: unknown;
    }[];
}>;
export type AgentMessagePage = z.infer<typeof AgentMessagePageSchema>;
export declare const AgentChildSchema: z.ZodObject<{
    agentId: any;
    name: any;
    status: z.ZodEnum<["idle", "thinking", "executing", "waiting_approval", "waiting_input", "error", "offline"]>;
    taskId: any;
    purpose: z.ZodOptional<z.ZodString>;
    parentAgentId: any;
    createdAt: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    agentId?: unknown;
    name?: unknown;
    status?: unknown;
    taskId?: unknown;
    purpose?: unknown;
    parentAgentId?: unknown;
    createdAt?: unknown;
}, {
    [x: string]: any;
    agentId?: unknown;
    name?: unknown;
    status?: unknown;
    taskId?: unknown;
    purpose?: unknown;
    parentAgentId?: unknown;
    createdAt?: unknown;
}>;
export type AgentChild = z.infer<typeof AgentChildSchema>;
export declare const RestoreAgentCoreDocumentBodySchema: z.ZodObject<{
    role: z.ZodEnum<["identity", "working_rules"]>;
    pageId: z.ZodString;
    expectedPublishedVersionId: z.ZodString;
}, "strict", z.ZodTypeAny, {
    role: "identity" | "working_rules";
    pageId: string;
    expectedPublishedVersionId: string;
}, {
    role: "identity" | "working_rules";
    pageId: string;
    expectedPublishedVersionId: string;
}>;
export declare const AgentDocumentsResponseSchema: z.ZodObject<{
    space: z.ZodNullable<z.ZodDiscriminatedUnion<"canRead", [z.ZodObject<{
        canRead: z.ZodLiteral<false>;
    }, "strip", z.ZodTypeAny, {
        canRead: false;
    }, {
        canRead: false;
    }>, z.ZodObject<{
        canRead: z.ZodLiteral<true>;
        id: z.ZodString;
        name: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        canRead?: unknown;
        id?: unknown;
        name?: unknown;
    }, {
        [x: string]: any;
        canRead?: unknown;
        id?: unknown;
        name?: unknown;
    }>]>>;
    core: z.ZodOptional<z.ZodDiscriminatedUnion<"state", [z.ZodObject<{
        state: z.ZodEnum<["active", "oversized"]>;
    }, "strip", z.ZodTypeAny, {
        state: "active" | "oversized";
    }, {
        state: "active" | "oversized";
    }>, z.ZodObject<{
        state: z.ZodLiteral<"restore_required">;
        canRestore: z.ZodBoolean;
        files: z.ZodArray<z.ZodObject<{
            role: z.ZodEnum<["identity", "working_rules"]>;
            pageId: z.ZodString;
            versionId: z.ZodString;
            filename: z.ZodEnum<["AGENTS.md", "personality.md"]>;
        }, "strip", z.ZodTypeAny, {
            role: "identity" | "working_rules";
            pageId: string;
            versionId: string;
            filename: "AGENTS.md" | "personality.md";
        }, {
            role: "identity" | "working_rules";
            pageId: string;
            versionId: string;
            filename: "AGENTS.md" | "personality.md";
        }>, "many">;
    }, "strip", z.ZodTypeAny, {
        state: "restore_required";
        canRestore: boolean;
        files: {
            role: "identity" | "working_rules";
            pageId: string;
            versionId: string;
            filename: "AGENTS.md" | "personality.md";
        }[];
    }, {
        state: "restore_required";
        canRestore: boolean;
        files: {
            role: "identity" | "working_rules";
            pageId: string;
            versionId: string;
            filename: "AGENTS.md" | "personality.md";
        }[];
    }>]>>;
    coreDocuments: z.ZodOptional<z.ZodArray<z.ZodObject<{
        filename: z.ZodEnum<["AGENTS.md", "personality.md"]>;
        pageId: z.ZodString;
        role: z.ZodEnum<["identity", "working_rules"]>;
        versionId: z.ZodString;
        versionNumber: z.ZodNumber;
        markdown: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        role: "identity" | "working_rules";
        pageId: string;
        versionId: string;
        filename: "AGENTS.md" | "personality.md";
        versionNumber: number;
        markdown: string;
    }, {
        role: "identity" | "working_rules";
        pageId: string;
        versionId: string;
        filename: "AGENTS.md" | "personality.md";
        versionNumber: number;
        markdown: string;
    }>, "many">>;
    projectedCoreDocuments: z.ZodOptional<z.ZodArray<z.ZodObject<{
        filename: z.ZodEnum<["AGENTS.md", "personality.md"]>;
        markdown: z.ZodString;
        role: z.ZodEnum<["identity", "working_rules"]>;
    }, "strip", z.ZodTypeAny, {
        role: "identity" | "working_rules";
        filename: "AGENTS.md" | "personality.md";
        markdown: string;
    }, {
        role: "identity" | "working_rules";
        filename: "AGENTS.md" | "personality.md";
        markdown: string;
    }>, "many">>;
}, "strip", z.ZodTypeAny, {
    space: {
        canRead: false;
    } | {
        [x: string]: any;
        canRead?: unknown;
        id?: unknown;
        name?: unknown;
    } | null;
    core?: {
        state: "active" | "oversized";
    } | {
        state: "restore_required";
        canRestore: boolean;
        files: {
            role: "identity" | "working_rules";
            pageId: string;
            versionId: string;
            filename: "AGENTS.md" | "personality.md";
        }[];
    } | undefined;
    coreDocuments?: {
        role: "identity" | "working_rules";
        pageId: string;
        versionId: string;
        filename: "AGENTS.md" | "personality.md";
        versionNumber: number;
        markdown: string;
    }[] | undefined;
    projectedCoreDocuments?: {
        role: "identity" | "working_rules";
        filename: "AGENTS.md" | "personality.md";
        markdown: string;
    }[] | undefined;
}, {
    space: {
        canRead: false;
    } | {
        [x: string]: any;
        canRead?: unknown;
        id?: unknown;
        name?: unknown;
    } | null;
    core?: {
        state: "active" | "oversized";
    } | {
        state: "restore_required";
        canRestore: boolean;
        files: {
            role: "identity" | "working_rules";
            pageId: string;
            versionId: string;
            filename: "AGENTS.md" | "personality.md";
        }[];
    } | undefined;
    coreDocuments?: {
        role: "identity" | "working_rules";
        pageId: string;
        versionId: string;
        filename: "AGENTS.md" | "personality.md";
        versionNumber: number;
        markdown: string;
    }[] | undefined;
    projectedCoreDocuments?: {
        role: "identity" | "working_rules";
        filename: "AGENTS.md" | "personality.md";
        markdown: string;
    }[] | undefined;
}>;
export type AgentDocumentsResponse = z.infer<typeof AgentDocumentsResponseSchema>;
