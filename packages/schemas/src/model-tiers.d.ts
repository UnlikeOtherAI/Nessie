import { z } from 'zod';
/**
 * Simple model choices: an organisation or a team names up to five
 * plain-language levels — cheapest to most capable — and maps each to one
 * Ledger model, so a person picks "Standard" instead of reading provider model
 * names.
 *
 * Presentation, not authorization. The levels decide what the agent model
 * picker offers and how a model is named to people; availability on
 * `/admin/models` stays the only authorization, and an agent already on a model
 * that is not one of the choices keeps it.
 *
 * Plan: docs/plans/2026-09-28-simple-model-choices.md. Rule:
 * docs/standards/inference-model-availability.md → "Simple model choices".
 * The installation's defaults, the always-resolved ladder and the credit
 * estimates Simple agent setup shows, computed from today's published prices:
 * docs/plans/2026-10-05-agent-setup-modes.md.
 */
/** Fixed levels, so the 1–5 cost cue stays meaningful and the default names translatable. */
export declare const MODEL_TIER_LEVELS: readonly [1, 2, 3, 4, 5];
export type ModelTierLevel = (typeof MODEL_TIER_LEVELS)[number];
/** The one `ScopedSetting` key (organisation → team; there is no personal level). */
export declare const MODEL_TIERS_SETTING_KEY = "inference.modelTiers";
export declare const ModelTierSchema: z.ZodObject<{
    level: z.ZodNumber;
    /** A custom name; null means the level's default (translated by the admin). */
    label: z.ZodNullable<z.ZodString>;
    provider: z.ZodString;
    model: z.ZodString;
}, "strip", z.ZodTypeAny, {
    provider: string;
    label: string | null;
    model: string;
    level: number;
}, {
    provider: string;
    label: string | null;
    model: string;
    level: number;
}>;
export type ModelTier = z.infer<typeof ModelTierSchema>;
/**
 * The stored value. Levels and pairs are unique and an enabled value needs at
 * least one tier — checked by `findModelTiersStructureProblem` on the write,
 * not here, so each refusal carries its own code instead of a generic
 * validation error.
 */
export declare const ModelTiersValueSchema: z.ZodObject<{
    enabled: z.ZodBoolean;
    tiers: z.ZodArray<z.ZodObject<{
        level: z.ZodNumber;
        /** A custom name; null means the level's default (translated by the admin). */
        label: z.ZodNullable<z.ZodString>;
        provider: z.ZodString;
        model: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        provider: string;
        label: string | null;
        model: string;
        level: number;
    }, {
        provider: string;
        label: string | null;
        model: string;
        level: number;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    enabled: boolean;
    tiers: {
        provider: string;
        label: string | null;
        model: string;
        level: number;
    }[];
}, {
    enabled: boolean;
    tiers: {
        provider: string;
        label: string | null;
        model: string;
        level: number;
    }[];
}>;
export type ModelTiersValue = z.infer<typeof ModelTiersValueSchema>;
/**
 * What a reference amount of credits buys on one model, worked out when it is
 * asked for: so many typical replies, so many longer tasks. Nobody types
 * these. The server computes them from the price the model service publishes
 * for the model today, so they move when prices do
 * (`estimateModelTierYield`). A figure is null when it cannot be said — no
 * published price, or less than one.
 *
 * It is a display estimate and nothing else: never a charge, a limit or a
 * statement line. Those stay UOA's (docs/standards/customer-billing.md).
 */
export declare const ModelTierEstimateSchema: z.ZodObject<{
    replies: z.ZodNullable<z.ZodNumber>;
    tasks: z.ZodNullable<z.ZodNumber>;
}, "strip", z.ZodTypeAny, {
    replies: number | null;
    tasks: number | null;
}, {
    replies: number | null;
    tasks: number | null;
}>;
export type ModelTierEstimate = z.infer<typeof ModelTierEstimateSchema>;
/** The amount of credits an estimate is stated for unless the operator names another. */
export declare const MODEL_TIER_REFERENCE_CREDITS_DEFAULT = 1000;
export declare const MODEL_TIER_REFERENCE_CREDITS_MIN = 100;
export declare const MODEL_TIER_REFERENCE_CREDITS_MAX = 10000000;
/**
 * How many credits one US dollar of model cost consumes on this installation:
 * UOA's fixed 1,000 credits to the dollar times the tariff's markup, so 1,300
 * at the default 30%. The operator states it once on the setup page; it is a
 * commercial term, which changes rarely, where prices change all the time.
 */
export declare const MODEL_TIER_CREDITS_PER_USD_MIN = 1;
export declare const MODEL_TIER_CREDITS_PER_USD_MAX = 1000000;
/**
 * What "a typical reply" and "a longer task" mean in tokens. Fixed, so the
 * levels compare like for like: a reply is one turn with its instructions,
 * tools and recent history; a longer task is a piece of multi-step work —
 * research and a written result — of some twenty turns.
 */
export declare const MODEL_TIER_REFERENCE_WORKLOADS: {
    readonly reply: {
        readonly inputTokens: 8000;
        readonly outputTokens: 600;
    };
    readonly task: {
        readonly inputTokens: 200000;
        readonly outputTokens: 10000;
    };
};
/** A level as a person choosing one sees it: the level, and what credits buy on it. */
export declare const EffectiveModelTierSchema: z.ZodObject<{
    level: z.ZodNumber;
    /** A custom name; null means the level's default (translated by the admin). */
    label: z.ZodNullable<z.ZodString>;
    provider: z.ZodString;
    model: z.ZodString;
} & {
    /** Computed from today's published price; null when the price is unknown. */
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
    label: string | null;
    model: string;
    level: number;
    estimate: {
        replies: number | null;
        tasks: number | null;
    } | null;
}, {
    provider: string;
    label: string | null;
    model: string;
    level: number;
    estimate: {
        replies: number | null;
        tasks: number | null;
    } | null;
}>;
export type EffectiveModelTier = z.infer<typeof EffectiveModelTierSchema>;
/**
 * What a person picking a model gets.
 *
 * `enabled` and `tiers` are the model picker's: `tiers` is empty when simple
 * choices are off, and sorted by level. `ladder` is the levels in force
 * whether or not the picker is restricted to them — installation, then
 * organisation, then team — which is what Simple agent setup offers, each
 * with its estimate at today's prices whichever scope chose its model. It is
 * empty only when no scope has set a level. `referenceCredits` is the amount
 * every estimate on the ladder is stated for, null when the ladder carries
 * none. Both default, so an answer from before they existed still parses.
 */
export declare const EffectiveModelTiersSchema: z.ZodObject<{
    enabled: z.ZodBoolean;
    tiers: z.ZodArray<z.ZodObject<{
        level: z.ZodNumber;
        /** A custom name; null means the level's default (translated by the admin). */
        label: z.ZodNullable<z.ZodString>;
        provider: z.ZodString;
        model: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        provider: string;
        label: string | null;
        model: string;
        level: number;
    }, {
        provider: string;
        label: string | null;
        model: string;
        level: number;
    }>, "many">;
    ladder: z.ZodDefault<z.ZodArray<z.ZodObject<{
        level: z.ZodNumber;
        /** A custom name; null means the level's default (translated by the admin). */
        label: z.ZodNullable<z.ZodString>;
        provider: z.ZodString;
        model: z.ZodString;
    } & {
        /** Computed from today's published price; null when the price is unknown. */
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
        label: string | null;
        model: string;
        level: number;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
    }, {
        provider: string;
        label: string | null;
        model: string;
        level: number;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
    }>, "many">>;
    referenceCredits: z.ZodDefault<z.ZodNullable<z.ZodNumber>>;
}, "strip", z.ZodTypeAny, {
    enabled: boolean;
    tiers: {
        provider: string;
        label: string | null;
        model: string;
        level: number;
    }[];
    ladder: {
        provider: string;
        label: string | null;
        model: string;
        level: number;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
    }[];
    referenceCredits: number | null;
}, {
    enabled: boolean;
    tiers: {
        provider: string;
        label: string | null;
        model: string;
        level: number;
    }[];
    ladder?: {
        provider: string;
        label: string | null;
        model: string;
        level: number;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
    }[] | undefined;
    referenceCredits?: number | null | undefined;
}>;
export type EffectiveModelTiers = z.infer<typeof EffectiveModelTiersSchema>;
/** A live Ledger pair an administrator may map a level to. */
export declare const ModelTierChoiceSchema: z.ZodObject<{
    provider: z.ZodString;
    providerDisplayName: z.ZodString;
    model: z.ZodString;
    displayName: z.ZodString;
    description: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    provider: string;
    model: string;
    providerDisplayName: string;
    displayName: string;
    description?: string | undefined;
}, {
    provider: string;
    model: string;
    providerDisplayName: string;
    displayName: string;
    description?: string | undefined;
}>;
export type ModelTierChoice = z.infer<typeof ModelTierChoiceSchema>;
export declare const ModelTierScopeSchema: z.ZodEnum<["organization", "team"]>;
export type ModelTierScope = z.infer<typeof ModelTierScopeSchema>;
/**
 * Where a ladder in force can come from. The installation is the cascade's
 * root — its operator's defaults for every organisation — and is written
 * through its own route, so it is a source but never a `scope` of the
 * organisation-and-team settings route.
 */
export declare const ModelTierSourceScopeSchema: z.ZodEnum<["installation", "organization", "team"]>;
export type ModelTierSourceScope = z.infer<typeof ModelTierSourceScopeSchema>;
export declare const ModelTiersSettingsSchema: z.ZodObject<{
    scope: z.ZodEnum<["organization", "team"]>;
    teamId: z.ZodNullable<z.ZodString>;
    /** This level's own row; value null means this level inherits. */
    own: z.ZodObject<{
        value: z.ZodNullable<z.ZodObject<{
            enabled: z.ZodBoolean;
            tiers: z.ZodArray<z.ZodObject<{
                level: z.ZodNumber;
                /** A custom name; null means the level's default (translated by the admin). */
                label: z.ZodNullable<z.ZodString>;
                provider: z.ZodString;
                model: z.ZodString;
            }, "strip", z.ZodTypeAny, {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }, {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }>, "many">;
        }, "strip", z.ZodTypeAny, {
            enabled: boolean;
            tiers: {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }[];
        }, {
            enabled: boolean;
            tiers: {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }[];
        }>>;
        locked: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        value: {
            enabled: boolean;
            tiers: {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }[];
        } | null;
        locked: boolean;
    }, {
        value: {
            enabled: boolean;
            tiers: {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }[];
        } | null;
        locked: boolean;
    }>;
    /** What is in force at this level and where it came from. */
    resolved: z.ZodObject<{
        value: z.ZodNullable<z.ZodObject<{
            enabled: z.ZodBoolean;
            tiers: z.ZodArray<z.ZodObject<{
                level: z.ZodNumber;
                /** A custom name; null means the level's default (translated by the admin). */
                label: z.ZodNullable<z.ZodString>;
                provider: z.ZodString;
                model: z.ZodString;
            }, "strip", z.ZodTypeAny, {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }, {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }>, "many">;
        }, "strip", z.ZodTypeAny, {
            enabled: boolean;
            tiers: {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }[];
        }, {
            enabled: boolean;
            tiers: {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }[];
        }>>;
        setAtScope: z.ZodNullable<z.ZodEnum<["installation", "organization", "team"]>>;
        lockedAtScope: z.ZodNullable<z.ZodEnum<["installation", "organization", "team"]>>;
    }, "strip", z.ZodTypeAny, {
        value: {
            enabled: boolean;
            tiers: {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }[];
        } | null;
        setAtScope: "team" | "organization" | "installation" | null;
        lockedAtScope: "team" | "organization" | "installation" | null;
    }, {
        value: {
            enabled: boolean;
            tiers: {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }[];
        } | null;
        setAtScope: "team" | "organization" | "installation" | null;
        lockedAtScope: "team" | "organization" | "installation" | null;
    }>;
    /**
     * What this level would use with no row of its own: the nearest level above
     * that set one. It is what "use the organisation's" or "use the
     * installation's defaults" shows before it is chosen. Null value when
     * nothing above has set a ladder; absent from an answer that predates it.
     */
    above: z.ZodDefault<z.ZodObject<{
        value: z.ZodNullable<z.ZodObject<{
            enabled: z.ZodBoolean;
            tiers: z.ZodArray<z.ZodObject<{
                level: z.ZodNumber;
                /** A custom name; null means the level's default (translated by the admin). */
                label: z.ZodNullable<z.ZodString>;
                provider: z.ZodString;
                model: z.ZodString;
            }, "strip", z.ZodTypeAny, {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }, {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }>, "many">;
        }, "strip", z.ZodTypeAny, {
            enabled: boolean;
            tiers: {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }[];
        }, {
            enabled: boolean;
            tiers: {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }[];
        }>>;
        setAtScope: z.ZodNullable<z.ZodEnum<["installation", "organization", "team"]>>;
    }, "strip", z.ZodTypeAny, {
        value: {
            enabled: boolean;
            tiers: {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }[];
        } | null;
        setAtScope: "team" | "organization" | "installation" | null;
    }, {
        value: {
            enabled: boolean;
            tiers: {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }[];
        } | null;
        setAtScope: "team" | "organization" | "installation" | null;
    }>>;
    /** Live Ledger pairs selectable at this scope; null when unreadable. */
    choices: z.ZodNullable<z.ZodArray<z.ZodObject<{
        provider: z.ZodString;
        providerDisplayName: z.ZodString;
        model: z.ZodString;
        displayName: z.ZodString;
        description: z.ZodOptional<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        description?: string | undefined;
    }, {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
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
    teamId: string | null;
    scope: "team" | "organization";
    own: {
        value: {
            enabled: boolean;
            tiers: {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }[];
        } | null;
        locked: boolean;
    };
    resolved: {
        value: {
            enabled: boolean;
            tiers: {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }[];
        } | null;
        setAtScope: "team" | "organization" | "installation" | null;
        lockedAtScope: "team" | "organization" | "installation" | null;
    };
    above: {
        value: {
            enabled: boolean;
            tiers: {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }[];
        } | null;
        setAtScope: "team" | "organization" | "installation" | null;
    };
    choices: {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        description?: string | undefined;
    }[] | null;
    catalogueError: {
        code: string;
        message: string;
    } | null;
}, {
    teamId: string | null;
    scope: "team" | "organization";
    own: {
        value: {
            enabled: boolean;
            tiers: {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }[];
        } | null;
        locked: boolean;
    };
    resolved: {
        value: {
            enabled: boolean;
            tiers: {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }[];
        } | null;
        setAtScope: "team" | "organization" | "installation" | null;
        lockedAtScope: "team" | "organization" | "installation" | null;
    };
    choices: {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        description?: string | undefined;
    }[] | null;
    catalogueError: {
        code: string;
        message: string;
    } | null;
    above?: {
        value: {
            enabled: boolean;
            tiers: {
                provider: string;
                label: string | null;
                model: string;
                level: number;
            }[];
        } | null;
        setAtScope: "team" | "organization" | "installation" | null;
    } | undefined;
}>;
export type ModelTiersSettings = z.infer<typeof ModelTiersSettingsSchema>;
export declare const WriteModelTiersSettingsBodySchema: z.ZodObject<{
    scope: z.ZodEnum<["organization", "team"]>;
    teamId: z.ZodOptional<z.ZodString>;
    /**
     * null clears this level: a team then uses the organisation's choices, and
     * an organisation the installation's defaults.
     */
    value: z.ZodNullable<z.ZodObject<{
        enabled: z.ZodBoolean;
        tiers: z.ZodArray<z.ZodObject<{
            level: z.ZodNumber;
            /** A custom name; null means the level's default (translated by the admin). */
            label: z.ZodNullable<z.ZodString>;
            provider: z.ZodString;
            model: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            provider: string;
            label: string | null;
            model: string;
            level: number;
        }, {
            provider: string;
            label: string | null;
            model: string;
            level: number;
        }>, "many">;
    }, "strip", z.ZodTypeAny, {
        enabled: boolean;
        tiers: {
            provider: string;
            label: string | null;
            model: string;
            level: number;
        }[];
    }, {
        enabled: boolean;
        tiers: {
            provider: string;
            label: string | null;
            model: string;
            level: number;
        }[];
    }>>;
    /** Organisation only: teams may not set their own. Ignored at a team. */
    locked: z.ZodOptional<z.ZodBoolean>;
}, "strip", z.ZodTypeAny, {
    value: {
        enabled: boolean;
        tiers: {
            provider: string;
            label: string | null;
            model: string;
            level: number;
        }[];
    } | null;
    scope: "team" | "organization";
    teamId?: string | undefined;
    locked?: boolean | undefined;
}, {
    value: {
        enabled: boolean;
        tiers: {
            provider: string;
            label: string | null;
            model: string;
            level: number;
        }[];
    } | null;
    scope: "team" | "organization";
    teamId?: string | undefined;
    locked?: boolean | undefined;
}>;
export type WriteModelTiersSettingsBody = z.infer<typeof WriteModelTiersSettingsBodySchema>;
/**
 * The installation's setup: the default levels every organisation starts
 * from, and the two things an estimate needs that no price list carries —
 * the amount of credits to state it for, and how many credits a dollar of
 * model cost consumes here. Set by the instance operator on Advanced ›
 * Default model levels. It holds no price and no estimate.
 */
export declare const InstallationModelTiersValueSchema: z.ZodObject<{
    /** The default for "the model picker offers only the levels". */
    enabled: z.ZodBoolean;
    tiers: z.ZodArray<z.ZodObject<{
        level: z.ZodNumber;
        /** A custom name; null means the level's default (translated by the admin). */
        label: z.ZodNullable<z.ZodString>;
        provider: z.ZodString;
        model: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        provider: string;
        label: string | null;
        model: string;
        level: number;
    }, {
        provider: string;
        label: string | null;
        model: string;
        level: number;
    }>, "many">;
    referenceCredits: z.ZodNumber;
    /**
     * Credits consumed per US dollar of model cost; null on an installation
     * that does not charge credits, which then shows no estimates anywhere.
     */
    creditsPerUsd: z.ZodNullable<z.ZodNumber>;
}, "strip", z.ZodTypeAny, {
    enabled: boolean;
    tiers: {
        provider: string;
        label: string | null;
        model: string;
        level: number;
    }[];
    referenceCredits: number;
    creditsPerUsd: number | null;
}, {
    enabled: boolean;
    tiers: {
        provider: string;
        label: string | null;
        model: string;
        level: number;
    }[];
    referenceCredits: number;
    creditsPerUsd: number | null;
}>;
export type InstallationModelTiersValue = z.infer<typeof InstallationModelTiersValueSchema>;
/** `GET` / `PUT /api/inference/model-tiers/installation` — instance operator only. */
export declare const InstallationModelTiersSettingsSchema: z.ZodObject<{
    /** null until the operator has saved a setup. */
    value: z.ZodNullable<z.ZodObject<{
        /** The default for "the model picker offers only the levels". */
        enabled: z.ZodBoolean;
        tiers: z.ZodArray<z.ZodObject<{
            level: z.ZodNumber;
            /** A custom name; null means the level's default (translated by the admin). */
            label: z.ZodNullable<z.ZodString>;
            provider: z.ZodString;
            model: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            provider: string;
            label: string | null;
            model: string;
            level: number;
        }, {
            provider: string;
            label: string | null;
            model: string;
            level: number;
        }>, "many">;
        referenceCredits: z.ZodNumber;
        /**
         * Credits consumed per US dollar of model cost; null on an installation
         * that does not charge credits, which then shows no estimates anywhere.
         */
        creditsPerUsd: z.ZodNullable<z.ZodNumber>;
    }, "strip", z.ZodTypeAny, {
        enabled: boolean;
        tiers: {
            provider: string;
            label: string | null;
            model: string;
            level: number;
        }[];
        referenceCredits: number;
        creditsPerUsd: number | null;
    }, {
        enabled: boolean;
        tiers: {
            provider: string;
            label: string | null;
            model: string;
            level: number;
        }[];
        referenceCredits: number;
        creditsPerUsd: number | null;
    }>>;
    /** Organisations (and so their teams) may not set their own levels. */
    locked: z.ZodBoolean;
    /**
     * The saved levels with what the saved amount of credits buys on each at
     * today's prices — what people are being shown now. Empty until saved.
     */
    preview: z.ZodArray<z.ZodObject<{
        level: z.ZodNumber;
        /** A custom name; null means the level's default (translated by the admin). */
        label: z.ZodNullable<z.ZodString>;
        provider: z.ZodString;
        model: z.ZodString;
    } & {
        /** Computed from today's published price; null when the price is unknown. */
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
        label: string | null;
        model: string;
        level: number;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
    }, {
        provider: string;
        label: string | null;
        model: string;
        level: number;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
    }>, "many">;
    /** Every live Ledger pair, unfiltered by any organisation; null when unreadable. */
    choices: z.ZodNullable<z.ZodArray<z.ZodObject<{
        provider: z.ZodString;
        providerDisplayName: z.ZodString;
        model: z.ZodString;
        displayName: z.ZodString;
        description: z.ZodOptional<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        description?: string | undefined;
    }, {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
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
        enabled: boolean;
        tiers: {
            provider: string;
            label: string | null;
            model: string;
            level: number;
        }[];
        referenceCredits: number;
        creditsPerUsd: number | null;
    } | null;
    locked: boolean;
    choices: {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        description?: string | undefined;
    }[] | null;
    catalogueError: {
        code: string;
        message: string;
    } | null;
    preview: {
        provider: string;
        label: string | null;
        model: string;
        level: number;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
    }[];
}, {
    value: {
        enabled: boolean;
        tiers: {
            provider: string;
            label: string | null;
            model: string;
            level: number;
        }[];
        referenceCredits: number;
        creditsPerUsd: number | null;
    } | null;
    locked: boolean;
    choices: {
        provider: string;
        model: string;
        providerDisplayName: string;
        displayName: string;
        description?: string | undefined;
    }[] | null;
    catalogueError: {
        code: string;
        message: string;
    } | null;
    preview: {
        provider: string;
        label: string | null;
        model: string;
        level: number;
        estimate: {
            replies: number | null;
            tasks: number | null;
        } | null;
    }[];
}>;
export type InstallationModelTiersSettings = z.infer<typeof InstallationModelTiersSettingsSchema>;
export declare const WriteInstallationModelTiersBodySchema: z.ZodObject<{
    /** null removes the installation's defaults. */
    value: z.ZodNullable<z.ZodObject<{
        /** The default for "the model picker offers only the levels". */
        enabled: z.ZodBoolean;
        tiers: z.ZodArray<z.ZodObject<{
            level: z.ZodNumber;
            /** A custom name; null means the level's default (translated by the admin). */
            label: z.ZodNullable<z.ZodString>;
            provider: z.ZodString;
            model: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            provider: string;
            label: string | null;
            model: string;
            level: number;
        }, {
            provider: string;
            label: string | null;
            model: string;
            level: number;
        }>, "many">;
        referenceCredits: z.ZodNumber;
        /**
         * Credits consumed per US dollar of model cost; null on an installation
         * that does not charge credits, which then shows no estimates anywhere.
         */
        creditsPerUsd: z.ZodNullable<z.ZodNumber>;
    }, "strip", z.ZodTypeAny, {
        enabled: boolean;
        tiers: {
            provider: string;
            label: string | null;
            model: string;
            level: number;
        }[];
        referenceCredits: number;
        creditsPerUsd: number | null;
    }, {
        enabled: boolean;
        tiers: {
            provider: string;
            label: string | null;
            model: string;
            level: number;
        }[];
        referenceCredits: number;
        creditsPerUsd: number | null;
    }>>;
    locked: z.ZodOptional<z.ZodBoolean>;
}, "strip", z.ZodTypeAny, {
    value: {
        enabled: boolean;
        tiers: {
            provider: string;
            label: string | null;
            model: string;
            level: number;
        }[];
        referenceCredits: number;
        creditsPerUsd: number | null;
    } | null;
    locked?: boolean | undefined;
}, {
    value: {
        enabled: boolean;
        tiers: {
            provider: string;
            label: string | null;
            model: string;
            level: number;
        }[];
        referenceCredits: number;
        creditsPerUsd: number | null;
    } | null;
    locked?: boolean | undefined;
}>;
export type WriteInstallationModelTiersBody = z.infer<typeof WriteInstallationModelTiersBodySchema>;
export declare const MODEL_TIERS_ERROR_CODES: {
    readonly DUPLICATE_LEVEL: "MODEL_TIERS_DUPLICATE_LEVEL";
    readonly DUPLICATE_MODEL: "MODEL_TIERS_DUPLICATE_MODEL";
    readonly EMPTY: "MODEL_TIERS_EMPTY";
    readonly MODEL_UNAVAILABLE: "MODEL_TIER_MODEL_UNAVAILABLE";
};
export type ModelTiersErrorCode = (typeof MODEL_TIERS_ERROR_CODES)[keyof typeof MODEL_TIERS_ERROR_CODES];
export type ModelTiersProblem = {
    code: ModelTiersErrorCode;
    /** The level the problem is on, when it is one level's. */
    level?: number;
    message: string;
};
/**
 * The rules a ladder obeys on its own, before any catalogue is consulted:
 * each level once, each model once, and at least one level when switched on.
 * Pure, so the admin can say the same thing before it saves that the server
 * says when it refuses.
 */
export declare const findModelTiersStructureProblem: (value: ModelTiersValue) => ModelTiersProblem | null;
/** A ladder with its levels in order, which is how every reader wants it. */
export declare const sortModelTiers: (tiers: readonly ModelTier[]) => ModelTier[];
/** A published token price in US dollars per million tokens; null is unpublished. */
export type ModelTierTokenPrice = {
    inputPerMillion: number | null;
    outputPerMillion: number | null;
};
/**
 * What `referenceCredits` buys on a model priced at `price`, in typical
 * replies and longer tasks ({@link MODEL_TIER_REFERENCE_WORKLOADS}).
 *
 * Null when it cannot honestly be said: no conversion (`creditsPerUsd` null),
 * a price with either rate unpublished, or a model that costs nothing — a
 * free model has no credits-per-reply to divide by.
 */
export declare const estimateModelTierYield: (input: {
    creditsPerUsd: number | null;
    price: ModelTierTokenPrice | null;
    referenceCredits: number;
}) => ModelTierEstimate | null;
