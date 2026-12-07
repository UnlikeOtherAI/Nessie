import { z } from 'zod';
/** An exact UOA credit cap selected before a native run is admitted. */
export declare const RunCreditLimitSchema: z.ZodEffects<z.ZodString, string, string>;
export declare const RunCreditBudgetIntentSchema: z.ZodObject<{
    limitCredits: z.ZodEffects<z.ZodString, string, string>;
}, "strict", z.ZodTypeAny, {
    limitCredits: string;
}, {
    limitCredits: string;
}>;
export type RunCreditBudgetIntent = z.infer<typeof RunCreditBudgetIntentSchema>;
export declare const RUN_CREDIT_BUDGET_PREPARE_TOPIC = "run.credit-budget.prepare";
export declare const RunCreditBudgetPrepareJobPayloadSchema: z.ZodObject<{
    runId: any;
    authorizerActorContext: any;
}, "strict", z.ZodTypeAny, {
    [x: string]: any;
    runId?: unknown;
    authorizerActorContext?: unknown;
}, {
    [x: string]: any;
    runId?: unknown;
    authorizerActorContext?: unknown;
}>;
export type RunCreditBudgetPrepareJobPayload = z.infer<typeof RunCreditBudgetPrepareJobPayloadSchema>;
export declare const RunExecuteJobPayloadSchema: z.ZodObject<{
    actorContext: any;
    creditBudgetIntent: z.ZodOptional<z.ZodObject<{
        limitCredits: z.ZodEffects<z.ZodString, string, string>;
    }, "strict", z.ZodTypeAny, {
        limitCredits: string;
    }, {
        limitCredits: string;
    }>>;
    /** Original authorizer of this run's cap; capped pending messages drain alone. */
    creditBudgetAuthorizerContext: any;
    agentId: any;
    principalUserId: z.ZodOptional<z.ZodString>;
    interactive: z.ZodOptional<z.ZodBoolean>;
    /**
     * Every message a drained pending batch folded into this run, in arrival
     * order (the latest is `messageId`). Only the drain sets it. An executor
     * conversation lease carries into a batched run only when every one of
     * these is the lease holder's own composer message, so a batch that mixed
     * in another member's message carries nothing.
     */
    batchMessageIds: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
    /**
     * The person whose own press brought a stopped run back: Continue, a card
     * answer, an approval, or Restart. Only `resumeSuspendedRun` and
     * `restartRun` set it, from the server-side press, on every run that press
     * makes. A card or approval resume acts as the parked run's own actor, so
     * this is the one field that says who pressed: an executor conversation
     * lease carries into a continuation only when it names the lease holder, and
     * the project-operator arm opens on any replay only when it names the actor.
     */
    resumedByUserId: z.ZodOptional<z.ZodString>;
    messageId: any;
    parentPlanId: z.ZodOptional<z.ZodString>;
    parentPlanStepId: z.ZodOptional<z.ZodString>;
    parentWorkflowRunId: z.ZodOptional<z.ZodString>;
    parentWorkflowStepRunId: z.ZodOptional<z.ZodString>;
    promptOverride: z.ZodOptional<z.ZodString>;
    /**
     * Calls the run executes before it asks the model anything — the shape the
     * agentic loop takes for a card press. Set by an approval resume whose
     * continuation must run the exact frozen call (`deepcrm.tool.continue`,
     * id `approval:<approvalId>`).
     */
    preparedToolCalls: z.ZodOptional<z.ZodArray<any, "many">>;
    /** The decision a DeepCRM approval continuation re-issues its parked call with. */
    deepCrmContinuation: z.ZodOptional<z.ZodObject<{
        approvalId: z.ZodString;
        decision: z.ZodEnum<["approved", "rejected"]>;
        note: z.ZodOptional<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        approvalId: string;
        decision: "approved" | "rejected";
        note?: string | undefined;
    }, {
        approvalId: string;
        decision: "approved" | "rejected";
        note?: string | undefined;
    }>>;
    runId: any;
    taskId: any;
    threadId: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    actorContext?: unknown;
    creditBudgetIntent?: unknown;
    creditBudgetAuthorizerContext?: unknown;
    agentId?: unknown;
    principalUserId?: unknown;
    interactive?: unknown;
    batchMessageIds?: unknown;
    resumedByUserId?: unknown;
    messageId?: unknown;
    parentPlanId?: unknown;
    parentPlanStepId?: unknown;
    parentWorkflowRunId?: unknown;
    parentWorkflowStepRunId?: unknown;
    promptOverride?: unknown;
    preparedToolCalls?: unknown;
    deepCrmContinuation?: unknown;
    runId?: unknown;
    taskId?: unknown;
    threadId?: unknown;
}, {
    [x: string]: any;
    actorContext?: unknown;
    creditBudgetIntent?: unknown;
    creditBudgetAuthorizerContext?: unknown;
    agentId?: unknown;
    principalUserId?: unknown;
    interactive?: unknown;
    batchMessageIds?: unknown;
    resumedByUserId?: unknown;
    messageId?: unknown;
    parentPlanId?: unknown;
    parentPlanStepId?: unknown;
    parentWorkflowRunId?: unknown;
    parentWorkflowStepRunId?: unknown;
    promptOverride?: unknown;
    preparedToolCalls?: unknown;
    deepCrmContinuation?: unknown;
    runId?: unknown;
    taskId?: unknown;
    threadId?: unknown;
}>;
export type RunExecuteJobPayload = z.infer<typeof RunExecuteJobPayloadSchema>;
export declare const RUN_COMPLETION_FOLLOWUP_TOPIC = "run.completion.followup";
/** Pointers and the digest of the exact selected evidence admitted into the model transcript. */
export declare const InvestigationReceiptsSchema: z.ZodArray<z.ZodObject<{
    questionId: z.ZodString;
    sourceMessageId: z.ZodString;
    evidenceHash: z.ZodString;
}, "strict", z.ZodTypeAny, {
    sourceMessageId: string;
    questionId: string;
    evidenceHash: string;
}, {
    sourceMessageId: string;
    questionId: string;
    evidenceHash: string;
}>, "many">;
export type InvestigationReceipt = z.infer<typeof InvestigationReceiptsSchema>[number];
export declare const NarrativeCheckpointSourcesSchema: z.ZodEffects<z.ZodObject<{
    version: z.ZodLiteral<1>;
    links: z.ZodArray<z.ZodObject<{
        title: z.ZodOptional<z.ZodString>;
        url: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        url: string;
        title?: string | undefined;
    }, {
        url: string;
        title?: string | undefined;
    }>, "many">;
    investigationReceipts: z.ZodArray<z.ZodObject<{
        questionId: z.ZodString;
        sourceMessageId: z.ZodString;
        evidenceHash: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        sourceMessageId: string;
        questionId: string;
        evidenceHash: string;
    }, {
        sourceMessageId: string;
        questionId: string;
        evidenceHash: string;
    }>, "many">;
}, "strict", z.ZodTypeAny, {
    version: 1;
    links: {
        url: string;
        title?: string | undefined;
    }[];
    investigationReceipts: {
        sourceMessageId: string;
        questionId: string;
        evidenceHash: string;
    }[];
}, {
    version: 1;
    links: {
        url: string;
        title?: string | undefined;
    }[];
    investigationReceipts: {
        sourceMessageId: string;
        questionId: string;
        evidenceHash: string;
    }[];
}>, {
    version: 1;
    links: {
        url: string;
        title?: string | undefined;
    }[];
    investigationReceipts: {
        sourceMessageId: string;
        questionId: string;
        evidenceHash: string;
    }[];
}, {
    version: 1;
    links: {
        url: string;
        title?: string | undefined;
    }[];
    investigationReceipts: {
        sourceMessageId: string;
        questionId: string;
        evidenceHash: string;
    }[];
}>;
/** Required work queued atomically with a successful run's terminal commit. */
export declare const RunCompletionFollowupJobPayloadSchema: z.ZodObject<{
    completedAt: any;
    delivery: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        kind: z.ZodLiteral<"message">;
        authoredByOwner: z.ZodBoolean;
        metadata: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
        content: z.ZodString;
        createdAt: any;
        messageId: z.ZodString;
        restricted: z.ZodBoolean;
        role: z.ZodEnum<["assistant", "user"]>;
        reply: z.ZodOptional<z.ZodObject<{
            rootMessageId: z.ZodString;
            replyCount: z.ZodNumber;
            lastReplyAt: any;
            replyParticipantIds: z.ZodArray<z.ZodString, "many">;
        }, "strip", z.ZodTypeAny, {
            [x: string]: any;
            rootMessageId?: unknown;
            replyCount?: unknown;
            lastReplyAt?: unknown;
            replyParticipantIds?: unknown;
        }, {
            [x: string]: any;
            rootMessageId?: unknown;
            replyCount?: unknown;
            lastReplyAt?: unknown;
            replyParticipantIds?: unknown;
        }>>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        kind?: unknown;
        authoredByOwner?: unknown;
        metadata?: unknown;
        content?: unknown;
        createdAt?: unknown;
        messageId?: unknown;
        restricted?: unknown;
        role?: unknown;
        reply?: unknown;
    }, {
        [x: string]: any;
        kind?: unknown;
        authoredByOwner?: unknown;
        metadata?: unknown;
        content?: unknown;
        createdAt?: unknown;
        messageId?: unknown;
        restricted?: unknown;
        role?: unknown;
        reply?: unknown;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"reaction">;
        sourceMessageId: z.ZodString;
        /**
         * Set when the platform itself marked the message — a one-on-one request
         * done without a written reply — so the follow-up announces it. A
         * reaction the agent added through `react` was announced when it was made.
         */
        emoji: z.ZodOptional<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        kind: "reaction";
        sourceMessageId: string;
        emoji?: string | undefined;
    }, {
        kind: "reaction";
        sourceMessageId: string;
        emoji?: string | undefined;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"silent">;
    }, "strip", z.ZodTypeAny, {
        kind: "silent";
    }, {
        kind: "silent";
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"watch">;
        content: z.ZodString;
        editedAt: any;
        messageId: z.ZodString;
        restricted: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        kind?: unknown;
        content?: unknown;
        editedAt?: unknown;
        messageId?: unknown;
        restricted?: unknown;
    }, {
        [x: string]: any;
        kind?: unknown;
        content?: unknown;
        editedAt?: unknown;
        messageId?: unknown;
        restricted?: unknown;
    }>]>;
    investigationReceipts: z.ZodOptional<z.ZodArray<z.ZodObject<{
        questionId: z.ZodString;
        sourceMessageId: z.ZodString;
        evidenceHash: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        sourceMessageId: string;
        questionId: string;
        evidenceHash: string;
    }, {
        sourceMessageId: string;
        questionId: string;
        evidenceHash: string;
    }>, "many">>;
    iterations: z.ZodNumber;
    planId: z.ZodString;
    responseText: z.ZodString;
    rootStepId: z.ZodString;
    source: z.ZodObject<{
        actorContext: any;
        creditBudgetIntent: z.ZodOptional<z.ZodObject<{
            limitCredits: z.ZodEffects<z.ZodString, string, string>;
        }, "strict", z.ZodTypeAny, {
            limitCredits: string;
        }, {
            limitCredits: string;
        }>>;
        /** Original authorizer of this run's cap; capped pending messages drain alone. */
        creditBudgetAuthorizerContext: any;
        agentId: any;
        principalUserId: z.ZodOptional<z.ZodString>;
        interactive: z.ZodOptional<z.ZodBoolean>;
        /**
         * Every message a drained pending batch folded into this run, in arrival
         * order (the latest is `messageId`). Only the drain sets it. An executor
         * conversation lease carries into a batched run only when every one of
         * these is the lease holder's own composer message, so a batch that mixed
         * in another member's message carries nothing.
         */
        batchMessageIds: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
        /**
         * The person whose own press brought a stopped run back: Continue, a card
         * answer, an approval, or Restart. Only `resumeSuspendedRun` and
         * `restartRun` set it, from the server-side press, on every run that press
         * makes. A card or approval resume acts as the parked run's own actor, so
         * this is the one field that says who pressed: an executor conversation
         * lease carries into a continuation only when it names the lease holder, and
         * the project-operator arm opens on any replay only when it names the actor.
         */
        resumedByUserId: z.ZodOptional<z.ZodString>;
        messageId: any;
        parentPlanId: z.ZodOptional<z.ZodString>;
        parentPlanStepId: z.ZodOptional<z.ZodString>;
        parentWorkflowRunId: z.ZodOptional<z.ZodString>;
        parentWorkflowStepRunId: z.ZodOptional<z.ZodString>;
        promptOverride: z.ZodOptional<z.ZodString>;
        /**
         * Calls the run executes before it asks the model anything — the shape the
         * agentic loop takes for a card press. Set by an approval resume whose
         * continuation must run the exact frozen call (`deepcrm.tool.continue`,
         * id `approval:<approvalId>`).
         */
        preparedToolCalls: z.ZodOptional<z.ZodArray<any, "many">>;
        /** The decision a DeepCRM approval continuation re-issues its parked call with. */
        deepCrmContinuation: z.ZodOptional<z.ZodObject<{
            approvalId: z.ZodString;
            decision: z.ZodEnum<["approved", "rejected"]>;
            note: z.ZodOptional<z.ZodString>;
        }, "strict", z.ZodTypeAny, {
            approvalId: string;
            decision: "approved" | "rejected";
            note?: string | undefined;
        }, {
            approvalId: string;
            decision: "approved" | "rejected";
            note?: string | undefined;
        }>>;
        runId: any;
        taskId: any;
        threadId: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        actorContext?: unknown;
        creditBudgetIntent?: unknown;
        creditBudgetAuthorizerContext?: unknown;
        agentId?: unknown;
        principalUserId?: unknown;
        interactive?: unknown;
        batchMessageIds?: unknown;
        resumedByUserId?: unknown;
        messageId?: unknown;
        parentPlanId?: unknown;
        parentPlanStepId?: unknown;
        parentWorkflowRunId?: unknown;
        parentWorkflowStepRunId?: unknown;
        promptOverride?: unknown;
        preparedToolCalls?: unknown;
        deepCrmContinuation?: unknown;
        runId?: unknown;
        taskId?: unknown;
        threadId?: unknown;
    }, {
        [x: string]: any;
        actorContext?: unknown;
        creditBudgetIntent?: unknown;
        creditBudgetAuthorizerContext?: unknown;
        agentId?: unknown;
        principalUserId?: unknown;
        interactive?: unknown;
        batchMessageIds?: unknown;
        resumedByUserId?: unknown;
        messageId?: unknown;
        parentPlanId?: unknown;
        parentPlanStepId?: unknown;
        parentWorkflowRunId?: unknown;
        parentWorkflowStepRunId?: unknown;
        promptOverride?: unknown;
        preparedToolCalls?: unknown;
        deepCrmContinuation?: unknown;
        runId?: unknown;
        taskId?: unknown;
        threadId?: unknown;
    }>;
    toolCallsUsed: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    completedAt?: unknown;
    delivery?: unknown;
    investigationReceipts?: unknown;
    iterations?: unknown;
    planId?: unknown;
    responseText?: unknown;
    rootStepId?: unknown;
    source?: unknown;
    toolCallsUsed?: unknown;
}, {
    [x: string]: any;
    completedAt?: unknown;
    delivery?: unknown;
    investigationReceipts?: unknown;
    iterations?: unknown;
    planId?: unknown;
    responseText?: unknown;
    rootStepId?: unknown;
    source?: unknown;
    toolCallsUsed?: unknown;
}>;
export type RunCompletionFollowupJobPayload = z.infer<typeof RunCompletionFollowupJobPayloadSchema>;
/**
 * A non-interactive run's auto-continuation, waiting for its (agent, thread)
 * slot. A continuation that finds the slot taken waits for it rather than
 * leaving the stopped work to whichever run holds it
 * (docs/standards/tech-and-run-budgets.md → "Three kinds of checkpoint").
 */
export declare const RUN_AUTO_CONTINUATION_TOPIC = "run.auto_continuation";
export declare const RunAutoContinuationJobPayloadSchema: z.ZodObject<{
    /** How many times this continuation has tried to start, this one included. */
    attempt: z.ZodNumber;
    checkpointId: z.ZodString;
    /** The stopped run's own job, which its continuation replays. */
    source: z.ZodObject<{
        actorContext: any;
        creditBudgetIntent: z.ZodOptional<z.ZodObject<{
            limitCredits: z.ZodEffects<z.ZodString, string, string>;
        }, "strict", z.ZodTypeAny, {
            limitCredits: string;
        }, {
            limitCredits: string;
        }>>;
        /** Original authorizer of this run's cap; capped pending messages drain alone. */
        creditBudgetAuthorizerContext: any;
        agentId: any;
        principalUserId: z.ZodOptional<z.ZodString>;
        interactive: z.ZodOptional<z.ZodBoolean>;
        /**
         * Every message a drained pending batch folded into this run, in arrival
         * order (the latest is `messageId`). Only the drain sets it. An executor
         * conversation lease carries into a batched run only when every one of
         * these is the lease holder's own composer message, so a batch that mixed
         * in another member's message carries nothing.
         */
        batchMessageIds: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
        /**
         * The person whose own press brought a stopped run back: Continue, a card
         * answer, an approval, or Restart. Only `resumeSuspendedRun` and
         * `restartRun` set it, from the server-side press, on every run that press
         * makes. A card or approval resume acts as the parked run's own actor, so
         * this is the one field that says who pressed: an executor conversation
         * lease carries into a continuation only when it names the lease holder, and
         * the project-operator arm opens on any replay only when it names the actor.
         */
        resumedByUserId: z.ZodOptional<z.ZodString>;
        messageId: any;
        parentPlanId: z.ZodOptional<z.ZodString>;
        parentPlanStepId: z.ZodOptional<z.ZodString>;
        parentWorkflowRunId: z.ZodOptional<z.ZodString>;
        parentWorkflowStepRunId: z.ZodOptional<z.ZodString>;
        promptOverride: z.ZodOptional<z.ZodString>;
        /**
         * Calls the run executes before it asks the model anything — the shape the
         * agentic loop takes for a card press. Set by an approval resume whose
         * continuation must run the exact frozen call (`deepcrm.tool.continue`,
         * id `approval:<approvalId>`).
         */
        preparedToolCalls: z.ZodOptional<z.ZodArray<any, "many">>;
        /** The decision a DeepCRM approval continuation re-issues its parked call with. */
        deepCrmContinuation: z.ZodOptional<z.ZodObject<{
            approvalId: z.ZodString;
            decision: z.ZodEnum<["approved", "rejected"]>;
            note: z.ZodOptional<z.ZodString>;
        }, "strict", z.ZodTypeAny, {
            approvalId: string;
            decision: "approved" | "rejected";
            note?: string | undefined;
        }, {
            approvalId: string;
            decision: "approved" | "rejected";
            note?: string | undefined;
        }>>;
        runId: any;
        taskId: any;
        threadId: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        actorContext?: unknown;
        creditBudgetIntent?: unknown;
        creditBudgetAuthorizerContext?: unknown;
        agentId?: unknown;
        principalUserId?: unknown;
        interactive?: unknown;
        batchMessageIds?: unknown;
        resumedByUserId?: unknown;
        messageId?: unknown;
        parentPlanId?: unknown;
        parentPlanStepId?: unknown;
        parentWorkflowRunId?: unknown;
        parentWorkflowStepRunId?: unknown;
        promptOverride?: unknown;
        preparedToolCalls?: unknown;
        deepCrmContinuation?: unknown;
        runId?: unknown;
        taskId?: unknown;
        threadId?: unknown;
    }, {
        [x: string]: any;
        actorContext?: unknown;
        creditBudgetIntent?: unknown;
        creditBudgetAuthorizerContext?: unknown;
        agentId?: unknown;
        principalUserId?: unknown;
        interactive?: unknown;
        batchMessageIds?: unknown;
        resumedByUserId?: unknown;
        messageId?: unknown;
        parentPlanId?: unknown;
        parentPlanStepId?: unknown;
        parentWorkflowRunId?: unknown;
        parentWorkflowStepRunId?: unknown;
        promptOverride?: unknown;
        preparedToolCalls?: unknown;
        deepCrmContinuation?: unknown;
        runId?: unknown;
        taskId?: unknown;
        threadId?: unknown;
    }>;
    stoppedRun: z.ZodObject<{
        agentId: z.ZodString;
        channelId: z.ZodString;
        id: z.ZodString;
        organizationId: z.ZodString;
        principalUserId: z.ZodNullable<z.ZodString>;
        replyPlacement: z.ZodNullable<z.ZodEnum<["channel", "thread"]>>;
        threadId: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        id: string;
        agentId: string;
        channelId: string;
        threadId: string;
        principalUserId: string | null;
        organizationId: string;
        replyPlacement: "channel" | "thread" | null;
    }, {
        id: string;
        agentId: string;
        channelId: string;
        threadId: string;
        principalUserId: string | null;
        organizationId: string;
        replyPlacement: "channel" | "thread" | null;
    }>;
}, "strip", z.ZodTypeAny, {
    source: {
        [x: string]: any;
        actorContext?: unknown;
        creditBudgetIntent?: unknown;
        creditBudgetAuthorizerContext?: unknown;
        agentId?: unknown;
        principalUserId?: unknown;
        interactive?: unknown;
        batchMessageIds?: unknown;
        resumedByUserId?: unknown;
        messageId?: unknown;
        parentPlanId?: unknown;
        parentPlanStepId?: unknown;
        parentWorkflowRunId?: unknown;
        parentWorkflowStepRunId?: unknown;
        promptOverride?: unknown;
        preparedToolCalls?: unknown;
        deepCrmContinuation?: unknown;
        runId?: unknown;
        taskId?: unknown;
        threadId?: unknown;
    };
    attempt: number;
    checkpointId: string;
    stoppedRun: {
        id: string;
        agentId: string;
        channelId: string;
        threadId: string;
        principalUserId: string | null;
        organizationId: string;
        replyPlacement: "channel" | "thread" | null;
    };
}, {
    source: {
        [x: string]: any;
        actorContext?: unknown;
        creditBudgetIntent?: unknown;
        creditBudgetAuthorizerContext?: unknown;
        agentId?: unknown;
        principalUserId?: unknown;
        interactive?: unknown;
        batchMessageIds?: unknown;
        resumedByUserId?: unknown;
        messageId?: unknown;
        parentPlanId?: unknown;
        parentPlanStepId?: unknown;
        parentWorkflowRunId?: unknown;
        parentWorkflowStepRunId?: unknown;
        promptOverride?: unknown;
        preparedToolCalls?: unknown;
        deepCrmContinuation?: unknown;
        runId?: unknown;
        taskId?: unknown;
        threadId?: unknown;
    };
    attempt: number;
    checkpointId: string;
    stoppedRun: {
        id: string;
        agentId: string;
        channelId: string;
        threadId: string;
        principalUserId: string | null;
        organizationId: string;
        replyPlacement: "channel" | "thread" | null;
    };
}>;
export type RunAutoContinuationJobPayload = z.infer<typeof RunAutoContinuationJobPayloadSchema>;
export declare const OrchestrateDecideJobPayloadSchema: z.ZodObject<{
    actorContext: any;
    creditBudgetIntent: z.ZodOptional<z.ZodObject<{
        limitCredits: z.ZodEffects<z.ZodString, string, string>;
    }, "strict", z.ZodTypeAny, {
        limitCredits: string;
    }, {
        limitCredits: string;
    }>>;
    /**
     * Bound agents as computed by createThreadMessage. Unbound mentions remain
     * pending invitations and enter a later replay only after they are bound.
     * Stored in payload so the worker never has to reconstruct channel identity.
     */
    channelAgents: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
        principalUserId: z.ZodOptional<z.ZodString>;
        role: z.ZodString;
        systemPrompt: z.ZodNullable<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        id: string;
        name: string;
        role: string;
        systemPrompt: string | null;
        principalUserId?: string | undefined;
    }, {
        id: string;
        name: string;
        role: string;
        systemPrompt: string | null;
        principalUserId?: string | undefined;
    }>, "many">;
    agentMentions: any;
    channelId: any;
    content: z.ZodString;
    messageId: z.ZodString;
    role: z.ZodString;
    threadId: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    actorContext?: unknown;
    creditBudgetIntent?: unknown;
    channelAgents?: unknown;
    agentMentions?: unknown;
    channelId?: unknown;
    content?: unknown;
    messageId?: unknown;
    role?: unknown;
    threadId?: unknown;
}, {
    [x: string]: any;
    actorContext?: unknown;
    creditBudgetIntent?: unknown;
    channelAgents?: unknown;
    agentMentions?: unknown;
    channelId?: unknown;
    content?: unknown;
    messageId?: unknown;
    role?: unknown;
    threadId?: unknown;
}>;
export type OrchestrateDecideJobPayload = z.infer<typeof OrchestrateDecideJobPayloadSchema>;
export declare const WorkflowRunExecuteJobPayloadSchema: z.ZodObject<{
    actorContext: any;
    workflowRunId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    actorContext?: unknown;
    workflowRunId?: unknown;
}, {
    [x: string]: any;
    actorContext?: unknown;
    workflowRunId?: unknown;
}>;
export type WorkflowRunExecuteJobPayload = z.infer<typeof WorkflowRunExecuteJobPayloadSchema>;
export declare const PersonalAssistantConfigSummarySchema: z.ZodObject<{
    agentId: any;
    model: z.ZodOptional<z.ZodString>;
    provider: z.ZodOptional<z.ZodString>;
    systemPromptPreview: z.ZodOptional<z.ZodString>;
    toolIds: z.ZodArray<any, "many">;
    updatedAt: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    agentId?: unknown;
    model?: unknown;
    provider?: unknown;
    systemPromptPreview?: unknown;
    toolIds?: unknown;
    updatedAt?: unknown;
}, {
    [x: string]: any;
    agentId?: unknown;
    model?: unknown;
    provider?: unknown;
    systemPromptPreview?: unknown;
    toolIds?: unknown;
    updatedAt?: unknown;
}>;
export type PersonalAssistantConfigSummary = z.infer<typeof PersonalAssistantConfigSummarySchema>;
export declare const PersonalAssistantBootstrapResponseSchema: z.ZodObject<{
    agent: z.ZodObject<{
        id: any;
        name: z.ZodLiteral<"Personal Assistant">;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
    }>;
    channel: z.ZodObject<{
        id: any;
        type: z.ZodLiteral<"dm">;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        type?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        type?: unknown;
    }>;
    thread: z.ZodObject<{
        id: any;
        title: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        title?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        title?: unknown;
    }>;
    configSummary: z.ZodObject<{
        agentId: any;
        model: z.ZodOptional<z.ZodString>;
        provider: z.ZodOptional<z.ZodString>;
        systemPromptPreview: z.ZodOptional<z.ZodString>;
        toolIds: z.ZodArray<any, "many">;
        updatedAt: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        agentId?: unknown;
        model?: unknown;
        provider?: unknown;
        systemPromptPreview?: unknown;
        toolIds?: unknown;
        updatedAt?: unknown;
    }, {
        [x: string]: any;
        agentId?: unknown;
        model?: unknown;
        provider?: unknown;
        systemPromptPreview?: unknown;
        toolIds?: unknown;
        updatedAt?: unknown;
    }>;
}, "strip", z.ZodTypeAny, {
    channel: {
        [x: string]: any;
        id?: unknown;
        type?: unknown;
    };
    agent: {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
    };
    thread: {
        [x: string]: any;
        id?: unknown;
        title?: unknown;
    };
    configSummary: {
        [x: string]: any;
        agentId?: unknown;
        model?: unknown;
        provider?: unknown;
        systemPromptPreview?: unknown;
        toolIds?: unknown;
        updatedAt?: unknown;
    };
}, {
    channel: {
        [x: string]: any;
        id?: unknown;
        type?: unknown;
    };
    agent: {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
    };
    thread: {
        [x: string]: any;
        id?: unknown;
        title?: unknown;
    };
    configSummary: {
        [x: string]: any;
        agentId?: unknown;
        model?: unknown;
        provider?: unknown;
        systemPromptPreview?: unknown;
        toolIds?: unknown;
        updatedAt?: unknown;
    };
}>;
export type PersonalAssistantBootstrapResponse = z.infer<typeof PersonalAssistantBootstrapResponseSchema>;
export declare const ExecutionEnvironmentAllocateJobPayloadSchema: z.ZodObject<{
    actorContext: any;
    instanceId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    actorContext?: unknown;
    instanceId?: unknown;
}, {
    [x: string]: any;
    actorContext?: unknown;
    instanceId?: unknown;
}>;
export type ExecutionEnvironmentAllocateJobPayload = z.infer<typeof ExecutionEnvironmentAllocateJobPayloadSchema>;
export declare const ExecutionEnvironmentTerminateJobPayloadSchema: z.ZodObject<{
    actorContext: any;
    instanceId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    actorContext?: unknown;
    instanceId?: unknown;
}, {
    [x: string]: any;
    actorContext?: unknown;
    instanceId?: unknown;
}>;
export type ExecutionEnvironmentTerminateJobPayload = z.infer<typeof ExecutionEnvironmentTerminateJobPayloadSchema>;
export declare const TriggerEventDispatchJobPayloadSchema: z.ZodObject<{
    /** Original database acceptance time. Older queue rows have no captured time. */
    acceptedAt: z.ZodOptional<z.ZodString>;
    eventPosition: z.ZodOptional<z.ZodString>;
    actorContext: any;
    dedupeKey: any;
    eventType: any;
    payload: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    source: z.ZodString;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    acceptedAt?: unknown;
    eventPosition?: unknown;
    actorContext?: unknown;
    dedupeKey?: unknown;
    eventType?: unknown;
    payload?: unknown;
    source?: unknown;
}, {
    [x: string]: any;
    acceptedAt?: unknown;
    eventPosition?: unknown;
    actorContext?: unknown;
    dedupeKey?: unknown;
    eventType?: unknown;
    payload?: unknown;
    source?: unknown;
}>;
export type TriggerEventDispatchJobPayload = z.infer<typeof TriggerEventDispatchJobPayloadSchema>;
/**
 * `trigger.webhook.dispatch` queue job — one verified inbound delivery for one
 * agent-level `webhook` trigger.
 *
 * The intake routes (`POST /api/triggers/webhook` and
 * `POST /api/triggers/:triggerId/webhook`) authenticate the delivery, answer the
 * caller's misconfiguration questions synchronously — a paused trigger and an
 * agent bound to no channel are still 409s — and then enqueue. The fire itself
 * (the launch-origin preflight, the UOA identity check, the delivery row, the
 * kickoff message, the thread claim, the run and its task) runs in the worker
 * through the same `queueTriggerRun` seam the scheduler and event dispatch use,
 * so an instance recycled mid-fire no longer loses a delivery the sender was
 * already told 2xx for (docs/standards/horizontal-scaling/overview.md § 3; audit 9.2).
 *
 * `dedupeKey` is the caller's delivery id (`X-Nessie-Delivery-Id`,
 * `X-Github-Delivery`, `X-Request-Id`), or a per-request UUID when the sender
 * offers none — exactly the key the inline path already used. It is both the
 * enqueue's idempotency key (`trigger-webhook:<triggerId>:<dedupeKey>`) and,
 * namespaced as `webhook:<dedupeKey>`, the `agent_trigger_deliveries` dedupe key
 * the handler writes, so a provider retry collapses at both layers and a sender
 * with nothing to dedupe on keeps firing every time, as it does today.
 */
export declare const TRIGGER_WEBHOOK_DISPATCH_TOPIC = "trigger.webhook.dispatch";
export declare const TriggerWebhookDispatchJobPayloadSchema: z.ZodObject<{
    visibilityRevision: z.ZodOptional<z.ZodString>;
    launchRevision: z.ZodOptional<z.ZodString>;
    eventPosition: z.ZodOptional<z.ZodString>;
    dedupeKey: any;
    payload: z.ZodUnknown;
    triggerId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    visibilityRevision?: unknown;
    launchRevision?: unknown;
    eventPosition?: unknown;
    dedupeKey?: unknown;
    payload?: unknown;
    triggerId?: unknown;
}, {
    [x: string]: any;
    visibilityRevision?: unknown;
    launchRevision?: unknown;
    eventPosition?: unknown;
    dedupeKey?: unknown;
    payload?: unknown;
    triggerId?: unknown;
}>;
export type TriggerWebhookDispatchJobPayload = z.infer<typeof TriggerWebhookDispatchJobPayloadSchema>;
/**
 * `trigger.ticket.dispatch` queue job — one `TaskEvent` for the
 * `ticket_changed` dispatcher to decide on
 * (docs/plans/2026-09-23-ticket-driven-agents/triggers.md, "Dispatch").
 *
 * It is enqueued in the same transaction that writes the event, so an event
 * cannot commit without a recoverable dispatch. It carries ids only: the
 * dispatcher reads the event, its origin and the board's triggers afresh, and
 * records each trigger's outcome as an `agent_trigger_deliveries` row with
 * dedupe key `ticket:<triggerId>:<taskEventId>`.
 */
export declare const TRIGGER_TICKET_DISPATCH_TOPIC = "trigger.ticket.dispatch";
export declare const TriggerTicketDispatchJobPayloadSchema: z.ZodObject<{
    organizationId: z.ZodString;
    taskEventId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    organizationId: string;
    taskEventId: string;
}, {
    organizationId: string;
    taskEventId: string;
}>;
export type TriggerTicketDispatchJobPayload = z.infer<typeof TriggerTicketDispatchJobPayloadSchema>;
/**
 * `ticket-work.thread-message` queue job — a person who can edit the board
 * wrote in a ticket's work thread. The message starts no ordinary run: the
 * message route enqueues this instead of orchestration, and the worker decides
 * it as a `thread_message` follow of the thread's live work record, with a
 * delivery deduped on `thread:<triggerId>:<messageId>`
 * (docs/standards/ticket-work.md → "The work thread").
 */
export declare const TICKET_WORK_THREAD_MESSAGE_TOPIC = "ticket-work.thread-message";
export declare const TicketWorkThreadMessageJobPayloadSchema: z.ZodObject<{
    organizationId: z.ZodString;
    messageId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    messageId: string;
    organizationId: string;
}, {
    messageId: string;
    organizationId: string;
}>;
export type TicketWorkThreadMessageJobPayload = z.infer<typeof TicketWorkThreadMessageJobPayloadSchema>;
/**
 * `ticket-work.started-ack` queue job — a person's own assignment or move
 * started an agent's ticket work. The pickup enqueues it in its own
 * transaction with idempotency key `ticket-work-started-ack:<workId>`, and the
 * handler posts the agent's acknowledgement into that person's conversation
 * with the agent (docs/standards/ticket-work.md → "Started-work
 * acknowledgement"). The conversation is opened by the handler, never by the
 * pickup: opening a new direct conversation can race the person opening it,
 * and a lost race must not abort the pickup's transaction.
 */
export declare const TICKET_WORK_STARTED_ACK_TOPIC = "ticket-work.started-ack";
export declare const TicketWorkStartedAckJobPayloadSchema: z.ZodObject<{
    organizationId: z.ZodString;
    workId: z.ZodString;
}, "strict", z.ZodTypeAny, {
    organizationId: string;
    workId: string;
}, {
    organizationId: string;
    workId: string;
}>;
export type TicketWorkStartedAckJobPayload = z.infer<typeof TicketWorkStartedAckJobPayloadSchema>;
/**
 * `trigger.document.dispatch` queue job — the end of one `document_changed`
 * trigger's quiet window for one page. Saves inside the window coalesce into
 * one job, so it carries no version: the handler reads the page's latest
 * version when it fires, and dedupes the delivery on
 * `doc:<triggerId>:<pageId>:<toVersionId>`.
 */
export declare const TRIGGER_DOCUMENT_DISPATCH_TOPIC = "trigger.document.dispatch";
export declare const TriggerDocumentDispatchJobPayloadSchema: z.ZodObject<{
    launchRevision: z.ZodOptional<z.ZodString>;
    organizationId: z.ZodString;
    pageId: z.ZodString;
    triggerId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    organizationId: string;
    triggerId: string;
    pageId: string;
    launchRevision?: string | undefined;
}, {
    organizationId: string;
    triggerId: string;
    pageId: string;
    launchRevision?: string | undefined;
}>;
export type TriggerDocumentDispatchJobPayload = z.infer<typeof TriggerDocumentDispatchJobPayloadSchema>;
/**
 * `ticket-work.session` queue job — a coding session named by a live work
 * record ended a turn, was interrupted, failed or went missing from its
 * machine's report (which counts as `closed`). The heartbeat intake enqueues
 * it inside the heartbeat transaction with idempotency key
 * `session:<sessionId>:<turn>:<status>`, so a report repeated by the next
 * heartbeat wakes nothing twice. `turn` is the session's turn number as the
 * report stated it; the handler skips a wake at or below the work record's
 * `lastObservedTurn`.
 *
 * `status` is only a status that wakes: a session that is `starting` or
 * `working` never does, so the payload cannot carry one. `reason` is the
 * report's categorical reason for an interruption or a failure
 * (`max_turn_minutes`, `host_lost`, …), which the wake's one line names.
 */
export declare const TICKET_WORK_SESSION_TOPIC = "ticket-work.session";
export declare const TicketWorkSessionJobPayloadSchema: z.ZodEffects<z.ZodObject<{
    organizationId: z.ZodString;
    workId: z.ZodString;
    sessionId: z.ZodString;
    turn: z.ZodNumber;
    status: any;
    questionId: z.ZodOptional<z.ZodString>;
    reason: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    organizationId?: unknown;
    workId?: unknown;
    sessionId?: unknown;
    turn?: unknown;
    status?: unknown;
    questionId?: unknown;
    reason?: unknown;
}, {
    [x: string]: any;
    organizationId?: unknown;
    workId?: unknown;
    sessionId?: unknown;
    turn?: unknown;
    status?: unknown;
    questionId?: unknown;
    reason?: unknown;
}>, {
    [x: string]: any;
    organizationId?: unknown;
    workId?: unknown;
    sessionId?: unknown;
    turn?: unknown;
    status?: unknown;
    questionId?: unknown;
    reason?: unknown;
}, {
    [x: string]: any;
    organizationId?: unknown;
    workId?: unknown;
    sessionId?: unknown;
    turn?: unknown;
    status?: unknown;
    questionId?: unknown;
    reason?: unknown;
}>;
export type TicketWorkSessionJobPayload = z.infer<typeof TicketWorkSessionJobPayloadSchema>;
/**
 * `ticket-work.sweep` queue job — the pool dispatcher and the one pass over
 * live work: dequeue onto free machines, quiet wakes, limits, standing-policy
 * re-checks, and a queued record whose job was lost. Every transaction that
 * may free a machine (a record ends, parks or moves to `waiting_machine`, a
 * session closes, a machine comes online, machine access is re-confirmed)
 * enqueues it with a short idempotency window, so dispatch is one idempotent
 * job; a periodic tick is only the backstop. Everything it needs is in the
 * database; `bucket` is the window's or tick's idempotency key, as on
 * `board-source.sync.sweep`.
 */
export declare const TICKET_WORK_SWEEP_TOPIC = "ticket-work.sweep";
/**
 * `machinesOnly`: an enqueue by a transaction that may have freed a machine
 * (T5), which runs the machine steps alone — limits, machines back or gone,
 * the dequeue — and leaves quiet wakes, lost jobs and the UOA author re-check
 * to the periodic tick.
 */
export declare const TicketWorkSweepJobPayloadSchema: z.ZodObject<{
    bucket: z.ZodOptional<z.ZodString>;
    machinesOnly: z.ZodOptional<z.ZodLiteral<true>>;
}, "strict", z.ZodTypeAny, {
    bucket?: string | undefined;
    machinesOnly?: true | undefined;
}, {
    bucket?: string | undefined;
    machinesOnly?: true | undefined;
}>;
export type TicketWorkSweepJobPayload = z.infer<typeof TicketWorkSweepJobPayloadSchema>;
/**
 * Automatic team access after sign-in
 * (docs/plans/2026-09-04-automatic-team-membership-by-verified-domain.md).
 *
 * None of these payloads carries an email address. The match is computed in the
 * login path from the address the token just asserted, in memory, and only rule
 * ids travel — `queue_jobs` rows are never purged, so a payload email would be
 * a permanent local copy of UOA identity data.
 */
export declare const AUTOMATIC_MEMBERSHIP_PROVISION_TOPIC = "automatic-membership.provision";
export declare const AutomaticMembershipProvisionJobPayloadSchema: z.ZodObject<{
    organizationId: z.ZodString;
    ruleIds: z.ZodArray<z.ZodString, "many">;
    uoaSub: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    organizationId?: unknown;
    ruleIds?: unknown;
    uoaSub?: unknown;
}, {
    [x: string]: any;
    organizationId?: unknown;
    ruleIds?: unknown;
    uoaSub?: unknown;
}>;
export type AutomaticMembershipProvisionJobPayload = z.infer<typeof AutomaticMembershipProvisionJobPayloadSchema>;
export declare const AUTOMATIC_MEMBERSHIP_RECONCILE_TOPIC = "automatic-membership.reconcile";
export declare const AutomaticMembershipReconcileJobPayloadSchema: z.ZodObject<{
    organizationId: z.ZodString;
    reconciliationId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    organizationId: string;
    reconciliationId: string;
}, {
    organizationId: string;
    reconciliationId: string;
}>;
export type AutomaticMembershipReconcileJobPayload = z.infer<typeof AutomaticMembershipReconcileJobPayloadSchema>;
export declare const AUTOMATIC_MEMBERSHIP_REVALIDATE_TOPIC = "automatic-membership.revalidate";
export declare const AutomaticMembershipRevalidateJobPayloadSchema: z.ZodObject<{
    domainId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    domainId: string;
}, {
    domainId: string;
}>;
export type AutomaticMembershipRevalidateJobPayload = z.infer<typeof AutomaticMembershipRevalidateJobPayloadSchema>;
export * from './delivery-jobs.js';
export * from './content-indexing-jobs.js';
