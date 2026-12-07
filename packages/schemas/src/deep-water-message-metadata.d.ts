import { z } from 'zod';
/**
 * The two server-written message pointers the DeepWater brief flow stamps.
 * Both are strict, both carry only ids, and neither is ever accepted from a
 * client or a model: the research card renders its run through the viewer's
 * own authorised read, and the wake kickoff is a hidden trigger.
 */
/**
 * The research card: a message that points at one DeepWater product run. Its
 * text is plain content for models and search; the card itself is rendered
 * from `GET …/research-runs/:runId` for the viewer (docs/standards/agent-cards.md).
 */
export declare const ResearchRunRefMessageMetadataSchema: z.ZodObject<{
    researchRunRef: z.ZodObject<{
        schemaVersion: z.ZodLiteral<1>;
        runId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        schemaVersion: 1;
        runId: string;
    }, {
        schemaVersion: 1;
        runId: string;
    }>;
}, "strict", z.ZodTypeAny, {
    researchRunRef: {
        schemaVersion: 1;
        runId: string;
    };
}, {
    researchRunRef: {
        schemaVersion: 1;
        runId: string;
    };
}>;
export type ResearchRunRefMessageMetadata = z.infer<typeof ResearchRunRefMessageMetadataSchema>;
/**
 * Does this message carry a research card pointer? The one predicate for the
 * question, shared by the edit refusal (`MESSAGE_IMMUTABLE_RESEARCH_CARD`) and
 * the admin, so the two never disagree. Only the key's presence is structural.
 */
export declare const isResearchRunRefMessage: (metadata: unknown) => boolean;
/**
 * The action-context purpose of a run woken by a DeepWater delivery. Such a
 * wake drains alone from the per-(agent, thread) pending queue, like a peer
 * delegation, so it keeps its own requester's identity and lineage, and its
 * failure is announced in the thread, because the person who asked is
 * waiting for the answer.
 */
export declare const DEEP_WATER_DELIVERY_PURPOSE = "deep_water.delivery";
export declare const DeepWaterDeliveryKindSchema: z.ZodEnum<["turn", "completed", "failed", "start_unconfirmed"]>;
export type DeepWaterDeliveryKind = z.infer<typeof DeepWaterDeliveryKindSchema>;
/**
 * The hidden `role: 'system'` kickoff that wakes the agent that asked for a
 * research, one run per wake. `turnId` names the planner turn for a `turn`
 * wake and is null for terminal wakes.
 */
export declare const DeepWaterDeliveryMessageMetadataSchema: z.ZodObject<{
    deepWaterDelivery: z.ZodEffects<z.ZodObject<{
        schemaVersion: z.ZodLiteral<1>;
        runId: z.ZodString;
        kind: z.ZodEnum<["turn", "completed", "failed", "start_unconfirmed"]>;
        turnId: z.ZodNullable<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        kind: "completed" | "failed" | "turn" | "start_unconfirmed";
        schemaVersion: 1;
        runId: string;
        turnId: string | null;
    }, {
        kind: "completed" | "failed" | "turn" | "start_unconfirmed";
        schemaVersion: 1;
        runId: string;
        turnId: string | null;
    }>, {
        kind: "completed" | "failed" | "turn" | "start_unconfirmed";
        schemaVersion: 1;
        runId: string;
        turnId: string | null;
    }, {
        kind: "completed" | "failed" | "turn" | "start_unconfirmed";
        schemaVersion: 1;
        runId: string;
        turnId: string | null;
    }>;
}, "strict", z.ZodTypeAny, {
    deepWaterDelivery: {
        kind: "completed" | "failed" | "turn" | "start_unconfirmed";
        schemaVersion: 1;
        runId: string;
        turnId: string | null;
    };
}, {
    deepWaterDelivery: {
        kind: "completed" | "failed" | "turn" | "start_unconfirmed";
        schemaVersion: 1;
        runId: string;
        turnId: string | null;
    };
}>;
export type DeepWaterDeliveryMessageMetadata = z.infer<typeof DeepWaterDeliveryMessageMetadataSchema>;
export declare const DeepWaterNoticeKindSchema: z.ZodEnum<["result", "failed", "blocked", "identity_changed", "start_unconfirmed", "start_identity_changed", "wake_unreachable", "wake_cap"]>;
export type DeepWaterNoticeKind = z.infer<typeof DeepWaterNoticeKindSchema>;
/**
 * A visible message DeepWater posts into the thread a research belongs to —
 * a result, or a notice naming what happened and what to do. Server-written
 * only; it points at the run so the thread can show the run's actions beside
 * it, and it is never a card or an agent's words.
 */
export declare const DeepWaterNoticeMessageMetadataSchema: z.ZodObject<{
    deepWaterNotice: z.ZodObject<{
        schemaVersion: z.ZodLiteral<1>;
        runId: z.ZodString;
        kind: z.ZodEnum<["result", "failed", "blocked", "identity_changed", "start_unconfirmed", "start_identity_changed", "wake_unreachable", "wake_cap"]>;
    }, "strict", z.ZodTypeAny, {
        kind: "failed" | "result" | "start_unconfirmed" | "blocked" | "identity_changed" | "start_identity_changed" | "wake_unreachable" | "wake_cap";
        schemaVersion: 1;
        runId: string;
    }, {
        kind: "failed" | "result" | "start_unconfirmed" | "blocked" | "identity_changed" | "start_identity_changed" | "wake_unreachable" | "wake_cap";
        schemaVersion: 1;
        runId: string;
    }>;
}, "strict", z.ZodTypeAny, {
    deepWaterNotice: {
        kind: "failed" | "result" | "start_unconfirmed" | "blocked" | "identity_changed" | "start_identity_changed" | "wake_unreachable" | "wake_cap";
        schemaVersion: 1;
        runId: string;
    };
}, {
    deepWaterNotice: {
        kind: "failed" | "result" | "start_unconfirmed" | "blocked" | "identity_changed" | "start_identity_changed" | "wake_unreachable" | "wake_cap";
        schemaVersion: 1;
        runId: string;
    };
}>;
export type DeepWaterNoticeMessageMetadata = z.infer<typeof DeepWaterNoticeMessageMetadataSchema>;
