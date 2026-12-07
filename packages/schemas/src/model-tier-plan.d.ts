import { z } from 'zod';
import { type AgentModelTier } from './agent-model-tiers.js';
/**
 * How the organisation-paid models are administered.
 *
 * Three decisions, each with one owner:
 *
 * - **Which model answers** is the instance operator's. Six fixed tiers, named
 *   as the big providers name reasoning effort — Low to Ultra — each mapped to
 *   one model and the effort it runs at, separately for each residency. The
 *   map is the installation's {@link ModelTierPlan}, edited on Super users ›
 *   AI models and changeable at any time.
 * - **Where models may run** is the organisation's, narrowed by a team: one of
 *   three residencies ({@link ModelResidency}).
 * - **Which tier an agent uses** is whoever may edit the agent. An agent on
 *   the organisation's models stores a tier, never a model, so a change to the
 *   plan reaches every agent on its next run.
 *
 * A person's own models — local inference and signed-in plans on their Nessie
 * Computer — are outside all three; no organisation setting chooses them.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */
export { AGENT_MODEL_TIERS, AgentModelTierSchema, DEFAULT_AGENT_MODEL_TIER, modelTierRank, type AgentModelTier, } from './agent-model-tiers.js';
/**
 * Where a team's model requests are processed, in the order every list shows
 * them: Anywhere (each provider uses any of its regions), the United States
 * only, the European Union only. The places are alternatives, not a chain:
 * with the organisation's switch off a team may choose any of them.
 */
export declare const MODEL_RESIDENCIES: readonly ["global", "us", "eu"];
export declare const ModelResidencySchema: z.ZodEnum<["global", "us", "eu"]>;
export type ModelResidency = z.infer<typeof ModelResidencySchema>;
/** An organisation that has chosen nothing runs Anywhere. */
export declare const DEFAULT_MODEL_RESIDENCY: ModelResidency;
/**
 * The one scoped-setting key (organisation → team). The organisation's row is
 * the default; its `locked` flag is the "Require these settings for every
 * team" switch, which makes every team use the organisation's place.
 */
export declare const MODEL_RESIDENCY_SETTING_KEY = "inference.residency";
/**
 * The providers' surcharge for processing in one region, in percent of the
 * Anywhere price. It is theirs, passed through, not Nessie's. One constant so
 * no string or screen restates the figure.
 */
export declare const MODEL_RESIDENCY_SURCHARGE_PERCENT: Record<ModelResidency, number>;
/**
 * Whether a model service may be used in a place. Anywhere admits every
 * service. A region admits only a service that promises to process every
 * request there (`REGION_LOCKED_SERVICES`); a service whose processing
 * location is not promised is refused, never assumed.
 */
export declare const isHostAllowedForResidency: (residency: ModelResidency, serviceId: string | null | undefined) => boolean;
/** A stored value as a place; anything unknown is "chosen nothing". */
export declare const parseModelResidency: (value: unknown) => ModelResidency | null;
/** One tier of one residency: the model that answers and the effort it runs at. */
export declare const ModelTierAssignmentSchema: z.ZodObject<{
    tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
    /** The model service's id (Ledger's), never a credential or an endpoint. */
    provider: z.ZodString;
    model: z.ZodString;
    /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
    effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
    /**
     * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
     * See `agent-thinking.ts`.
     */
    deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
}, "strip", z.ZodTypeAny, {
    provider: string;
    model: string;
    tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
    effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
    deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
}, {
    provider: string;
    model: string;
    tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
    effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
    deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
}>;
export type ModelTierAssignment = z.infer<typeof ModelTierAssignmentSchema>;
/** A residency's tiers. A tier with no assignment is not offered there. */
export declare const ModelTierLadderSchema: z.ZodArray<z.ZodObject<{
    tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
    /** The model service's id (Ledger's), never a credential or an endpoint. */
    provider: z.ZodString;
    model: z.ZodString;
    /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
    effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
    /**
     * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
     * See `agent-thinking.ts`.
     */
    deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
}, "strip", z.ZodTypeAny, {
    provider: string;
    model: string;
    tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
    effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
    deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
}, {
    provider: string;
    model: string;
    tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
    effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
    deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
}>, "many">;
export type ModelTierLadder = z.infer<typeof ModelTierLadderSchema>;
export declare const ModelTierLaddersSchema: z.ZodObject<{
    global: z.ZodArray<z.ZodObject<{
        tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
        /** The model service's id (Ledger's), never a credential or an endpoint. */
        provider: z.ZodString;
        model: z.ZodString;
        /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
        effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
        /**
         * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
         * See `agent-thinking.ts`.
         */
        deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
    }, "strip", z.ZodTypeAny, {
        provider: string;
        model: string;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }, {
        provider: string;
        model: string;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }>, "many">;
    us: z.ZodArray<z.ZodObject<{
        tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
        /** The model service's id (Ledger's), never a credential or an endpoint. */
        provider: z.ZodString;
        model: z.ZodString;
        /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
        effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
        /**
         * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
         * See `agent-thinking.ts`.
         */
        deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
    }, "strip", z.ZodTypeAny, {
        provider: string;
        model: string;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }, {
        provider: string;
        model: string;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }>, "many">;
    eu: z.ZodArray<z.ZodObject<{
        tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
        /** The model service's id (Ledger's), never a credential or an endpoint. */
        provider: z.ZodString;
        model: z.ZodString;
        /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
        effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
        /**
         * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
         * See `agent-thinking.ts`.
         */
        deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
    }, "strip", z.ZodTypeAny, {
        provider: string;
        model: string;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }, {
        provider: string;
        model: string;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    eu: {
        provider: string;
        model: string;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }[];
    us: {
        provider: string;
        model: string;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }[];
    global: {
        provider: string;
        model: string;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }[];
}, {
    eu: {
        provider: string;
        model: string;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }[];
    us: {
        provider: string;
        model: string;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }[];
    global: {
        provider: string;
        model: string;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }[];
}>;
export type ModelTierLadders = z.infer<typeof ModelTierLaddersSchema>;
/**
 * The installation's plan: a ladder per residency, and the two things a
 * credit estimate needs that no price list carries — the amount of credits to
 * state it for, and how many credits a dollar of model cost consumes here
 * (null on an installation that does not charge credits).
 */
export declare const ModelTierPlanSchema: z.ZodObject<{
    ladders: z.ZodObject<{
        global: z.ZodArray<z.ZodObject<{
            tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
            /** The model service's id (Ledger's), never a credential or an endpoint. */
            provider: z.ZodString;
            model: z.ZodString;
            /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
            effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
            /**
             * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
             * See `agent-thinking.ts`.
             */
            deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
        }, "strip", z.ZodTypeAny, {
            provider: string;
            model: string;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }, {
            provider: string;
            model: string;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }>, "many">;
        us: z.ZodArray<z.ZodObject<{
            tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
            /** The model service's id (Ledger's), never a credential or an endpoint. */
            provider: z.ZodString;
            model: z.ZodString;
            /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
            effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
            /**
             * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
             * See `agent-thinking.ts`.
             */
            deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
        }, "strip", z.ZodTypeAny, {
            provider: string;
            model: string;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }, {
            provider: string;
            model: string;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }>, "many">;
        eu: z.ZodArray<z.ZodObject<{
            tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
            /** The model service's id (Ledger's), never a credential or an endpoint. */
            provider: z.ZodString;
            model: z.ZodString;
            /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
            effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
            /**
             * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
             * See `agent-thinking.ts`.
             */
            deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
        }, "strip", z.ZodTypeAny, {
            provider: string;
            model: string;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }, {
            provider: string;
            model: string;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }>, "many">;
    }, "strip", z.ZodTypeAny, {
        eu: {
            provider: string;
            model: string;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
        us: {
            provider: string;
            model: string;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
        global: {
            provider: string;
            model: string;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
    }, {
        eu: {
            provider: string;
            model: string;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
        us: {
            provider: string;
            model: string;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
        global: {
            provider: string;
            model: string;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
    }>;
    referenceCredits: z.ZodNumber;
    creditsPerUsd: z.ZodNullable<z.ZodNumber>;
}, "strip", z.ZodTypeAny, {
    referenceCredits: number;
    creditsPerUsd: number | null;
    ladders: {
        eu: {
            provider: string;
            model: string;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
        us: {
            provider: string;
            model: string;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
        global: {
            provider: string;
            model: string;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
    };
}, {
    referenceCredits: number;
    creditsPerUsd: number | null;
    ladders: {
        eu: {
            provider: string;
            model: string;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
        us: {
            provider: string;
            model: string;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
        global: {
            provider: string;
            model: string;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
    };
}>;
export type ModelTierPlan = z.infer<typeof ModelTierPlanSchema>;
/** The one `installation_settings` key the plan is stored under. */
export declare const MODEL_TIER_PLAN_SETTING_KEY = "inference.modelTierPlan";
/**
 * The plan in force until the instance operator saves one. Anywhere has no
 * ladder of its own, so it runs on the deployment's configured model exactly
 * as an agent with no model always has. The two regions have none either:
 * they need region-locked services the operator sets up, and until then they
 * cannot be chosen.
 */
export declare const BUILT_IN_MODEL_TIER_PLAN: ModelTierPlan;
export declare const MODEL_TIER_PLAN_ERROR_CODES: {
    /** Deep thinking must be above the tier's Standard effort. */
    readonly DEEP_NOT_ABOVE_STANDARD: "MODEL_TIER_PLAN_DEEP_NOT_ABOVE_STANDARD";
    readonly DUPLICATE_TIER: "MODEL_TIER_PLAN_DUPLICATE_TIER";
    readonly HOST_OUTSIDE_RESIDENCY: "MODEL_TIER_PLAN_HOST_OUTSIDE_RESIDENCY";
    readonly MODEL_UNAVAILABLE: "MODEL_TIER_PLAN_MODEL_UNAVAILABLE";
};
export type ModelTierPlanErrorCode = (typeof MODEL_TIER_PLAN_ERROR_CODES)[keyof typeof MODEL_TIER_PLAN_ERROR_CODES];
export type ModelTierPlanProblem = {
    code: ModelTierPlanErrorCode;
    message: string;
    residency: ModelResidency;
    tier: AgentModelTier;
};
/**
 * The rules a plan obeys on its own, before any catalogue is consulted: a
 * tier is assigned once per residency, and a model's host must be one its
 * residency admits. Pure, so the page says before it saves what the server
 * says when it refuses.
 */
export declare const findModelTierPlanProblem: (plan: Pick<ModelTierPlan, "ladders">) => ModelTierPlanProblem | null;
/** A ladder with its tiers in order, which is how every reader wants it. */
export declare const sortModelTierLadder: <Entry extends {
    tier: AgentModelTier;
}>(ladder: readonly Entry[]) => Entry[];
/**
 * The assignment a tier runs on. An agent keeps its tier when the operator
 * takes that tier off a ladder, so the answer is the tier itself, else the
 * nearest assigned tier below it, else the nearest above. Null only for a
 * ladder with no assignment at all.
 */
export declare const resolveModelTierAssignment: <Entry extends {
    tier: AgentModelTier;
}>(ladder: readonly Entry[], tier: AgentModelTier) => Entry | null;
/** A tier as it is offered: its assignment, the model's name, and what credits buy on it. */
export declare const ModelTierOfferSchema: z.ZodObject<{
    tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
    /** The model service's id (Ledger's), never a credential or an endpoint. */
    provider: z.ZodString;
    model: z.ZodString;
    /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
    effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
    /**
     * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
     * See `agent-thinking.ts`.
     */
    deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
} & {
    displayName: z.ZodString;
    providerDisplayName: z.ZodString;
    /** Computed from today's published price; null when it cannot be said. */
    estimate: z.ZodNullable<z.ZodObject<{
        replies: z.ZodNullable<z.ZodNumber>;
        tasks: z.ZodNullable<z.ZodNumber>;
    }, "strip", z.ZodTypeAny, {
        replies: number | null;
        tasks: number | null;
    }, {
        replies: number | null;
        tasks: number | null;
    }>>;
}, "strip", z.ZodTypeAny, {
    provider: string;
    model: string;
    providerDisplayName: string;
    displayName: string;
    estimate: {
        replies: number | null;
        tasks: number | null;
    } | null;
    tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
    effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
    deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
}, {
    provider: string;
    model: string;
    providerDisplayName: string;
    displayName: string;
    estimate: {
        replies: number | null;
        tasks: number | null;
    } | null;
    tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
    effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
    deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
}>;
export type ModelTierOffer = z.infer<typeof ModelTierOfferSchema>;
/** A tier as one person is offered it: the offer plus who may choose it and whether this person may. */
export declare const ModelTierCallerOfferSchema: z.ZodObject<{
    tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
    /** The model service's id (Ledger's), never a credential or an endpoint. */
    provider: z.ZodString;
    model: z.ZodString;
    /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
    effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
    /**
     * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
     * See `agent-thinking.ts`.
     */
    deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
} & {
    displayName: z.ZodString;
    providerDisplayName: z.ZodString;
    /** Computed from today's published price; null when it cannot be said. */
    estimate: z.ZodNullable<z.ZodObject<{
        replies: z.ZodNullable<z.ZodNumber>;
        tasks: z.ZodNullable<z.ZodNumber>;
    }, "strip", z.ZodTypeAny, {
        replies: number | null;
        tasks: number | null;
    }, {
        replies: number | null;
        tasks: number | null;
    }>>;
} & {
    /** Who may choose this tier for an agent in this team (the stricter of organisation and team). */
    access: z.ZodEnum<["everyone", "admins", "no_one"]>;
    /** Whether the person asking may choose it now. A `no_one` tier is never listed. */
    selectable: z.ZodBoolean;
}, "strip", z.ZodTypeAny, {
    provider: string;
    model: string;
    access: "everyone" | "admins" | "no_one";
    providerDisplayName: string;
    displayName: string;
    estimate: {
        replies: number | null;
        tasks: number | null;
    } | null;
    tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
    effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
    selectable: boolean;
    deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
}, {
    provider: string;
    model: string;
    access: "everyone" | "admins" | "no_one";
    providerDisplayName: string;
    displayName: string;
    estimate: {
        replies: number | null;
        tasks: number | null;
    } | null;
    tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
    effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
    selectable: boolean;
    deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
}>;
export type ModelTierCallerOffer = z.infer<typeof ModelTierCallerOfferSchema>;
/**
 * `GET /api/inference/tiers` — the tiers one team's people may pick, in
 * order, in that team's place, each with who may choose it. A tier set to
 * No one is left out. Empty when this installation has no model for the
 * place. `referenceCredits` is the amount every estimate is stated for, null
 * when none carries one.
 */
export declare const ModelTierOffersSchema: z.ZodObject<{
    residency: z.ZodEnum<["global", "us", "eu"]>;
    /** Why the team runs there; see `ModelResidencySource`. */
    residencySource: z.ZodEnum<["organisation_required", "organisation_default", "team"]>;
    /** The providers' regional surcharge in this place, in percent (0 for Anywhere). */
    surchargePercent: z.ZodNumber;
    tiers: z.ZodArray<z.ZodObject<{
        tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
        /** The model service's id (Ledger's), never a credential or an endpoint. */
        provider: z.ZodString;
        model: z.ZodString;
        /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
        effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
        /**
         * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
         * See `agent-thinking.ts`.
         */
        deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
    } & {
        displayName: z.ZodString;
        providerDisplayName: z.ZodString;
        /** Computed from today's published price; null when it cannot be said. */
        estimate: z.ZodNullable<z.ZodObject<{
            replies: z.ZodNullable<z.ZodNumber>;
            tasks: z.ZodNullable<z.ZodNumber>;
        }, "strip", z.ZodTypeAny, {
            replies: number | null;
            tasks: number | null;
        }, {
            replies: number | null;
            tasks: number | null;
        }>>;
    } & {
        /** Who may choose this tier for an agent in this team (the stricter of organisation and team). */
        access: z.ZodEnum<["everyone", "admins", "no_one"]>;
        /** Whether the person asking may choose it now. A `no_one` tier is never listed. */
        selectable: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        provider: string;
        model: string;
        access: "everyone" | "admins" | "no_one";
        providerDisplayName: string;
        displayName: string;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        selectable: boolean;
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }, {
        provider: string;
        model: string;
        access: "everyone" | "admins" | "no_one";
        providerDisplayName: string;
        displayName: string;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        selectable: boolean;
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }>, "many">;
    referenceCredits: z.ZodNullable<z.ZodNumber>;
}, "strip", z.ZodTypeAny, {
    tiers: {
        provider: string;
        model: string;
        access: "everyone" | "admins" | "no_one";
        providerDisplayName: string;
        displayName: string;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        selectable: boolean;
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }[];
    referenceCredits: number | null;
    residency: "eu" | "us" | "global";
    residencySource: "team" | "organisation_required" | "organisation_default";
    surchargePercent: number;
}, {
    tiers: {
        provider: string;
        model: string;
        access: "everyone" | "admins" | "no_one";
        providerDisplayName: string;
        displayName: string;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        selectable: boolean;
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }[];
    referenceCredits: number | null;
    residency: "eu" | "us" | "global";
    residencySource: "team" | "organisation_required" | "organisation_default";
    surchargePercent: number;
}>;
export type ModelTierOffers = z.infer<typeof ModelTierOffersSchema>;
export declare const ModelTierOffersByResidencySchema: z.ZodObject<{
    global: z.ZodArray<z.ZodObject<{
        tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
        /** The model service's id (Ledger's), never a credential or an endpoint. */
        provider: z.ZodString;
        model: z.ZodString;
        /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
        effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
        /**
         * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
         * See `agent-thinking.ts`.
         */
        deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
    } & {
        displayName: z.ZodString;
        providerDisplayName: z.ZodString;
        /** Computed from today's published price; null when it cannot be said. */
        estimate: z.ZodNullable<z.ZodObject<{
            replies: z.ZodNullable<z.ZodNumber>;
            tasks: z.ZodNullable<z.ZodNumber>;
        }, "strip", z.ZodTypeAny, {
            replies: number | null;
            tasks: number | null;
        }, {
            replies: number | null;
            tasks: number | null;
        }>>;
    }, "strip", z.ZodTypeAny, {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }, {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }>, "many">;
    us: z.ZodArray<z.ZodObject<{
        tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
        /** The model service's id (Ledger's), never a credential or an endpoint. */
        provider: z.ZodString;
        model: z.ZodString;
        /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
        effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
        /**
         * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
         * See `agent-thinking.ts`.
         */
        deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
    } & {
        displayName: z.ZodString;
        providerDisplayName: z.ZodString;
        /** Computed from today's published price; null when it cannot be said. */
        estimate: z.ZodNullable<z.ZodObject<{
            replies: z.ZodNullable<z.ZodNumber>;
            tasks: z.ZodNullable<z.ZodNumber>;
        }, "strip", z.ZodTypeAny, {
            replies: number | null;
            tasks: number | null;
        }, {
            replies: number | null;
            tasks: number | null;
        }>>;
    }, "strip", z.ZodTypeAny, {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }, {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }>, "many">;
    eu: z.ZodArray<z.ZodObject<{
        tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
        /** The model service's id (Ledger's), never a credential or an endpoint. */
        provider: z.ZodString;
        model: z.ZodString;
        /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
        effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
        /**
         * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
         * See `agent-thinking.ts`.
         */
        deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
    } & {
        displayName: z.ZodString;
        providerDisplayName: z.ZodString;
        /** Computed from today's published price; null when it cannot be said. */
        estimate: z.ZodNullable<z.ZodObject<{
            replies: z.ZodNullable<z.ZodNumber>;
            tasks: z.ZodNullable<z.ZodNumber>;
        }, "strip", z.ZodTypeAny, {
            replies: number | null;
            tasks: number | null;
        }, {
            replies: number | null;
            tasks: number | null;
        }>>;
    }, "strip", z.ZodTypeAny, {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }, {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    eu: {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }[];
    us: {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }[];
    global: {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }[];
}, {
    eu: {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }[];
    us: {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }[];
    global: {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
        tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
        effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
        deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    }[];
}>;
/** A live model a tier may be assigned, with where its host stands. */
export declare const ModelTierPlanChoiceSchema: z.ZodObject<{
    provider: z.ZodString;
    providerDisplayName: z.ZodString;
    model: z.ZodString;
    displayName: z.ZodString;
    description: z.ZodOptional<z.ZodString>;
} & {
    /** Null for a service Nessie cannot place; such a model fits only Anywhere. */
    hostingRegion: z.ZodNullable<z.ZodEnum<["eu", "us", "cn"]>>;
}, "strip", z.ZodTypeAny, {
    provider: string;
    model: string;
    providerDisplayName: string;
    displayName: string;
    hostingRegion: "eu" | "us" | "cn" | null;
    description?: string | undefined;
}, {
    provider: string;
    model: string;
    providerDisplayName: string;
    displayName: string;
    hostingRegion: "eu" | "us" | "cn" | null;
    description?: string | undefined;
}>;
export type ModelTierPlanChoice = z.infer<typeof ModelTierPlanChoiceSchema>;
/** `GET` / `PUT /api/inference/tier-plan` — instance operator only. */
export declare const ModelTierPlanSettingsSchema: z.ZodObject<{
    /** The plan in force: the saved one, else the built-in. */
    value: z.ZodObject<{
        ladders: z.ZodObject<{
            global: z.ZodArray<z.ZodObject<{
                tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
                /** The model service's id (Ledger's), never a credential or an endpoint. */
                provider: z.ZodString;
                model: z.ZodString;
                /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
                effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
                /**
                 * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
                 * See `agent-thinking.ts`.
                 */
                deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
            }, "strip", z.ZodTypeAny, {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }, {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }>, "many">;
            us: z.ZodArray<z.ZodObject<{
                tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
                /** The model service's id (Ledger's), never a credential or an endpoint. */
                provider: z.ZodString;
                model: z.ZodString;
                /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
                effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
                /**
                 * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
                 * See `agent-thinking.ts`.
                 */
                deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
            }, "strip", z.ZodTypeAny, {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }, {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }>, "many">;
            eu: z.ZodArray<z.ZodObject<{
                tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
                /** The model service's id (Ledger's), never a credential or an endpoint. */
                provider: z.ZodString;
                model: z.ZodString;
                /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
                effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
                /**
                 * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
                 * See `agent-thinking.ts`.
                 */
                deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
            }, "strip", z.ZodTypeAny, {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }, {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }>, "many">;
        }, "strip", z.ZodTypeAny, {
            eu: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            us: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            global: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
        }, {
            eu: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            us: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            global: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
        }>;
        referenceCredits: z.ZodNumber;
        creditsPerUsd: z.ZodNullable<z.ZodNumber>;
    }, "strip", z.ZodTypeAny, {
        referenceCredits: number;
        creditsPerUsd: number | null;
        ladders: {
            eu: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            us: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            global: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
        };
    }, {
        referenceCredits: number;
        creditsPerUsd: number | null;
        ladders: {
            eu: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            us: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            global: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
        };
    }>;
    /** False while the built-in plan is in force. */
    saved: z.ZodBoolean;
    /** Each residency's tiers as people are offered them now, at today's prices. */
    preview: z.ZodObject<{
        global: z.ZodArray<z.ZodObject<{
            tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
            /** The model service's id (Ledger's), never a credential or an endpoint. */
            provider: z.ZodString;
            model: z.ZodString;
            /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
            effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
            /**
             * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
             * See `agent-thinking.ts`.
             */
            deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
        } & {
            displayName: z.ZodString;
            providerDisplayName: z.ZodString;
            /** Computed from today's published price; null when it cannot be said. */
            estimate: z.ZodNullable<z.ZodObject<{
                replies: z.ZodNullable<z.ZodNumber>;
                tasks: z.ZodNullable<z.ZodNumber>;
            }, "strip", z.ZodTypeAny, {
                replies: number | null;
                tasks: number | null;
            }, {
                replies: number | null;
                tasks: number | null;
            }>>;
        }, "strip", z.ZodTypeAny, {
            provider: string;
            model: string;
            providerDisplayName: string;
            displayName: string;
            estimate: {
                replies: number | null;
                tasks: number | null;
            } | null;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }, {
            provider: string;
            model: string;
            providerDisplayName: string;
            displayName: string;
            estimate: {
                replies: number | null;
                tasks: number | null;
            } | null;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }>, "many">;
        us: z.ZodArray<z.ZodObject<{
            tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
            /** The model service's id (Ledger's), never a credential or an endpoint. */
            provider: z.ZodString;
            model: z.ZodString;
            /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
            effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
            /**
             * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
             * See `agent-thinking.ts`.
             */
            deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
        } & {
            displayName: z.ZodString;
            providerDisplayName: z.ZodString;
            /** Computed from today's published price; null when it cannot be said. */
            estimate: z.ZodNullable<z.ZodObject<{
                replies: z.ZodNullable<z.ZodNumber>;
                tasks: z.ZodNullable<z.ZodNumber>;
            }, "strip", z.ZodTypeAny, {
                replies: number | null;
                tasks: number | null;
            }, {
                replies: number | null;
                tasks: number | null;
            }>>;
        }, "strip", z.ZodTypeAny, {
            provider: string;
            model: string;
            providerDisplayName: string;
            displayName: string;
            estimate: {
                replies: number | null;
                tasks: number | null;
            } | null;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }, {
            provider: string;
            model: string;
            providerDisplayName: string;
            displayName: string;
            estimate: {
                replies: number | null;
                tasks: number | null;
            } | null;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }>, "many">;
        eu: z.ZodArray<z.ZodObject<{
            tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
            /** The model service's id (Ledger's), never a credential or an endpoint. */
            provider: z.ZodString;
            model: z.ZodString;
            /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
            effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
            /**
             * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
             * See `agent-thinking.ts`.
             */
            deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
        } & {
            displayName: z.ZodString;
            providerDisplayName: z.ZodString;
            /** Computed from today's published price; null when it cannot be said. */
            estimate: z.ZodNullable<z.ZodObject<{
                replies: z.ZodNullable<z.ZodNumber>;
                tasks: z.ZodNullable<z.ZodNumber>;
            }, "strip", z.ZodTypeAny, {
                replies: number | null;
                tasks: number | null;
            }, {
                replies: number | null;
                tasks: number | null;
            }>>;
        }, "strip", z.ZodTypeAny, {
            provider: string;
            model: string;
            providerDisplayName: string;
            displayName: string;
            estimate: {
                replies: number | null;
                tasks: number | null;
            } | null;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }, {
            provider: string;
            model: string;
            providerDisplayName: string;
            displayName: string;
            estimate: {
                replies: number | null;
                tasks: number | null;
            } | null;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }>, "many">;
    }, "strip", z.ZodTypeAny, {
        eu: {
            provider: string;
            model: string;
            providerDisplayName: string;
            displayName: string;
            estimate: {
                replies: number | null;
                tasks: number | null;
            } | null;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
        us: {
            provider: string;
            model: string;
            providerDisplayName: string;
            displayName: string;
            estimate: {
                replies: number | null;
                tasks: number | null;
            } | null;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
        global: {
            provider: string;
            model: string;
            providerDisplayName: string;
            displayName: string;
            estimate: {
                replies: number | null;
                tasks: number | null;
            } | null;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
    }, {
        eu: {
            provider: string;
            model: string;
            providerDisplayName: string;
            displayName: string;
            estimate: {
                replies: number | null;
                tasks: number | null;
            } | null;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
        us: {
            provider: string;
            model: string;
            providerDisplayName: string;
            displayName: string;
            estimate: {
                replies: number | null;
                tasks: number | null;
            } | null;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
        global: {
            provider: string;
            model: string;
            providerDisplayName: string;
            displayName: string;
            estimate: {
                replies: number | null;
                tasks: number | null;
            } | null;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
    }>;
    /**
     * The deployment's configured model, which a residency with no ladder runs
     * on when its host is admitted there. Null when none is configured.
     */
    deploymentDefault: z.ZodNullable<z.ZodObject<{
        provider: z.ZodString;
        model: z.ZodString;
        hostingRegion: z.ZodNullable<z.ZodEnum<["eu", "us", "cn"]>>;
    }, "strip", z.ZodTypeAny, {
        provider: string;
        model: string;
        hostingRegion: "eu" | "us" | "cn" | null;
    }, {
        provider: string;
        model: string;
        hostingRegion: "eu" | "us" | "cn" | null;
    }>>;
    /** Every live model, unfiltered by any organisation; null when unreadable. */
    choices: z.ZodNullable<z.ZodArray<z.ZodObject<{
        provider: z.ZodString;
        providerDisplayName: z.ZodString;
        model: z.ZodString;
        displayName: z.ZodString;
        description: z.ZodOptional<z.ZodString>;
    } & {
        /** Null for a service Nessie cannot place; such a model fits only Anywhere. */
        hostingRegion: z.ZodNullable<z.ZodEnum<["eu", "us", "cn"]>>;
    }, "strip", z.ZodTypeAny, {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        hostingRegion: "eu" | "us" | "cn" | null;
        description?: string | undefined;
    }, {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        hostingRegion: "eu" | "us" | "cn" | null;
        description?: string | undefined;
    }>, "many">>;
    catalogueError: z.ZodNullable<z.ZodObject<{
        code: z.ZodString;
        message: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        code: string;
        message: string;
    }, {
        code: string;
        message: string;
    }>>;
}, "strip", z.ZodTypeAny, {
    value: {
        referenceCredits: number;
        creditsPerUsd: number | null;
        ladders: {
            eu: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            us: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            global: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
        };
    };
    choices: {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        hostingRegion: "eu" | "us" | "cn" | null;
        description?: string | undefined;
    }[] | null;
    catalogueError: {
        code: string;
        message: string;
    } | null;
    preview: {
        eu: {
            provider: string;
            model: string;
            providerDisplayName: string;
            displayName: string;
            estimate: {
                replies: number | null;
                tasks: number | null;
            } | null;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
        us: {
            provider: string;
            model: string;
            providerDisplayName: string;
            displayName: string;
            estimate: {
                replies: number | null;
                tasks: number | null;
            } | null;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
        global: {
            provider: string;
            model: string;
            providerDisplayName: string;
            displayName: string;
            estimate: {
                replies: number | null;
                tasks: number | null;
            } | null;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
    };
    saved: boolean;
    deploymentDefault: {
        provider: string;
        model: string;
        hostingRegion: "eu" | "us" | "cn" | null;
    } | null;
}, {
    value: {
        referenceCredits: number;
        creditsPerUsd: number | null;
        ladders: {
            eu: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            us: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            global: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
        };
    };
    choices: {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        hostingRegion: "eu" | "us" | "cn" | null;
        description?: string | undefined;
    }[] | null;
    catalogueError: {
        code: string;
        message: string;
    } | null;
    preview: {
        eu: {
            provider: string;
            model: string;
            providerDisplayName: string;
            displayName: string;
            estimate: {
                replies: number | null;
                tasks: number | null;
            } | null;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
        us: {
            provider: string;
            model: string;
            providerDisplayName: string;
            displayName: string;
            estimate: {
                replies: number | null;
                tasks: number | null;
            } | null;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
        global: {
            provider: string;
            model: string;
            providerDisplayName: string;
            displayName: string;
            estimate: {
                replies: number | null;
                tasks: number | null;
            } | null;
            tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
            effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
            deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
        }[];
    };
    saved: boolean;
    deploymentDefault: {
        provider: string;
        model: string;
        hostingRegion: "eu" | "us" | "cn" | null;
    } | null;
}>;
export type ModelTierPlanSettings = z.infer<typeof ModelTierPlanSettingsSchema>;
export declare const WriteModelTierPlanBodySchema: z.ZodObject<{
    /** null removes the saved plan, which puts the built-in one back in force. */
    value: z.ZodNullable<z.ZodObject<{
        ladders: z.ZodObject<{
            global: z.ZodArray<z.ZodObject<{
                tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
                /** The model service's id (Ledger's), never a credential or an endpoint. */
                provider: z.ZodString;
                model: z.ZodString;
                /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
                effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
                /**
                 * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
                 * See `agent-thinking.ts`.
                 */
                deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
            }, "strip", z.ZodTypeAny, {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }, {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }>, "many">;
            us: z.ZodArray<z.ZodObject<{
                tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
                /** The model service's id (Ledger's), never a credential or an endpoint. */
                provider: z.ZodString;
                model: z.ZodString;
                /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
                effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
                /**
                 * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
                 * See `agent-thinking.ts`.
                 */
                deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
            }, "strip", z.ZodTypeAny, {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }, {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }>, "many">;
            eu: z.ZodArray<z.ZodObject<{
                tier: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
                /** The model service's id (Ledger's), never a credential or an endpoint. */
                provider: z.ZodString;
                model: z.ZodString;
                /** The reasoning effort a run on this tier asks the model for: its Standard thinking. */
                effort: z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>;
                /**
                 * Deep thinking on this tier, above `effort`; absent when Deep is not offered.
                 * See `agent-thinking.ts`.
                 */
                deepEffort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
            }, "strip", z.ZodTypeAny, {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }, {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }>, "many">;
        }, "strip", z.ZodTypeAny, {
            eu: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            us: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            global: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
        }, {
            eu: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            us: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            global: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
        }>;
        referenceCredits: z.ZodNumber;
        creditsPerUsd: z.ZodNullable<z.ZodNumber>;
    }, "strip", z.ZodTypeAny, {
        referenceCredits: number;
        creditsPerUsd: number | null;
        ladders: {
            eu: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            us: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            global: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
        };
    }, {
        referenceCredits: number;
        creditsPerUsd: number | null;
        ladders: {
            eu: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            us: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            global: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
        };
    }>>;
}, "strip", z.ZodTypeAny, {
    value: {
        referenceCredits: number;
        creditsPerUsd: number | null;
        ladders: {
            eu: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            us: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            global: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
        };
    } | null;
}, {
    value: {
        referenceCredits: number;
        creditsPerUsd: number | null;
        ladders: {
            eu: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            us: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
            global: {
                provider: string;
                model: string;
                tier: "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
                effort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
                deepEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
            }[];
        };
    } | null;
}>;
export type WriteModelTierPlanBody = z.infer<typeof WriteModelTierPlanBodySchema>;
export declare const AGENT_MODEL_TIER_ERROR_CODES: {
    /** An organisation-paid model was named directly; only a tier may be chosen. */
    readonly TIER_REQUIRED: "AGENT_MODEL_TIER_REQUIRED";
    /** The tier is not offered under the agent's team's residency. */
    readonly TIER_UNAVAILABLE: "AGENT_MODEL_TIER_UNAVAILABLE";
    /** A run could not start: its team's residency has no model on this installation. */
    readonly RESIDENCY_HAS_NO_MODEL: "MODEL_RESIDENCY_HAS_NO_MODEL";
    /** The tier is open to admins only, and the person choosing is not one. */
    readonly TIER_ADMINS_ONLY: "AGENT_MODEL_TIER_ADMINS_ONLY";
    /** The Thinking option is not offered on the agent's tier. */
    readonly THINKING_UNAVAILABLE: "AGENT_THINKING_UNAVAILABLE";
};
