import { z } from 'zod';
export declare const AgentTriggerStatusSchema: z.ZodEnum<["active", "paused", "error", "needs_reauthorization"]>;
export type AgentTriggerStatus = z.infer<typeof AgentTriggerStatusSchema>;
/**
 * Whose a trigger is: `private` is one person's, read and changed by them
 * alone, and its runs act as that person; `team` is read by everybody who can
 * use its agent, and its runs act as the agent itself
 * (docs/standards/trigger-visibility.md). The words are the agent's own
 * (`AgentVisibilitySchema`), restated because that file re-exports this one.
 */
export declare const AgentTriggerVisibilitySchema: z.ZodEnum<["team", "private"]>;
export type AgentTriggerVisibility = z.infer<typeof AgentTriggerVisibilitySchema>;
export declare const AgentTriggerRecordSchema: z.ZodObject<{
    privateManualStart: z.ZodOptional<z.ZodBoolean>;
    scopeProjectId: z.ZodOptional<z.ZodString>;
    id: z.ZodString;
    agentId: any;
    workflowInstallationId: z.ZodOptional<z.ZodString>;
    type: z.ZodEnum<["manual", "scheduled", "webhook", "event", "interval", "ticket_changed", "document_changed"]>;
    status: z.ZodEnum<["active", "paused", "error", "needs_reauthorization"]>;
    visibility: z.ZodEnum<["team", "private"]>;
    enabled: z.ZodBoolean;
    name: z.ZodOptional<z.ZodString>;
    description: z.ZodOptional<z.ZodString>;
    config: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    healthReason: z.ZodOptional<z.ZodString>;
    healthDetail: z.ZodOptional<z.ZodString>;
    webhookApiKey: z.ZodOptional<z.ZodString>;
    hasWebhookSigningSecret: z.ZodOptional<z.ZodBoolean>;
    targetChannelId: any;
    targetThreadId: any;
    lastFiredAt: any;
    nextRunAt: any;
    done: z.ZodOptional<z.ZodBoolean>;
    retiredAt: z.ZodOptional<z.ZodString>;
    createdAt: any;
    updatedAt: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    privateManualStart?: unknown;
    scopeProjectId?: unknown;
    id?: unknown;
    agentId?: unknown;
    workflowInstallationId?: unknown;
    type?: unknown;
    status?: unknown;
    visibility?: unknown;
    enabled?: unknown;
    name?: unknown;
    description?: unknown;
    config?: unknown;
    healthReason?: unknown;
    healthDetail?: unknown;
    webhookApiKey?: unknown;
    hasWebhookSigningSecret?: unknown;
    targetChannelId?: unknown;
    targetThreadId?: unknown;
    lastFiredAt?: unknown;
    nextRunAt?: unknown;
    done?: unknown;
    retiredAt?: unknown;
    createdAt?: unknown;
    updatedAt?: unknown;
}, {
    [x: string]: any;
    privateManualStart?: unknown;
    scopeProjectId?: unknown;
    id?: unknown;
    agentId?: unknown;
    workflowInstallationId?: unknown;
    type?: unknown;
    status?: unknown;
    visibility?: unknown;
    enabled?: unknown;
    name?: unknown;
    description?: unknown;
    config?: unknown;
    healthReason?: unknown;
    healthDetail?: unknown;
    webhookApiKey?: unknown;
    hasWebhookSigningSecret?: unknown;
    targetChannelId?: unknown;
    targetThreadId?: unknown;
    lastFiredAt?: unknown;
    nextRunAt?: unknown;
    done?: unknown;
    retiredAt?: unknown;
    createdAt?: unknown;
    updatedAt?: unknown;
}>;
export type AgentTriggerRecord = z.infer<typeof AgentTriggerRecordSchema>;
export declare const CreateAgentTriggerBodySchema: z.ZodObject<{
    type: z.ZodEnum<["manual", "scheduled", "webhook", "event", "interval", "ticket_changed", "document_changed"]>;
    name: z.ZodOptional<z.ZodString>;
    description: z.ZodOptional<z.ZodString>;
    enabled: z.ZodOptional<z.ZodBoolean>;
    visibility: z.ZodOptional<z.ZodEnum<["team", "private"]>>;
    config: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    nextRunAt: any;
    targetChannelId: any;
    targetThreadId: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    type?: unknown;
    name?: unknown;
    description?: unknown;
    enabled?: unknown;
    visibility?: unknown;
    config?: unknown;
    nextRunAt?: unknown;
    targetChannelId?: unknown;
    targetThreadId?: unknown;
}, {
    [x: string]: any;
    type?: unknown;
    name?: unknown;
    description?: unknown;
    enabled?: unknown;
    visibility?: unknown;
    config?: unknown;
    nextRunAt?: unknown;
    targetChannelId?: unknown;
    targetThreadId?: unknown;
}>;
export type CreateAgentTriggerBody = z.infer<typeof CreateAgentTriggerBodySchema>;
/**
 * What a trigger is doing *right now*, kept apart from the trigger record
 * itself: one is configuration a person edits, the other is run state that
 * changes under them, and folding the second into the first would make every
 * trigger read pay for a run aggregate.
 *
 * `running` is a list rather than a flag, and that is the whole answer to
 * "what if two are executing at once". A trigger fires by writing an
 * `AgentTriggerDelivery`, and `Run.triggerDeliveryId` is unique — so one
 * delivery carries at most one run, two concurrent executions are two entries
 * with two delivery ids, and nothing has to be inferred from timestamps. A
 * surface renders the count it is given; it never decides whether "running"
 * means one thing or two.
 */
export declare const AgentTriggerRunSchema: z.ZodObject<{
    runId: z.ZodString;
    deliveryId: z.ZodNullable<z.ZodString>;
    startedAt: any;
    status: z.ZodEnum<["pending", "running", "waiting_approval", "waiting_input", "completed", "failed", "cancelled"]>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    runId?: unknown;
    deliveryId?: unknown;
    startedAt?: unknown;
    status?: unknown;
}, {
    [x: string]: any;
    runId?: unknown;
    deliveryId?: unknown;
    startedAt?: unknown;
    status?: unknown;
}>;
export type AgentTriggerRun = z.infer<typeof AgentTriggerRunSchema>;
export declare const AgentTriggerActivityRecordSchema: z.ZodObject<{
    triggerId: z.ZodString;
    running: z.ZodArray<z.ZodObject<{
        runId: z.ZodString;
        deliveryId: z.ZodNullable<z.ZodString>;
        startedAt: any;
        status: z.ZodEnum<["pending", "running", "waiting_approval", "waiting_input", "completed", "failed", "cancelled"]>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        runId?: unknown;
        deliveryId?: unknown;
        startedAt?: unknown;
        status?: unknown;
    }, {
        [x: string]: any;
        runId?: unknown;
        deliveryId?: unknown;
        startedAt?: unknown;
        status?: unknown;
    }>, "many">;
    /**
     * How this trigger's most recent *finished* run ended — what turns a row
     * green once its spinner stops. Deliberately the run's outcome and not the
     * delivery's status: a delivery is `delivered` the moment the run is
     * enqueued, which says the trigger fired, not that the work succeeded.
     */
    lastOutcome: z.ZodNullable<z.ZodEnum<["completed", "failed", "cancelled"]>>;
    lastFinishedAt: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    triggerId?: unknown;
    running?: unknown;
    lastOutcome?: unknown;
    lastFinishedAt?: unknown;
}, {
    [x: string]: any;
    triggerId?: unknown;
    running?: unknown;
    lastOutcome?: unknown;
    lastFinishedAt?: unknown;
}>;
export type AgentTriggerActivityRecord = z.infer<typeof AgentTriggerActivityRecordSchema>;
/**
 * One row of an agent's done one-off schedules: the record, and how its run
 * ended. The outcome rides with the row because these are read a page at a
 * time, and the activity read beside the live list would otherwise have to
 * cover every schedule the agent ever finished.
 */
export declare const AgentDoneTriggerRecordSchema: z.ZodObject<{
    trigger: z.ZodObject<{
        privateManualStart: z.ZodOptional<z.ZodBoolean>;
        scopeProjectId: z.ZodOptional<z.ZodString>;
        id: z.ZodString;
        agentId: any;
        workflowInstallationId: z.ZodOptional<z.ZodString>;
        type: z.ZodEnum<["manual", "scheduled", "webhook", "event", "interval", "ticket_changed", "document_changed"]>;
        status: z.ZodEnum<["active", "paused", "error", "needs_reauthorization"]>;
        visibility: z.ZodEnum<["team", "private"]>;
        enabled: z.ZodBoolean;
        name: z.ZodOptional<z.ZodString>;
        description: z.ZodOptional<z.ZodString>;
        config: z.ZodRecord<z.ZodString, z.ZodUnknown>;
        healthReason: z.ZodOptional<z.ZodString>;
        healthDetail: z.ZodOptional<z.ZodString>;
        webhookApiKey: z.ZodOptional<z.ZodString>;
        hasWebhookSigningSecret: z.ZodOptional<z.ZodBoolean>;
        targetChannelId: any;
        targetThreadId: any;
        lastFiredAt: any;
        nextRunAt: any;
        done: z.ZodOptional<z.ZodBoolean>;
        retiredAt: z.ZodOptional<z.ZodString>;
        createdAt: any;
        updatedAt: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        privateManualStart?: unknown;
        scopeProjectId?: unknown;
        id?: unknown;
        agentId?: unknown;
        workflowInstallationId?: unknown;
        type?: unknown;
        status?: unknown;
        visibility?: unknown;
        enabled?: unknown;
        name?: unknown;
        description?: unknown;
        config?: unknown;
        healthReason?: unknown;
        healthDetail?: unknown;
        webhookApiKey?: unknown;
        hasWebhookSigningSecret?: unknown;
        targetChannelId?: unknown;
        targetThreadId?: unknown;
        lastFiredAt?: unknown;
        nextRunAt?: unknown;
        done?: unknown;
        retiredAt?: unknown;
        createdAt?: unknown;
        updatedAt?: unknown;
    }, {
        [x: string]: any;
        privateManualStart?: unknown;
        scopeProjectId?: unknown;
        id?: unknown;
        agentId?: unknown;
        workflowInstallationId?: unknown;
        type?: unknown;
        status?: unknown;
        visibility?: unknown;
        enabled?: unknown;
        name?: unknown;
        description?: unknown;
        config?: unknown;
        healthReason?: unknown;
        healthDetail?: unknown;
        webhookApiKey?: unknown;
        hasWebhookSigningSecret?: unknown;
        targetChannelId?: unknown;
        targetThreadId?: unknown;
        lastFiredAt?: unknown;
        nextRunAt?: unknown;
        done?: unknown;
        retiredAt?: unknown;
        createdAt?: unknown;
        updatedAt?: unknown;
    }>;
    lastOutcome: z.ZodNullable<z.ZodEnum<["completed", "failed", "cancelled"]>>;
}, "strip", z.ZodTypeAny, {
    lastOutcome: "completed" | "failed" | "cancelled" | null;
    trigger: {
        [x: string]: any;
        privateManualStart?: unknown;
        scopeProjectId?: unknown;
        id?: unknown;
        agentId?: unknown;
        workflowInstallationId?: unknown;
        type?: unknown;
        status?: unknown;
        visibility?: unknown;
        enabled?: unknown;
        name?: unknown;
        description?: unknown;
        config?: unknown;
        healthReason?: unknown;
        healthDetail?: unknown;
        webhookApiKey?: unknown;
        hasWebhookSigningSecret?: unknown;
        targetChannelId?: unknown;
        targetThreadId?: unknown;
        lastFiredAt?: unknown;
        nextRunAt?: unknown;
        done?: unknown;
        retiredAt?: unknown;
        createdAt?: unknown;
        updatedAt?: unknown;
    };
}, {
    lastOutcome: "completed" | "failed" | "cancelled" | null;
    trigger: {
        [x: string]: any;
        privateManualStart?: unknown;
        scopeProjectId?: unknown;
        id?: unknown;
        agentId?: unknown;
        workflowInstallationId?: unknown;
        type?: unknown;
        status?: unknown;
        visibility?: unknown;
        enabled?: unknown;
        name?: unknown;
        description?: unknown;
        config?: unknown;
        healthReason?: unknown;
        healthDetail?: unknown;
        webhookApiKey?: unknown;
        hasWebhookSigningSecret?: unknown;
        targetChannelId?: unknown;
        targetThreadId?: unknown;
        lastFiredAt?: unknown;
        nextRunAt?: unknown;
        done?: unknown;
        retiredAt?: unknown;
        createdAt?: unknown;
        updatedAt?: unknown;
    };
}>;
export type AgentDoneTriggerRecord = z.infer<typeof AgentDoneTriggerRecordSchema>;
/**
 * Which of an agent's triggers a list read answers. Absent is all of them;
 * `live` leaves out the done one-off schedules, which are read a page at a time.
 */
export declare const AgentTriggerListQuerySchema: z.ZodObject<{
    state: z.ZodOptional<z.ZodEnum<["live"]>>;
}, "strip", z.ZodTypeAny, {
    state?: "live" | undefined;
}, {
    state?: "live" | undefined;
}>;
export type AgentTriggerListQuery = z.infer<typeof AgentTriggerListQuerySchema>;
/** A page of done one-off schedules; `threadId` narrows it to one conversation's, as its Triggers tab asks. */
export declare const AgentDoneTriggerListQuerySchema: any;
export type AgentDoneTriggerListQuery = z.infer<typeof AgentDoneTriggerListQuerySchema>;
