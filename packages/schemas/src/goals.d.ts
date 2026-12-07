import { z } from 'zod';
export declare const GoalOwnerSchema: z.ZodObject<{
    kind: z.ZodEnum<["outcome_job", "ticket_work"]>;
    id: z.ZodString;
}, "strict", z.ZodTypeAny, {
    id: string;
    kind: "ticket_work" | "outcome_job";
}, {
    id: string;
    kind: "ticket_work" | "outcome_job";
}>;
export type GoalOwner = z.infer<typeof GoalOwnerSchema>;
export declare const GoalCriterionSchema: z.ZodObject<{
    id: z.ZodString;
    requirement: z.ZodString;
    required: z.ZodDefault<z.ZodBoolean>;
}, "strict", z.ZodTypeAny, {
    id: string;
    required: boolean;
    requirement: string;
}, {
    id: string;
    requirement: string;
    required?: boolean | undefined;
}>;
export declare const GoalLimitsSchema: z.ZodObject<{
    maxTokens: z.ZodOptional<z.ZodNumber>;
    maxCalls: z.ZodOptional<z.ZodNumber>;
    maxToolCalls: z.ZodOptional<z.ZodNumber>;
    maxActiveMs: z.ZodOptional<z.ZodNumber>;
    maxWallMs: z.ZodOptional<z.ZodNumber>;
}, "strict", z.ZodTypeAny, {
    maxTokens?: number | undefined;
    maxToolCalls?: number | undefined;
    maxCalls?: number | undefined;
    maxActiveMs?: number | undefined;
    maxWallMs?: number | undefined;
}, {
    maxTokens?: number | undefined;
    maxToolCalls?: number | undefined;
    maxCalls?: number | undefined;
    maxActiveMs?: number | undefined;
    maxWallMs?: number | undefined;
}>;
export type GoalLimits = z.infer<typeof GoalLimitsSchema>;
export declare const GoalSpecSchema: z.ZodEffects<z.ZodObject<{
    schemaVersion: z.ZodLiteral<1>;
    objective: z.ZodString;
    criteria: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        requirement: z.ZodString;
        required: z.ZodDefault<z.ZodBoolean>;
    }, "strict", z.ZodTypeAny, {
        id: string;
        required: boolean;
        requirement: string;
    }, {
        id: string;
        requirement: string;
        required?: boolean | undefined;
    }>, "many">;
}, "strict", z.ZodTypeAny, {
    schemaVersion: 1;
    objective: string;
    criteria: {
        id: string;
        required: boolean;
        requirement: string;
    }[];
}, {
    schemaVersion: 1;
    objective: string;
    criteria: {
        id: string;
        requirement: string;
        required?: boolean | undefined;
    }[];
}>, {
    schemaVersion: 1;
    objective: string;
    criteria: {
        id: string;
        required: boolean;
        requirement: string;
    }[];
}, {
    schemaVersion: 1;
    objective: string;
    criteria: {
        id: string;
        requirement: string;
        required?: boolean | undefined;
    }[];
}>;
export type GoalSpec = z.infer<typeof GoalSpecSchema>;
export declare const GoalSourceSchema: z.ZodObject<{
    sourceRunId: z.ZodString;
    sourceMessageId: z.ZodString;
    sourceTaskId: z.ZodOptional<z.ZodString>;
    sourceTaskRevision: z.ZodOptional<z.ZodString>;
    basis: z.ZodArray<z.ZodObject<{
        scopeType: z.ZodString;
        scopeId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        scopeType: string;
        scopeId: string;
    }, {
        scopeType: string;
        scopeId: string;
    }>, "many">;
    privateSources: z.ZodArray<z.ZodObject<{
        sourceAuthorUserId: z.ZodNullable<z.ZodString>;
        sourceChannelId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        sourceAuthorUserId: string | null;
        sourceChannelId: string;
    }, {
        sourceAuthorUserId: string | null;
        sourceChannelId: string;
    }>, "many">;
}, "strict", z.ZodTypeAny, {
    sourceMessageId: string;
    sourceRunId: string;
    basis: {
        scopeType: string;
        scopeId: string;
    }[];
    privateSources: {
        sourceAuthorUserId: string | null;
        sourceChannelId: string;
    }[];
    sourceTaskId?: string | undefined;
    sourceTaskRevision?: string | undefined;
}, {
    sourceMessageId: string;
    sourceRunId: string;
    basis: {
        scopeType: string;
        scopeId: string;
    }[];
    privateSources: {
        sourceAuthorUserId: string | null;
        sourceChannelId: string;
    }[];
    sourceTaskId?: string | undefined;
    sourceTaskRevision?: string | undefined;
}>;
export declare const GoalRevisionSchema: z.ZodObject<{
    revision: z.ZodNumber;
    spec: z.ZodEffects<z.ZodObject<{
        schemaVersion: z.ZodLiteral<1>;
        objective: z.ZodString;
        criteria: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            requirement: z.ZodString;
            required: z.ZodDefault<z.ZodBoolean>;
        }, "strict", z.ZodTypeAny, {
            id: string;
            required: boolean;
            requirement: string;
        }, {
            id: string;
            requirement: string;
            required?: boolean | undefined;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        schemaVersion: 1;
        objective: string;
        criteria: {
            id: string;
            required: boolean;
            requirement: string;
        }[];
    }, {
        schemaVersion: 1;
        objective: string;
        criteria: {
            id: string;
            requirement: string;
            required?: boolean | undefined;
        }[];
    }>, {
        schemaVersion: 1;
        objective: string;
        criteria: {
            id: string;
            required: boolean;
            requirement: string;
        }[];
    }, {
        schemaVersion: 1;
        objective: string;
        criteria: {
            id: string;
            requirement: string;
            required?: boolean | undefined;
        }[];
    }>;
    bytes: z.ZodString;
    sha256: z.ZodString;
    sourceLineage: z.ZodObject<{
        sourceRunId: z.ZodString;
        sourceMessageId: z.ZodString;
        sourceTaskId: z.ZodOptional<z.ZodString>;
        sourceTaskRevision: z.ZodOptional<z.ZodString>;
        basis: z.ZodArray<z.ZodObject<{
            scopeType: z.ZodString;
            scopeId: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            scopeType: string;
            scopeId: string;
        }, {
            scopeType: string;
            scopeId: string;
        }>, "many">;
        privateSources: z.ZodArray<z.ZodObject<{
            sourceAuthorUserId: z.ZodNullable<z.ZodString>;
            sourceChannelId: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            sourceAuthorUserId: string | null;
            sourceChannelId: string;
        }, {
            sourceAuthorUserId: string | null;
            sourceChannelId: string;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        sourceMessageId: string;
        sourceRunId: string;
        basis: {
            scopeType: string;
            scopeId: string;
        }[];
        privateSources: {
            sourceAuthorUserId: string | null;
            sourceChannelId: string;
        }[];
        sourceTaskId?: string | undefined;
        sourceTaskRevision?: string | undefined;
    }, {
        sourceMessageId: string;
        sourceRunId: string;
        basis: {
            scopeType: string;
            scopeId: string;
        }[];
        privateSources: {
            sourceAuthorUserId: string | null;
            sourceChannelId: string;
        }[];
        sourceTaskId?: string | undefined;
        sourceTaskRevision?: string | undefined;
    }>;
    authorizedByUserId: z.ZodString;
    admittedAt: z.ZodString;
}, "strict", z.ZodTypeAny, {
    revision: number;
    spec: {
        schemaVersion: 1;
        objective: string;
        criteria: {
            id: string;
            required: boolean;
            requirement: string;
        }[];
    };
    bytes: string;
    sha256: string;
    sourceLineage: {
        sourceMessageId: string;
        sourceRunId: string;
        basis: {
            scopeType: string;
            scopeId: string;
        }[];
        privateSources: {
            sourceAuthorUserId: string | null;
            sourceChannelId: string;
        }[];
        sourceTaskId?: string | undefined;
        sourceTaskRevision?: string | undefined;
    };
    authorizedByUserId: string;
    admittedAt: string;
}, {
    revision: number;
    spec: {
        schemaVersion: 1;
        objective: string;
        criteria: {
            id: string;
            requirement: string;
            required?: boolean | undefined;
        }[];
    };
    bytes: string;
    sha256: string;
    sourceLineage: {
        sourceMessageId: string;
        sourceRunId: string;
        basis: {
            scopeType: string;
            scopeId: string;
        }[];
        privateSources: {
            sourceAuthorUserId: string | null;
            sourceChannelId: string;
        }[];
        sourceTaskId?: string | undefined;
        sourceTaskRevision?: string | undefined;
    };
    authorizedByUserId: string;
    admittedAt: string;
}>;
export declare const GoalEvidenceSchema: z.ZodObject<{
    criterionId: z.ZodString;
    result: z.ZodEnum<["satisfied", "unsatisfied"]>;
    evidence: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        kind: z.ZodLiteral<"answer">;
        messageId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "answer";
        messageId: string;
    }, {
        kind: "answer";
        messageId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"artifact">;
        artifactId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "artifact";
        artifactId: string;
    }, {
        kind: "artifact";
        artifactId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"receipt">;
        runId: z.ZodString;
        toolCallId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "receipt";
        runId: string;
        toolCallId: string;
    }, {
        kind: "receipt";
        runId: string;
        toolCallId: string;
    }>]>;
}, "strict", z.ZodTypeAny, {
    result: "satisfied" | "unsatisfied";
    criterionId: string;
    evidence: {
        kind: "answer";
        messageId: string;
    } | {
        kind: "artifact";
        artifactId: string;
    } | {
        kind: "receipt";
        runId: string;
        toolCallId: string;
    };
}, {
    result: "satisfied" | "unsatisfied";
    criterionId: string;
    evidence: {
        kind: "answer";
        messageId: string;
    } | {
        kind: "artifact";
        artifactId: string;
    } | {
        kind: "receipt";
        runId: string;
        toolCallId: string;
    };
}>;
export declare const GoalSuspensionSchema: z.ZodObject<{
    reason: z.ZodEnum<["user_pause", "blocked", "budget", "helper", "question", "approval", "access", "no_progress"]>;
    detail: z.ZodString;
    dependencyId: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    reason: "access" | "approval" | "blocked" | "budget" | "question" | "user_pause" | "helper" | "no_progress";
    detail: string;
    dependencyId?: string | undefined;
}, {
    reason: "access" | "approval" | "blocked" | "budget" | "question" | "user_pause" | "helper" | "no_progress";
    detail: string;
    dependencyId?: string | undefined;
}>;
export declare const GoalMetadataSchema: z.ZodObject<{
    revisions: z.ZodArray<z.ZodObject<{
        revision: z.ZodNumber;
        spec: z.ZodEffects<z.ZodObject<{
            schemaVersion: z.ZodLiteral<1>;
            objective: z.ZodString;
            criteria: z.ZodArray<z.ZodObject<{
                id: z.ZodString;
                requirement: z.ZodString;
                required: z.ZodDefault<z.ZodBoolean>;
            }, "strict", z.ZodTypeAny, {
                id: string;
                required: boolean;
                requirement: string;
            }, {
                id: string;
                requirement: string;
                required?: boolean | undefined;
            }>, "many">;
        }, "strict", z.ZodTypeAny, {
            schemaVersion: 1;
            objective: string;
            criteria: {
                id: string;
                required: boolean;
                requirement: string;
            }[];
        }, {
            schemaVersion: 1;
            objective: string;
            criteria: {
                id: string;
                requirement: string;
                required?: boolean | undefined;
            }[];
        }>, {
            schemaVersion: 1;
            objective: string;
            criteria: {
                id: string;
                required: boolean;
                requirement: string;
            }[];
        }, {
            schemaVersion: 1;
            objective: string;
            criteria: {
                id: string;
                requirement: string;
                required?: boolean | undefined;
            }[];
        }>;
        bytes: z.ZodString;
        sha256: z.ZodString;
        sourceLineage: z.ZodObject<{
            sourceRunId: z.ZodString;
            sourceMessageId: z.ZodString;
            sourceTaskId: z.ZodOptional<z.ZodString>;
            sourceTaskRevision: z.ZodOptional<z.ZodString>;
            basis: z.ZodArray<z.ZodObject<{
                scopeType: z.ZodString;
                scopeId: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                scopeType: string;
                scopeId: string;
            }, {
                scopeType: string;
                scopeId: string;
            }>, "many">;
            privateSources: z.ZodArray<z.ZodObject<{
                sourceAuthorUserId: z.ZodNullable<z.ZodString>;
                sourceChannelId: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                sourceAuthorUserId: string | null;
                sourceChannelId: string;
            }, {
                sourceAuthorUserId: string | null;
                sourceChannelId: string;
            }>, "many">;
        }, "strict", z.ZodTypeAny, {
            sourceMessageId: string;
            sourceRunId: string;
            basis: {
                scopeType: string;
                scopeId: string;
            }[];
            privateSources: {
                sourceAuthorUserId: string | null;
                sourceChannelId: string;
            }[];
            sourceTaskId?: string | undefined;
            sourceTaskRevision?: string | undefined;
        }, {
            sourceMessageId: string;
            sourceRunId: string;
            basis: {
                scopeType: string;
                scopeId: string;
            }[];
            privateSources: {
                sourceAuthorUserId: string | null;
                sourceChannelId: string;
            }[];
            sourceTaskId?: string | undefined;
            sourceTaskRevision?: string | undefined;
        }>;
        authorizedByUserId: z.ZodString;
        admittedAt: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        revision: number;
        spec: {
            schemaVersion: 1;
            objective: string;
            criteria: {
                id: string;
                required: boolean;
                requirement: string;
            }[];
        };
        bytes: string;
        sha256: string;
        sourceLineage: {
            sourceMessageId: string;
            sourceRunId: string;
            basis: {
                scopeType: string;
                scopeId: string;
            }[];
            privateSources: {
                sourceAuthorUserId: string | null;
                sourceChannelId: string;
            }[];
            sourceTaskId?: string | undefined;
            sourceTaskRevision?: string | undefined;
        };
        authorizedByUserId: string;
        admittedAt: string;
    }, {
        revision: number;
        spec: {
            schemaVersion: 1;
            objective: string;
            criteria: {
                id: string;
                requirement: string;
                required?: boolean | undefined;
            }[];
        };
        bytes: string;
        sha256: string;
        sourceLineage: {
            sourceMessageId: string;
            sourceRunId: string;
            basis: {
                scopeType: string;
                scopeId: string;
            }[];
            privateSources: {
                sourceAuthorUserId: string | null;
                sourceChannelId: string;
            }[];
            sourceTaskId?: string | undefined;
            sourceTaskRevision?: string | undefined;
        };
        authorizedByUserId: string;
        admittedAt: string;
    }>, "many">;
    suspension: z.ZodNullable<z.ZodObject<{
        reason: z.ZodEnum<["user_pause", "blocked", "budget", "helper", "question", "approval", "access", "no_progress"]>;
        detail: z.ZodString;
        dependencyId: z.ZodOptional<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        reason: "access" | "approval" | "blocked" | "budget" | "question" | "user_pause" | "helper" | "no_progress";
        detail: string;
        dependencyId?: string | undefined;
    }, {
        reason: "access" | "approval" | "blocked" | "budget" | "question" | "user_pause" | "helper" | "no_progress";
        detail: string;
        dependencyId?: string | undefined;
    }>>;
    pausedAt: z.ZodNullable<z.ZodString>;
    cursor: z.ZodNumber;
    noProgressTurns: z.ZodNumber;
    settledRunIds: z.ZodArray<z.ZodString, "many">;
    admissionPayload: z.ZodOptional<z.ZodObject<{
        actorContext: any;
        creditBudgetIntent: z.ZodOptional<z.ZodObject<{
            limitCredits: z.ZodEffects<z.ZodString, string, string>;
        }, "strict", z.ZodTypeAny, {
            limitCredits: string;
        }, {
            limitCredits: string;
        }>>;
        creditBudgetAuthorizerContext: any;
        agentId: any;
        principalUserId: z.ZodOptional<z.ZodString>;
        interactive: z.ZodOptional<z.ZodBoolean>;
        batchMessageIds: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
        resumedByUserId: z.ZodOptional<z.ZodString>;
        messageId: any;
        parentPlanId: z.ZodOptional<z.ZodString>;
        parentPlanStepId: z.ZodOptional<z.ZodString>;
        parentWorkflowRunId: z.ZodOptional<z.ZodString>;
        parentWorkflowStepRunId: z.ZodOptional<z.ZodString>;
        promptOverride: z.ZodOptional<z.ZodString>;
        preparedToolCalls: z.ZodOptional<z.ZodArray<any, "many">>;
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
    }>>;
    evidence: z.ZodArray<z.ZodObject<{
        criterionId: z.ZodString;
        result: z.ZodEnum<["satisfied", "unsatisfied"]>;
        evidence: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
            kind: z.ZodLiteral<"answer">;
            messageId: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            kind: "answer";
            messageId: string;
        }, {
            kind: "answer";
            messageId: string;
        }>, z.ZodObject<{
            kind: z.ZodLiteral<"artifact">;
            artifactId: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            kind: "artifact";
            artifactId: string;
        }, {
            kind: "artifact";
            artifactId: string;
        }>, z.ZodObject<{
            kind: z.ZodLiteral<"receipt">;
            runId: z.ZodString;
            toolCallId: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            kind: "receipt";
            runId: string;
            toolCallId: string;
        }, {
            kind: "receipt";
            runId: string;
            toolCallId: string;
        }>]>;
    }, "strict", z.ZodTypeAny, {
        result: "satisfied" | "unsatisfied";
        criterionId: string;
        evidence: {
            kind: "answer";
            messageId: string;
        } | {
            kind: "artifact";
            artifactId: string;
        } | {
            kind: "receipt";
            runId: string;
            toolCallId: string;
        };
    }, {
        result: "satisfied" | "unsatisfied";
        criterionId: string;
        evidence: {
            kind: "answer";
            messageId: string;
        } | {
            kind: "artifact";
            artifactId: string;
        } | {
            kind: "receipt";
            runId: string;
            toolCallId: string;
        };
    }>, "many">;
    budgetRootRunId: z.ZodString;
}, "strict", z.ZodTypeAny, {
    cursor: number;
    evidence: {
        result: "satisfied" | "unsatisfied";
        criterionId: string;
        evidence: {
            kind: "answer";
            messageId: string;
        } | {
            kind: "artifact";
            artifactId: string;
        } | {
            kind: "receipt";
            runId: string;
            toolCallId: string;
        };
    }[];
    revisions: {
        revision: number;
        spec: {
            schemaVersion: 1;
            objective: string;
            criteria: {
                id: string;
                required: boolean;
                requirement: string;
            }[];
        };
        bytes: string;
        sha256: string;
        sourceLineage: {
            sourceMessageId: string;
            sourceRunId: string;
            basis: {
                scopeType: string;
                scopeId: string;
            }[];
            privateSources: {
                sourceAuthorUserId: string | null;
                sourceChannelId: string;
            }[];
            sourceTaskId?: string | undefined;
            sourceTaskRevision?: string | undefined;
        };
        authorizedByUserId: string;
        admittedAt: string;
    }[];
    suspension: {
        reason: "access" | "approval" | "blocked" | "budget" | "question" | "user_pause" | "helper" | "no_progress";
        detail: string;
        dependencyId?: string | undefined;
    } | null;
    pausedAt: string | null;
    noProgressTurns: number;
    settledRunIds: string[];
    budgetRootRunId: string;
    admissionPayload?: {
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
    } | undefined;
}, {
    cursor: number;
    evidence: {
        result: "satisfied" | "unsatisfied";
        criterionId: string;
        evidence: {
            kind: "answer";
            messageId: string;
        } | {
            kind: "artifact";
            artifactId: string;
        } | {
            kind: "receipt";
            runId: string;
            toolCallId: string;
        };
    }[];
    revisions: {
        revision: number;
        spec: {
            schemaVersion: 1;
            objective: string;
            criteria: {
                id: string;
                requirement: string;
                required?: boolean | undefined;
            }[];
        };
        bytes: string;
        sha256: string;
        sourceLineage: {
            sourceMessageId: string;
            sourceRunId: string;
            basis: {
                scopeType: string;
                scopeId: string;
            }[];
            privateSources: {
                sourceAuthorUserId: string | null;
                sourceChannelId: string;
            }[];
            sourceTaskId?: string | undefined;
            sourceTaskRevision?: string | undefined;
        };
        authorizedByUserId: string;
        admittedAt: string;
    }[];
    suspension: {
        reason: "access" | "approval" | "blocked" | "budget" | "question" | "user_pause" | "helper" | "no_progress";
        detail: string;
        dependencyId?: string | undefined;
    } | null;
    pausedAt: string | null;
    noProgressTurns: number;
    settledRunIds: string[];
    budgetRootRunId: string;
    admissionPayload?: {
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
    } | undefined;
}>;
export type GoalMetadata = z.infer<typeof GoalMetadataSchema>;
export declare const GoalViewSchema: z.ZodObject<{
    owner: z.ZodObject<{
        kind: z.ZodEnum<["outcome_job", "ticket_work"]>;
        id: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        id: string;
        kind: "ticket_work" | "outcome_job";
    }, {
        id: string;
        kind: "ticket_work" | "outcome_job";
    }>;
    revision: z.ZodNumber;
    objective: z.ZodString;
    criteria: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        requirement: z.ZodString;
        required: z.ZodDefault<z.ZodBoolean>;
    }, "strict", z.ZodTypeAny, {
        id: string;
        required: boolean;
        requirement: string;
    }, {
        id: string;
        requirement: string;
        required?: boolean | undefined;
    }>, "many">;
    state: z.ZodEnum<["active", "waiting", "paused", "blocked", "budget_limited", "complete", "cancelled"]>;
    blocker: z.ZodNullable<z.ZodString>;
    canPause: z.ZodBoolean;
    canResume: z.ZodBoolean;
    canStop: z.ZodBoolean;
}, "strict", z.ZodTypeAny, {
    revision: number;
    state: "cancelled" | "complete" | "active" | "blocked" | "paused" | "waiting" | "budget_limited";
    owner: {
        id: string;
        kind: "ticket_work" | "outcome_job";
    };
    objective: string;
    criteria: {
        id: string;
        required: boolean;
        requirement: string;
    }[];
    blocker: string | null;
    canPause: boolean;
    canResume: boolean;
    canStop: boolean;
}, {
    revision: number;
    state: "cancelled" | "complete" | "active" | "blocked" | "paused" | "waiting" | "budget_limited";
    owner: {
        id: string;
        kind: "ticket_work" | "outcome_job";
    };
    objective: string;
    criteria: {
        id: string;
        requirement: string;
        required?: boolean | undefined;
    }[];
    blocker: string | null;
    canPause: boolean;
    canResume: boolean;
    canStop: boolean;
}>;
export type GoalView = z.infer<typeof GoalViewSchema>;
export declare const CreateGoalSchema: z.ZodObject<{
    spec: z.ZodEffects<z.ZodObject<{
        schemaVersion: z.ZodLiteral<1>;
        objective: z.ZodString;
        criteria: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            requirement: z.ZodString;
            required: z.ZodDefault<z.ZodBoolean>;
        }, "strict", z.ZodTypeAny, {
            id: string;
            required: boolean;
            requirement: string;
        }, {
            id: string;
            requirement: string;
            required?: boolean | undefined;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        schemaVersion: 1;
        objective: string;
        criteria: {
            id: string;
            required: boolean;
            requirement: string;
        }[];
    }, {
        schemaVersion: 1;
        objective: string;
        criteria: {
            id: string;
            requirement: string;
            required?: boolean | undefined;
        }[];
    }>, {
        schemaVersion: 1;
        objective: string;
        criteria: {
            id: string;
            required: boolean;
            requirement: string;
        }[];
    }, {
        schemaVersion: 1;
        objective: string;
        criteria: {
            id: string;
            requirement: string;
            required?: boolean | undefined;
        }[];
    }>;
    sourceRunId: z.ZodString;
    limits: z.ZodOptional<z.ZodObject<{
        maxTokens: z.ZodOptional<z.ZodNumber>;
        maxCalls: z.ZodOptional<z.ZodNumber>;
        maxToolCalls: z.ZodOptional<z.ZodNumber>;
        maxActiveMs: z.ZodOptional<z.ZodNumber>;
        maxWallMs: z.ZodOptional<z.ZodNumber>;
    }, "strict", z.ZodTypeAny, {
        maxTokens?: number | undefined;
        maxToolCalls?: number | undefined;
        maxCalls?: number | undefined;
        maxActiveMs?: number | undefined;
        maxWallMs?: number | undefined;
    }, {
        maxTokens?: number | undefined;
        maxToolCalls?: number | undefined;
        maxCalls?: number | undefined;
        maxActiveMs?: number | undefined;
        maxWallMs?: number | undefined;
    }>>;
    replaceOwnerId: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    sourceRunId: string;
    spec: {
        schemaVersion: 1;
        objective: string;
        criteria: {
            id: string;
            required: boolean;
            requirement: string;
        }[];
    };
    limits?: {
        maxTokens?: number | undefined;
        maxToolCalls?: number | undefined;
        maxCalls?: number | undefined;
        maxActiveMs?: number | undefined;
        maxWallMs?: number | undefined;
    } | undefined;
    replaceOwnerId?: string | undefined;
}, {
    sourceRunId: string;
    spec: {
        schemaVersion: 1;
        objective: string;
        criteria: {
            id: string;
            requirement: string;
            required?: boolean | undefined;
        }[];
    };
    limits?: {
        maxTokens?: number | undefined;
        maxToolCalls?: number | undefined;
        maxCalls?: number | undefined;
        maxActiveMs?: number | undefined;
        maxWallMs?: number | undefined;
    } | undefined;
    replaceOwnerId?: string | undefined;
}>;
export declare const UpdateGoalSchema: z.ZodObject<{
    revision: z.ZodNumber;
    action: z.ZodEnum<["pause", "resume", "stop", "amend", "complete", "blocked", "waiting"]>;
    spec: z.ZodOptional<z.ZodEffects<z.ZodObject<{
        schemaVersion: z.ZodLiteral<1>;
        objective: z.ZodString;
        criteria: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            requirement: z.ZodString;
            required: z.ZodDefault<z.ZodBoolean>;
        }, "strict", z.ZodTypeAny, {
            id: string;
            required: boolean;
            requirement: string;
        }, {
            id: string;
            requirement: string;
            required?: boolean | undefined;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        schemaVersion: 1;
        objective: string;
        criteria: {
            id: string;
            required: boolean;
            requirement: string;
        }[];
    }, {
        schemaVersion: 1;
        objective: string;
        criteria: {
            id: string;
            requirement: string;
            required?: boolean | undefined;
        }[];
    }>, {
        schemaVersion: 1;
        objective: string;
        criteria: {
            id: string;
            required: boolean;
            requirement: string;
        }[];
    }, {
        schemaVersion: 1;
        objective: string;
        criteria: {
            id: string;
            requirement: string;
            required?: boolean | undefined;
        }[];
    }>>;
    sourceRunId: z.ZodOptional<z.ZodString>;
    evidence: z.ZodOptional<z.ZodArray<z.ZodObject<{
        criterionId: z.ZodString;
        result: z.ZodEnum<["satisfied", "unsatisfied"]>;
        evidence: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
            kind: z.ZodLiteral<"answer">;
            messageId: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            kind: "answer";
            messageId: string;
        }, {
            kind: "answer";
            messageId: string;
        }>, z.ZodObject<{
            kind: z.ZodLiteral<"artifact">;
            artifactId: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            kind: "artifact";
            artifactId: string;
        }, {
            kind: "artifact";
            artifactId: string;
        }>, z.ZodObject<{
            kind: z.ZodLiteral<"receipt">;
            runId: z.ZodString;
            toolCallId: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            kind: "receipt";
            runId: string;
            toolCallId: string;
        }, {
            kind: "receipt";
            runId: string;
            toolCallId: string;
        }>]>;
    }, "strict", z.ZodTypeAny, {
        result: "satisfied" | "unsatisfied";
        criterionId: string;
        evidence: {
            kind: "answer";
            messageId: string;
        } | {
            kind: "artifact";
            artifactId: string;
        } | {
            kind: "receipt";
            runId: string;
            toolCallId: string;
        };
    }, {
        result: "satisfied" | "unsatisfied";
        criterionId: string;
        evidence: {
            kind: "answer";
            messageId: string;
        } | {
            kind: "artifact";
            artifactId: string;
        } | {
            kind: "receipt";
            runId: string;
            toolCallId: string;
        };
    }>, "many">>;
    suspension: z.ZodOptional<z.ZodObject<{
        reason: z.ZodEnum<["user_pause", "blocked", "budget", "helper", "question", "approval", "access", "no_progress"]>;
        detail: z.ZodString;
        dependencyId: z.ZodOptional<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        reason: "access" | "approval" | "blocked" | "budget" | "question" | "user_pause" | "helper" | "no_progress";
        detail: string;
        dependencyId?: string | undefined;
    }, {
        reason: "access" | "approval" | "blocked" | "budget" | "question" | "user_pause" | "helper" | "no_progress";
        detail: string;
        dependencyId?: string | undefined;
    }>>;
}, "strict", z.ZodTypeAny, {
    revision: number;
    action: "complete" | "blocked" | "waiting" | "pause" | "resume" | "stop" | "amend";
    sourceRunId?: string | undefined;
    spec?: {
        schemaVersion: 1;
        objective: string;
        criteria: {
            id: string;
            required: boolean;
            requirement: string;
        }[];
    } | undefined;
    evidence?: {
        result: "satisfied" | "unsatisfied";
        criterionId: string;
        evidence: {
            kind: "answer";
            messageId: string;
        } | {
            kind: "artifact";
            artifactId: string;
        } | {
            kind: "receipt";
            runId: string;
            toolCallId: string;
        };
    }[] | undefined;
    suspension?: {
        reason: "access" | "approval" | "blocked" | "budget" | "question" | "user_pause" | "helper" | "no_progress";
        detail: string;
        dependencyId?: string | undefined;
    } | undefined;
}, {
    revision: number;
    action: "complete" | "blocked" | "waiting" | "pause" | "resume" | "stop" | "amend";
    sourceRunId?: string | undefined;
    spec?: {
        schemaVersion: 1;
        objective: string;
        criteria: {
            id: string;
            requirement: string;
            required?: boolean | undefined;
        }[];
    } | undefined;
    evidence?: {
        result: "satisfied" | "unsatisfied";
        criterionId: string;
        evidence: {
            kind: "answer";
            messageId: string;
        } | {
            kind: "artifact";
            artifactId: string;
        } | {
            kind: "receipt";
            runId: string;
            toolCallId: string;
        };
    }[] | undefined;
    suspension?: {
        reason: "access" | "approval" | "blocked" | "budget" | "question" | "user_pause" | "helper" | "no_progress";
        detail: string;
        dependencyId?: string | undefined;
    } | undefined;
}>;
