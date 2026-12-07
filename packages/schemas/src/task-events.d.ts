import { z } from 'zod';
/**
 * Which authenticated door a ticket change came through. The layer that
 * authenticated the call stamps it, never the caller, and it is an allowlist
 * like `PERSON_MESSAGE_AUTHORSHIP`: only a route authenticated by a person's
 * own browser or app session writes `session`, and only a `session` event can
 * start or steer ticket work.
 *
 * - `token`: an API key or the MCP surface, which act for a member without
 *   that member being at a screen.
 * - `agent`: a worker ticket tool, with the run it came from. Agents write
 *   only from inside a run, so the run is always known.
 * - `source`: an inbound board-source sync.
 * - `system`: everything else, including migrations and platform teardown.
 *
 * Every variant is strict, so a `session` origin cannot also carry an agent.
 */
export declare const TaskEventOriginSchema: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
    kind: z.ZodLiteral<"session">;
}, "strict", z.ZodTypeAny, {
    kind: "session";
}, {
    kind: "session";
}>, z.ZodObject<{
    kind: z.ZodLiteral<"token">;
    keyId: z.ZodString;
}, "strict", z.ZodTypeAny, {
    kind: "token";
    keyId: string;
}, {
    kind: "token";
    keyId: string;
}>, z.ZodObject<{
    kind: z.ZodLiteral<"agent">;
    agentId: z.ZodString;
    runId: z.ZodString;
}, "strict", z.ZodTypeAny, {
    agentId: string;
    kind: "agent";
    runId: string;
}, {
    agentId: string;
    kind: "agent";
    runId: string;
}>, z.ZodObject<{
    kind: z.ZodLiteral<"source">;
    boardSourceId: z.ZodString;
}, "strict", z.ZodTypeAny, {
    kind: "source";
    boardSourceId: string;
}, {
    kind: "source";
    boardSourceId: string;
}>, z.ZodObject<{
    kind: z.ZodLiteral<"system">;
}, "strict", z.ZodTypeAny, {
    kind: "system";
}, {
    kind: "system";
}>]>;
export type TaskEventOrigin = z.infer<typeof TaskEventOriginSchema>;
/**
 * The authorship every ticket-trigger event carries, read from any event type
 * the dispatcher acts on (`comment_added`, `detail_edited`, `labels_changed`,
 * `assigned`, …) without restating each type's own fields. Unknown keys pass
 * through, so a writer's own fields survive a parse.
 */
export declare const TaskEventAuthorshipSchema: z.ZodEffects<z.ZodObject<{
    by: z.ZodOptional<z.ZodString>;
    origin: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        kind: z.ZodLiteral<"session">;
    }, "strict", z.ZodTypeAny, {
        kind: "session";
    }, {
        kind: "session";
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"token">;
        keyId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "token";
        keyId: string;
    }, {
        kind: "token";
        keyId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"agent">;
        agentId: z.ZodString;
        runId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        agentId: string;
        kind: "agent";
        runId: string;
    }, {
        agentId: string;
        kind: "agent";
        runId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"source">;
        boardSourceId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "source";
        boardSourceId: string;
    }, {
        kind: "source";
        boardSourceId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"system">;
    }, "strict", z.ZodTypeAny, {
        kind: "system";
    }, {
        kind: "system";
    }>]>;
}, "passthrough", z.ZodTypeAny, z.objectOutputType<{
    by: z.ZodOptional<z.ZodString>;
    origin: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        kind: z.ZodLiteral<"session">;
    }, "strict", z.ZodTypeAny, {
        kind: "session";
    }, {
        kind: "session";
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"token">;
        keyId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "token";
        keyId: string;
    }, {
        kind: "token";
        keyId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"agent">;
        agentId: z.ZodString;
        runId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        agentId: string;
        kind: "agent";
        runId: string;
    }, {
        agentId: string;
        kind: "agent";
        runId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"source">;
        boardSourceId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "source";
        boardSourceId: string;
    }, {
        kind: "source";
        boardSourceId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"system">;
    }, "strict", z.ZodTypeAny, {
        kind: "system";
    }, {
        kind: "system";
    }>]>;
}, z.ZodTypeAny, "passthrough">, z.objectInputType<{
    by: z.ZodOptional<z.ZodString>;
    origin: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        kind: z.ZodLiteral<"session">;
    }, "strict", z.ZodTypeAny, {
        kind: "session";
    }, {
        kind: "session";
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"token">;
        keyId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "token";
        keyId: string;
    }, {
        kind: "token";
        keyId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"agent">;
        agentId: z.ZodString;
        runId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        agentId: string;
        kind: "agent";
        runId: string;
    }, {
        agentId: string;
        kind: "agent";
        runId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"source">;
        boardSourceId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "source";
        boardSourceId: string;
    }, {
        kind: "source";
        boardSourceId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"system">;
    }, "strict", z.ZodTypeAny, {
        kind: "system";
    }, {
        kind: "system";
    }>]>;
}, z.ZodTypeAny, "passthrough">>, z.objectOutputType<{
    by: z.ZodOptional<z.ZodString>;
    origin: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        kind: z.ZodLiteral<"session">;
    }, "strict", z.ZodTypeAny, {
        kind: "session";
    }, {
        kind: "session";
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"token">;
        keyId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "token";
        keyId: string;
    }, {
        kind: "token";
        keyId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"agent">;
        agentId: z.ZodString;
        runId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        agentId: string;
        kind: "agent";
        runId: string;
    }, {
        agentId: string;
        kind: "agent";
        runId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"source">;
        boardSourceId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "source";
        boardSourceId: string;
    }, {
        kind: "source";
        boardSourceId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"system">;
    }, "strict", z.ZodTypeAny, {
        kind: "system";
    }, {
        kind: "system";
    }>]>;
}, z.ZodTypeAny, "passthrough">, z.objectInputType<{
    by: z.ZodOptional<z.ZodString>;
    origin: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        kind: z.ZodLiteral<"session">;
    }, "strict", z.ZodTypeAny, {
        kind: "session";
    }, {
        kind: "session";
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"token">;
        keyId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "token";
        keyId: string;
    }, {
        kind: "token";
        keyId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"agent">;
        agentId: z.ZodString;
        runId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        agentId: string;
        kind: "agent";
        runId: string;
    }, {
        agentId: string;
        kind: "agent";
        runId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"source">;
        boardSourceId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "source";
        boardSourceId: string;
    }, {
        kind: "source";
        boardSourceId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"system">;
    }, "strict", z.ZodTypeAny, {
        kind: "system";
    }, {
        kind: "system";
    }>]>;
}, z.ZodTypeAny, "passthrough">>;
export type TaskEventAuthorship = z.infer<typeof TaskEventAuthorshipSchema>;
/**
 * `created`: where a new ticket landed, as its home board placed it when it
 * was written. A ticket created straight into a start-work column is a
 * pickup under the same origin rule as a move, so the column is stamped by
 * the writer rather than re-derived later from a ticket that may have moved
 * since. Both are null for a projectless ticket, or a board with no column
 * for its status.
 */
export declare const CreatedTaskEventPayloadSchema: z.ZodEffects<z.ZodObject<{
    boardId: z.ZodNullable<z.ZodString>;
    columnId: z.ZodNullable<z.ZodString>;
    by: z.ZodOptional<z.ZodString>;
    origin: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        kind: z.ZodLiteral<"session">;
    }, "strict", z.ZodTypeAny, {
        kind: "session";
    }, {
        kind: "session";
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"token">;
        keyId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "token";
        keyId: string;
    }, {
        kind: "token";
        keyId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"agent">;
        agentId: z.ZodString;
        runId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        agentId: string;
        kind: "agent";
        runId: string;
    }, {
        agentId: string;
        kind: "agent";
        runId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"source">;
        boardSourceId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "source";
        boardSourceId: string;
    }, {
        kind: "source";
        boardSourceId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"system">;
    }, "strict", z.ZodTypeAny, {
        kind: "system";
    }, {
        kind: "system";
    }>]>;
}, "passthrough", z.ZodTypeAny, z.objectOutputType<{
    boardId: z.ZodNullable<z.ZodString>;
    columnId: z.ZodNullable<z.ZodString>;
    by: z.ZodOptional<z.ZodString>;
    origin: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        kind: z.ZodLiteral<"session">;
    }, "strict", z.ZodTypeAny, {
        kind: "session";
    }, {
        kind: "session";
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"token">;
        keyId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "token";
        keyId: string;
    }, {
        kind: "token";
        keyId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"agent">;
        agentId: z.ZodString;
        runId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        agentId: string;
        kind: "agent";
        runId: string;
    }, {
        agentId: string;
        kind: "agent";
        runId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"source">;
        boardSourceId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "source";
        boardSourceId: string;
    }, {
        kind: "source";
        boardSourceId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"system">;
    }, "strict", z.ZodTypeAny, {
        kind: "system";
    }, {
        kind: "system";
    }>]>;
}, z.ZodTypeAny, "passthrough">, z.objectInputType<{
    boardId: z.ZodNullable<z.ZodString>;
    columnId: z.ZodNullable<z.ZodString>;
    by: z.ZodOptional<z.ZodString>;
    origin: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        kind: z.ZodLiteral<"session">;
    }, "strict", z.ZodTypeAny, {
        kind: "session";
    }, {
        kind: "session";
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"token">;
        keyId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "token";
        keyId: string;
    }, {
        kind: "token";
        keyId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"agent">;
        agentId: z.ZodString;
        runId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        agentId: string;
        kind: "agent";
        runId: string;
    }, {
        agentId: string;
        kind: "agent";
        runId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"source">;
        boardSourceId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "source";
        boardSourceId: string;
    }, {
        kind: "source";
        boardSourceId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"system">;
    }, "strict", z.ZodTypeAny, {
        kind: "system";
    }, {
        kind: "system";
    }>]>;
}, z.ZodTypeAny, "passthrough">>, z.objectOutputType<{
    boardId: z.ZodNullable<z.ZodString>;
    columnId: z.ZodNullable<z.ZodString>;
    by: z.ZodOptional<z.ZodString>;
    origin: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        kind: z.ZodLiteral<"session">;
    }, "strict", z.ZodTypeAny, {
        kind: "session";
    }, {
        kind: "session";
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"token">;
        keyId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "token";
        keyId: string;
    }, {
        kind: "token";
        keyId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"agent">;
        agentId: z.ZodString;
        runId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        agentId: string;
        kind: "agent";
        runId: string;
    }, {
        agentId: string;
        kind: "agent";
        runId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"source">;
        boardSourceId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "source";
        boardSourceId: string;
    }, {
        kind: "source";
        boardSourceId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"system">;
    }, "strict", z.ZodTypeAny, {
        kind: "system";
    }, {
        kind: "system";
    }>]>;
}, z.ZodTypeAny, "passthrough">, z.objectInputType<{
    boardId: z.ZodNullable<z.ZodString>;
    columnId: z.ZodNullable<z.ZodString>;
    by: z.ZodOptional<z.ZodString>;
    origin: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        kind: z.ZodLiteral<"session">;
    }, "strict", z.ZodTypeAny, {
        kind: "session";
    }, {
        kind: "session";
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"token">;
        keyId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "token";
        keyId: string;
    }, {
        kind: "token";
        keyId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"agent">;
        agentId: z.ZodString;
        runId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        agentId: string;
        kind: "agent";
        runId: string;
    }, {
        agentId: string;
        kind: "agent";
        runId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"source">;
        boardSourceId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "source";
        boardSourceId: string;
    }, {
        kind: "source";
        boardSourceId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"system">;
    }, "strict", z.ZodTypeAny, {
        kind: "system";
    }, {
        kind: "system";
    }>]>;
}, z.ZodTypeAny, "passthrough">>;
export type CreatedTaskEventPayload = z.infer<typeof CreatedTaskEventPayloadSchema>;
/**
 * `column_entered`: written on every column change, including a move between
 * two columns of the same category, which changes no status and so writes no
 * `status_changed`. `fromColumnId` is the column the ticket left, or null when
 * it had no placement before the move.
 */
export declare const ColumnEnteredTaskEventPayloadSchema: z.ZodEffects<z.ZodObject<{
    fromColumnId: z.ZodNullable<z.ZodString>;
    toColumnId: z.ZodString;
    by: z.ZodOptional<z.ZodString>;
    origin: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        kind: z.ZodLiteral<"session">;
    }, "strict", z.ZodTypeAny, {
        kind: "session";
    }, {
        kind: "session";
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"token">;
        keyId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "token";
        keyId: string;
    }, {
        kind: "token";
        keyId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"agent">;
        agentId: z.ZodString;
        runId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        agentId: string;
        kind: "agent";
        runId: string;
    }, {
        agentId: string;
        kind: "agent";
        runId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"source">;
        boardSourceId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "source";
        boardSourceId: string;
    }, {
        kind: "source";
        boardSourceId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"system">;
    }, "strict", z.ZodTypeAny, {
        kind: "system";
    }, {
        kind: "system";
    }>]>;
}, "strip", z.ZodTypeAny, {
    origin: {
        kind: "session";
    } | {
        kind: "token";
        keyId: string;
    } | {
        agentId: string;
        kind: "agent";
        runId: string;
    } | {
        kind: "source";
        boardSourceId: string;
    } | {
        kind: "system";
    };
    fromColumnId: string | null;
    toColumnId: string;
    by?: string | undefined;
}, {
    origin: {
        kind: "session";
    } | {
        kind: "token";
        keyId: string;
    } | {
        agentId: string;
        kind: "agent";
        runId: string;
    } | {
        kind: "source";
        boardSourceId: string;
    } | {
        kind: "system";
    };
    fromColumnId: string | null;
    toColumnId: string;
    by?: string | undefined;
}>, {
    origin: {
        kind: "session";
    } | {
        kind: "token";
        keyId: string;
    } | {
        agentId: string;
        kind: "agent";
        runId: string;
    } | {
        kind: "source";
        boardSourceId: string;
    } | {
        kind: "system";
    };
    fromColumnId: string | null;
    toColumnId: string;
    by?: string | undefined;
}, {
    origin: {
        kind: "session";
    } | {
        kind: "token";
        keyId: string;
    } | {
        agentId: string;
        kind: "agent";
        runId: string;
    } | {
        kind: "source";
        boardSourceId: string;
    } | {
        kind: "system";
    };
    fromColumnId: string | null;
    toColumnId: string;
    by?: string | undefined;
}>;
export type ColumnEnteredTaskEventPayload = z.infer<typeof ColumnEnteredTaskEventPayloadSchema>;
/** `priority_changed`: written when a ticket's priority changes. */
export declare const PriorityChangedTaskEventPayloadSchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodEnum<["low", "medium", "high", "urgent"]>;
    to: z.ZodEnum<["low", "medium", "high", "urgent"]>;
    by: z.ZodOptional<z.ZodString>;
    origin: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        kind: z.ZodLiteral<"session">;
    }, "strict", z.ZodTypeAny, {
        kind: "session";
    }, {
        kind: "session";
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"token">;
        keyId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "token";
        keyId: string;
    }, {
        kind: "token";
        keyId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"agent">;
        agentId: z.ZodString;
        runId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        agentId: string;
        kind: "agent";
        runId: string;
    }, {
        agentId: string;
        kind: "agent";
        runId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"source">;
        boardSourceId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "source";
        boardSourceId: string;
    }, {
        kind: "source";
        boardSourceId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"system">;
    }, "strict", z.ZodTypeAny, {
        kind: "system";
    }, {
        kind: "system";
    }>]>;
}, "strip", z.ZodTypeAny, {
    origin: {
        kind: "session";
    } | {
        kind: "token";
        keyId: string;
    } | {
        agentId: string;
        kind: "agent";
        runId: string;
    } | {
        kind: "source";
        boardSourceId: string;
    } | {
        kind: "system";
    };
    from: "low" | "medium" | "high" | "urgent";
    to: "low" | "medium" | "high" | "urgent";
    by?: string | undefined;
}, {
    origin: {
        kind: "session";
    } | {
        kind: "token";
        keyId: string;
    } | {
        agentId: string;
        kind: "agent";
        runId: string;
    } | {
        kind: "source";
        boardSourceId: string;
    } | {
        kind: "system";
    };
    from: "low" | "medium" | "high" | "urgent";
    to: "low" | "medium" | "high" | "urgent";
    by?: string | undefined;
}>, {
    origin: {
        kind: "session";
    } | {
        kind: "token";
        keyId: string;
    } | {
        agentId: string;
        kind: "agent";
        runId: string;
    } | {
        kind: "source";
        boardSourceId: string;
    } | {
        kind: "system";
    };
    from: "low" | "medium" | "high" | "urgent";
    to: "low" | "medium" | "high" | "urgent";
    by?: string | undefined;
}, {
    origin: {
        kind: "session";
    } | {
        kind: "token";
        keyId: string;
    } | {
        agentId: string;
        kind: "agent";
        runId: string;
    } | {
        kind: "source";
        boardSourceId: string;
    } | {
        kind: "system";
    };
    from: "low" | "medium" | "high" | "urgent";
    to: "low" | "medium" | "high" | "urgent";
    by?: string | undefined;
}>;
export type PriorityChangedTaskEventPayload = z.infer<typeof PriorityChangedTaskEventPayloadSchema>;
/**
 * `type_changed`: a ticket's type was set, changed or cleared — `null` is "No
 * type". History only: no ticket trigger acts on it, so it is never
 * dispatched. Deleting a type re-points its tickets without writing one per
 * ticket, the way deleting a label writes no history.
 */
export declare const TypeChangedTaskEventPayloadSchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodNullable<z.ZodString>;
    to: z.ZodNullable<z.ZodString>;
    by: z.ZodOptional<z.ZodString>;
    origin: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        kind: z.ZodLiteral<"session">;
    }, "strict", z.ZodTypeAny, {
        kind: "session";
    }, {
        kind: "session";
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"token">;
        keyId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "token";
        keyId: string;
    }, {
        kind: "token";
        keyId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"agent">;
        agentId: z.ZodString;
        runId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        agentId: string;
        kind: "agent";
        runId: string;
    }, {
        agentId: string;
        kind: "agent";
        runId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"source">;
        boardSourceId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "source";
        boardSourceId: string;
    }, {
        kind: "source";
        boardSourceId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"system">;
    }, "strict", z.ZodTypeAny, {
        kind: "system";
    }, {
        kind: "system";
    }>]>;
}, "strip", z.ZodTypeAny, {
    origin: {
        kind: "session";
    } | {
        kind: "token";
        keyId: string;
    } | {
        agentId: string;
        kind: "agent";
        runId: string;
    } | {
        kind: "source";
        boardSourceId: string;
    } | {
        kind: "system";
    };
    from: string | null;
    to: string | null;
    by?: string | undefined;
}, {
    origin: {
        kind: "session";
    } | {
        kind: "token";
        keyId: string;
    } | {
        agentId: string;
        kind: "agent";
        runId: string;
    } | {
        kind: "source";
        boardSourceId: string;
    } | {
        kind: "system";
    };
    from: string | null;
    to: string | null;
    by?: string | undefined;
}>, {
    origin: {
        kind: "session";
    } | {
        kind: "token";
        keyId: string;
    } | {
        agentId: string;
        kind: "agent";
        runId: string;
    } | {
        kind: "source";
        boardSourceId: string;
    } | {
        kind: "system";
    };
    from: string | null;
    to: string | null;
    by?: string | undefined;
}, {
    origin: {
        kind: "session";
    } | {
        kind: "token";
        keyId: string;
    } | {
        agentId: string;
        kind: "agent";
        runId: string;
    } | {
        kind: "source";
        boardSourceId: string;
    } | {
        kind: "system";
    };
    from: string | null;
    to: string | null;
    by?: string | undefined;
}>;
export type TypeChangedTaskEventPayload = z.infer<typeof TypeChangedTaskEventPayloadSchema>;
/**
 * `type_rehomed`: a ticket moved to another board, and its type followed it —
 * to the destination's type of the same name and role, created there when
 * missing (`rehomeTaskType`). History only, like `type_changed`.
 */
export declare const TypeRehomedTaskEventPayloadSchema: z.ZodEffects<z.ZodObject<{
    fromBoardId: z.ZodString;
    toBoardId: z.ZodString;
    from: z.ZodString;
    to: z.ZodString;
    by: z.ZodOptional<z.ZodString>;
    origin: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        kind: z.ZodLiteral<"session">;
    }, "strict", z.ZodTypeAny, {
        kind: "session";
    }, {
        kind: "session";
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"token">;
        keyId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "token";
        keyId: string;
    }, {
        kind: "token";
        keyId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"agent">;
        agentId: z.ZodString;
        runId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        agentId: string;
        kind: "agent";
        runId: string;
    }, {
        agentId: string;
        kind: "agent";
        runId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"source">;
        boardSourceId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "source";
        boardSourceId: string;
    }, {
        kind: "source";
        boardSourceId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"system">;
    }, "strict", z.ZodTypeAny, {
        kind: "system";
    }, {
        kind: "system";
    }>]>;
}, "strip", z.ZodTypeAny, {
    origin: {
        kind: "session";
    } | {
        kind: "token";
        keyId: string;
    } | {
        agentId: string;
        kind: "agent";
        runId: string;
    } | {
        kind: "source";
        boardSourceId: string;
    } | {
        kind: "system";
    };
    from: string;
    to: string;
    fromBoardId: string;
    toBoardId: string;
    by?: string | undefined;
}, {
    origin: {
        kind: "session";
    } | {
        kind: "token";
        keyId: string;
    } | {
        agentId: string;
        kind: "agent";
        runId: string;
    } | {
        kind: "source";
        boardSourceId: string;
    } | {
        kind: "system";
    };
    from: string;
    to: string;
    fromBoardId: string;
    toBoardId: string;
    by?: string | undefined;
}>, {
    origin: {
        kind: "session";
    } | {
        kind: "token";
        keyId: string;
    } | {
        agentId: string;
        kind: "agent";
        runId: string;
    } | {
        kind: "source";
        boardSourceId: string;
    } | {
        kind: "system";
    };
    from: string;
    to: string;
    fromBoardId: string;
    toBoardId: string;
    by?: string | undefined;
}, {
    origin: {
        kind: "session";
    } | {
        kind: "token";
        keyId: string;
    } | {
        agentId: string;
        kind: "agent";
        runId: string;
    } | {
        kind: "source";
        boardSourceId: string;
    } | {
        kind: "system";
    };
    from: string;
    to: string;
    fromBoardId: string;
    toBoardId: string;
    by?: string | undefined;
}>;
export type TypeRehomedTaskEventPayload = z.infer<typeof TypeRehomedTaskEventPayloadSchema>;
/**
 * The ticket-activity rows a work record writes, so the ticket says what its
 * agent's work did and why (docs/standards/ticket-work.md → "What the project
 * sees"). They are history only: none is a type a ticket trigger acts on, so
 * none is dispatched. `work_started`, `work_paused` (a review column parked
 * the work), `work_resumed` (a person moved it back) and `work_ended` are
 * written from T1; `work_queued` belongs to the machine queue and is named
 * here so every reader already knows it.
 */
export declare const TICKET_WORK_ACTIVITY_EVENT_TYPES: readonly ["work_started", "work_queued", "work_paused", "work_resumed", "work_ended"];
export type TicketWorkActivityEventType = (typeof TICKET_WORK_ACTIVITY_EVENT_TYPES)[number];
/**
 * A work row is the platform's, whoever caused it, so its origin is `system`;
 * `by` names who caused it where someone did — the person whose move started
 * or ended the work, `agent:<id>` for the agent's own move — and is absent
 * when the platform acted on its own (a limit, a disabled trigger).
 */
export declare const TicketWorkActivityPayloadSchema: z.ZodObject<{
    by: z.ZodOptional<z.ZodString>;
    origin: z.ZodObject<{
        kind: z.ZodLiteral<"system">;
    }, "strict", z.ZodTypeAny, {
        kind: "system";
    }, {
        kind: "system";
    }>;
    workId: z.ZodString;
    triggerId: z.ZodNullable<z.ZodString>;
    agentId: z.ZodString;
    status: z.ZodEnum<["queued", "active", "parked", "waiting_machine", "done", "cancelled", "failed"]>;
    reason: z.ZodNullable<z.ZodEnum<["queued_no_free_machine", "queued_machines_offline", "queued_daily_limit", "machine_access_not_set_up", "machine_access_suspended", "machine_access_ended", "machine_offline", "limit_wakes", "limit_hours", "limit_cost", "limit_daily", "left_flow", "research_complete", "research_effect_uncertain", "goal_completed", "goal_stopped", "merged", "mover_lost_access", "trigger_disabled", "identity_unverifiable"]>>;
    causeEventId: z.ZodOptional<z.ZodString>;
    previousReason: z.ZodOptional<z.ZodEnum<["queued_no_free_machine", "queued_machines_offline", "queued_daily_limit", "machine_access_not_set_up", "machine_access_suspended", "machine_access_ended", "machine_offline", "limit_wakes", "limit_hours", "limit_cost", "limit_daily", "left_flow", "research_complete", "research_effect_uncertain", "goal_completed", "goal_stopped", "merged", "mover_lost_access", "trigger_disabled", "identity_unverifiable"]>>;
}, "strict", z.ZodTypeAny, {
    status: "failed" | "cancelled" | "done" | "queued" | "active" | "parked" | "waiting_machine";
    reason: "queued_no_free_machine" | "queued_machines_offline" | "queued_daily_limit" | "machine_access_not_set_up" | "machine_access_suspended" | "machine_access_ended" | "machine_offline" | "limit_wakes" | "limit_hours" | "limit_cost" | "limit_daily" | "left_flow" | "research_complete" | "research_effect_uncertain" | "goal_completed" | "goal_stopped" | "merged" | "mover_lost_access" | "trigger_disabled" | "identity_unverifiable" | null;
    agentId: string;
    triggerId: string | null;
    origin: {
        kind: "system";
    };
    workId: string;
    by?: string | undefined;
    causeEventId?: string | undefined;
    previousReason?: "queued_no_free_machine" | "queued_machines_offline" | "queued_daily_limit" | "machine_access_not_set_up" | "machine_access_suspended" | "machine_access_ended" | "machine_offline" | "limit_wakes" | "limit_hours" | "limit_cost" | "limit_daily" | "left_flow" | "research_complete" | "research_effect_uncertain" | "goal_completed" | "goal_stopped" | "merged" | "mover_lost_access" | "trigger_disabled" | "identity_unverifiable" | undefined;
}, {
    status: "failed" | "cancelled" | "done" | "queued" | "active" | "parked" | "waiting_machine";
    reason: "queued_no_free_machine" | "queued_machines_offline" | "queued_daily_limit" | "machine_access_not_set_up" | "machine_access_suspended" | "machine_access_ended" | "machine_offline" | "limit_wakes" | "limit_hours" | "limit_cost" | "limit_daily" | "left_flow" | "research_complete" | "research_effect_uncertain" | "goal_completed" | "goal_stopped" | "merged" | "mover_lost_access" | "trigger_disabled" | "identity_unverifiable" | null;
    agentId: string;
    triggerId: string | null;
    origin: {
        kind: "system";
    };
    workId: string;
    by?: string | undefined;
    causeEventId?: string | undefined;
    previousReason?: "queued_no_free_machine" | "queued_machines_offline" | "queued_daily_limit" | "machine_access_not_set_up" | "machine_access_suspended" | "machine_access_ended" | "machine_offline" | "limit_wakes" | "limit_hours" | "limit_cost" | "limit_daily" | "left_flow" | "research_complete" | "research_effect_uncertain" | "goal_completed" | "goal_stopped" | "merged" | "mover_lost_access" | "trigger_disabled" | "identity_unverifiable" | undefined;
}>;
export type TicketWorkActivityPayload = z.infer<typeof TicketWorkActivityPayloadSchema>;
/**
 * Why a ticket left its epic without anybody choosing to take it out: a move
 * to another board, because an epic and its tickets share one board. Absent
 * when a person or an agent set or cleared the epic itself.
 */
export declare const PARENT_CHANGED_REASONS: readonly ["moved_board"];
/**
 * `parent_changed`: a ticket joined an epic, left one, or moved from one to
 * another — `null` is "in no epic". History only, like `type_changed`: no
 * ticket trigger acts on it, so it is never dispatched
 * (docs/standards/ticket-types-and-epics.md).
 */
export declare const ParentChangedTaskEventPayloadSchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodNullable<z.ZodString>;
    to: z.ZodNullable<z.ZodString>;
    reason: z.ZodOptional<z.ZodEnum<["moved_board"]>>;
    by: z.ZodOptional<z.ZodString>;
    origin: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        kind: z.ZodLiteral<"session">;
    }, "strict", z.ZodTypeAny, {
        kind: "session";
    }, {
        kind: "session";
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"token">;
        keyId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "token";
        keyId: string;
    }, {
        kind: "token";
        keyId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"agent">;
        agentId: z.ZodString;
        runId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        agentId: string;
        kind: "agent";
        runId: string;
    }, {
        agentId: string;
        kind: "agent";
        runId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"source">;
        boardSourceId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        kind: "source";
        boardSourceId: string;
    }, {
        kind: "source";
        boardSourceId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"system">;
    }, "strict", z.ZodTypeAny, {
        kind: "system";
    }, {
        kind: "system";
    }>]>;
}, "strip", z.ZodTypeAny, {
    origin: {
        kind: "session";
    } | {
        kind: "token";
        keyId: string;
    } | {
        agentId: string;
        kind: "agent";
        runId: string;
    } | {
        kind: "source";
        boardSourceId: string;
    } | {
        kind: "system";
    };
    from: string | null;
    to: string | null;
    reason?: "moved_board" | undefined;
    by?: string | undefined;
}, {
    origin: {
        kind: "session";
    } | {
        kind: "token";
        keyId: string;
    } | {
        agentId: string;
        kind: "agent";
        runId: string;
    } | {
        kind: "source";
        boardSourceId: string;
    } | {
        kind: "system";
    };
    from: string | null;
    to: string | null;
    reason?: "moved_board" | undefined;
    by?: string | undefined;
}>, {
    origin: {
        kind: "session";
    } | {
        kind: "token";
        keyId: string;
    } | {
        agentId: string;
        kind: "agent";
        runId: string;
    } | {
        kind: "source";
        boardSourceId: string;
    } | {
        kind: "system";
    };
    from: string | null;
    to: string | null;
    reason?: "moved_board" | undefined;
    by?: string | undefined;
}, {
    origin: {
        kind: "session";
    } | {
        kind: "token";
        keyId: string;
    } | {
        agentId: string;
        kind: "agent";
        runId: string;
    } | {
        kind: "source";
        boardSourceId: string;
    } | {
        kind: "system";
    };
    from: string | null;
    to: string | null;
    reason?: "moved_board" | undefined;
    by?: string | undefined;
}>;
export type ParentChangedTaskEventPayload = z.infer<typeof ParentChangedTaskEventPayloadSchema>;
