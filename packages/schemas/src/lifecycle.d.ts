import { z } from 'zod';
export declare const AgentStatusSchema: z.ZodEnum<["idle", "thinking", "executing", "waiting_approval", "waiting_input", "error", "offline"]>;
export type AgentStatus = z.infer<typeof AgentStatusSchema>;
export declare const AgentKindSchema: z.ZodEnum<["shared", "personal_assistant"]>;
export type AgentKind = z.infer<typeof AgentKindSchema>;
export declare const AgentSurfacePolicySchema: z.ZodEnum<["shared", "dm_only"]>;
export type AgentSurfacePolicy = z.infer<typeof AgentSurfacePolicySchema>;
/** Least to most thinking; the order is what `isEffortAbove` and Quick thinking read. */
export declare const AGENT_EFFORTS: readonly ["none", "low", "medium", "high", "xhigh", "max"];
export declare const AgentEffortSchema: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
export type AgentEffort = z.infer<typeof AgentEffortSchema>;
export declare const DEFAULT_AGENT_EFFORT: AgentEffort;
export type ProviderReasoningEffort = 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export declare const reasoningEffortForAgentEffort: (effort: AgentEffort) => ProviderReasoningEffort;
export declare const AgentRunLimitsSchema: z.ZodObject<{
    maxTokens: z.ZodOptional<z.ZodNumber>;
    maxToolCalls: z.ZodOptional<z.ZodNumber>;
    maxIterations: z.ZodOptional<z.ZodNumber>;
    maxWallclockMs: z.ZodOptional<z.ZodNumber>;
    maxCostCents: z.ZodOptional<z.ZodNumber>;
}, "strict", z.ZodTypeAny, {
    maxTokens?: number | undefined;
    maxToolCalls?: number | undefined;
    maxIterations?: number | undefined;
    maxWallclockMs?: number | undefined;
    maxCostCents?: number | undefined;
}, {
    maxTokens?: number | undefined;
    maxToolCalls?: number | undefined;
    maxIterations?: number | undefined;
    maxWallclockMs?: number | undefined;
    maxCostCents?: number | undefined;
}>;
export type AgentRunLimits = z.infer<typeof AgentRunLimitsSchema>;
export declare const AgentDelegationModeSchema: z.ZodEnum<["none", "act_as_requesting_user"]>;
export type AgentDelegationMode = z.infer<typeof AgentDelegationModeSchema>;
export declare const SystemChannelTypeSchema: z.ZodEnum<["personal_assistant", "external_agent", "agent_email", "system_agent", "client_channel"]>;
export type SystemChannelType = z.infer<typeof SystemChannelTypeSchema>;
export declare const AgentTriggerTypeSchema: z.ZodEnum<["manual", "scheduled", "webhook", "event", "interval", "ticket_changed", "document_changed"]>;
export type AgentTriggerType = z.infer<typeof AgentTriggerTypeSchema>;
/**
 * Why a trigger fire did nothing — one vocabulary, asked twice.
 *
 * The webhook receiver asks it **synchronously**, before it queues anything, so
 * a paused trigger and an agent bound to no channel are still the 409s a
 * misconfigured integration has to hear on the delivery it sent
 * (`resolveTriggerFireReadiness`). The worker asks it **again** when the job is
 * claimed, because the queue is at-least-once and a trigger can be paused,
 * unbound or deleted between the 202 and the fire — and a claim-time answer is
 * written onto the `agent_trigger_deliveries` row as its `errorMessage`, so the
 * `dedupeKey` the ack handed the sender resolves to a terminal record of the
 * recheck instead of to nothing at all
 * (docs/standards/horizontal-scaling/overview.md § 3).
 *
 * The literals are the same on both sides deliberately: an operator reading
 * `trigger_paused` off a delivery row is reading the sentence the 409 would
 * have carried had the trigger been paused a second earlier.
 */
export declare const TriggerFireSkipReasonSchema: z.ZodEnum<["agent_not_bound", "trigger_not_found", "trigger_paused", "trigger_authority_changed", "workflow_installation_not_ready"]>;
export type TriggerFireSkipReason = z.infer<typeof TriggerFireSkipReasonSchema>;
/**
 * Authenticated tenant selected when a user creates a scheduled task. PA and
 * other system-owned agents are deliberately not a source of this identity.
 */
export declare const ScheduledTriggerLaunchOriginSchema: any;
export type ScheduledTriggerLaunchOrigin = z.infer<typeof ScheduledTriggerLaunchOriginSchema>;
export declare const RunStatusSchema: z.ZodEnum<["pending", "running", "waiting_approval", "waiting_input", "completed", "failed", "cancelled"]>;
export type RunStatus = z.infer<typeof RunStatusSchema>;
export declare const TaskStatusSchema: z.ZodEnum<["inbox", "assigned", "in_progress", "review", "done", "failed", "cancelled", "awaiting_approval"]>;
export type TaskStatus = z.infer<typeof TaskStatusSchema>;
