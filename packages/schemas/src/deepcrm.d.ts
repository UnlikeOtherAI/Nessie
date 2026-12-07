import { z } from 'zod';
/**
 * DeepCRM as a source of agent tools (docs/plans/2026-09-28-deepcrm-agent-tools).
 *
 * The tool set is DeepCRM's own `tools/list`, projected; these are the shapes
 * the API, the worker and the admin exchange about it: the group and access
 * class DeepCRM puts on each tool, the team's sync state, the member-safe
 * agent-tools read, the products-list readiness block, and the approval
 * continuation that re-issues a call as the person who decided.
 */
/** The `IntegratedProduct` slug and the catalog entry's name (D12). */
export declare const DEEP_CRM_PRODUCT_SLUG = "deep-crm";
/**
 * A DeepCRM tool group, from `_meta["live.deepcrm/group"]`. The id is stable
 * across label changes; the picker orders groups by `order`, labels them by
 * `label`, and Nessie never holds a group table of its own.
 */
export declare const DeepCrmToolGroupSchema: z.ZodObject<{
    id: z.ZodString;
    label: z.ZodString;
    order: z.ZodNumber;
}, "strict", z.ZodTypeAny, {
    label: string;
    id: string;
    order: number;
}, {
    label: string;
    id: string;
    order: number;
}>;
export type DeepCrmToolGroup = z.infer<typeof DeepCrmToolGroupSchema>;
/**
 * `_meta["live.deepcrm/access"]`: `standard` is on by default (deny-mode),
 * `explicit` is off until an owner grants it (allow-mode).
 */
export declare const DeepCrmToolAccessSchema: z.ZodEnum<["standard", "explicit"]>;
export type DeepCrmToolAccess = z.infer<typeof DeepCrmToolAccessSchema>;
/**
 * The class a projected DeepCRM registry row carries at `metadata.deepCrm`.
 * `group: null` means DeepCRM named none (drawn as "Other"); a tool with no
 * or an unreadable access class is `explicit`, never on by default.
 */
export declare const DeepCrmToolClassSchema: z.ZodObject<{
    group: z.ZodNullable<z.ZodObject<{
        id: z.ZodString;
        label: z.ZodString;
        order: z.ZodNumber;
    }, "strict", z.ZodTypeAny, {
        label: string;
        id: string;
        order: number;
    }, {
        label: string;
        id: string;
        order: number;
    }>>;
    access: z.ZodEnum<["standard", "explicit"]>;
}, "strict", z.ZodTypeAny, {
    group: {
        label: string;
        id: string;
        order: number;
    } | null;
    access: "standard" | "explicit";
}, {
    group: {
        label: string;
        id: string;
        order: number;
    } | null;
    access: "standard" | "explicit";
}>;
export type DeepCrmToolClass = z.infer<typeof DeepCrmToolClassSchema>;
/** Where a projected registry row keeps its DeepCRM class, beside the descriptor annotations. */
export declare const DEEP_CRM_TOOL_CLASS_METADATA_KEY = "deepCrm";
/**
 * The class a projected row was stored with. A row written before classes
 * were stored reads as its explicit-grant marker says, with no group. Here so
 * every reader of a registry row — the grant writer, the Access tab's read,
 * the Designer's catalogue — reads it one way.
 */
export declare const deepCrmToolClassFromMetadata: (metadata: unknown) => DeepCrmToolClass;
/** Stored guide text is capped at 32 KiB of UTF-8; longer is truncated with a marker. */
export declare const DEEP_CRM_GUIDE_TEXT_MAX_BYTES: number;
/**
 * One guide a sync read from DeepCRM — `crm://help/*`, `crm://templates` or a
 * prompt with `crm_` rewritten to `mcp_crm_` — as `tool_catalog` pages it.
 */
export declare const DeepCrmGuideTextSchema: z.ZodObject<{
    /** `filtering`, `limits`, `templates`, `playbook-qualify-lead`, … */
    id: z.ZodString;
    title: z.ZodString;
    text: z.ZodEffects<z.ZodString, string, string>;
    etag: z.ZodNullable<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    id: string;
    text: string;
    title: string;
    etag: string | null;
}, {
    id: string;
    text: string;
    title: string;
    etag: string | null;
}>;
export type DeepCrmGuideText = z.infer<typeof DeepCrmGuideTextSchema>;
export declare const DeepCrmSyncHealthSchema: z.ZodEnum<["ok", "needs_reauthorization", "unavailable"]>;
export type DeepCrmSyncHealth = z.infer<typeof DeepCrmSyncHealthSchema>;
/**
 * The reasons a sync records today. The stored field stays a string so a new
 * reason is a writer's change, not a contract change; readers must still
 * draw an unknown one.
 */
export declare const DEEP_CRM_SYNC_HEALTH_REASONS: readonly ["uoa_refused", "deepcrm_unreachable", "deployment_fault", "malformed_list", "not_configured"];
export type DeepCrmSyncHealthReason = (typeof DEEP_CRM_SYNC_HEALTH_REASONS)[number];
/**
 * `ProductTeamEnablement.metadata` for `productSlug: 'deep-crm'`: the one
 * switch is the team's CRM authority, and `sync` is who keeps the tool list
 * current and how that went.
 */
export declare const DeepCrmSyncStateSchema: z.ZodObject<{
    authority: z.ZodLiteral<"comms_crm_authority">;
    sync: z.ZodObject<{
        /** The sync identity: who the six-hourly sweep signs as. */
        identity: z.ZodObject<{
            userId: z.ZodString;
            subject: z.ZodString;
            tokenVersion: z.ZodNumber;
            /** UOA ids; equal to the enablement's external ids. */
            organizationId: z.ZodString;
            teamId: z.ZodString;
            capturedAt: z.ZodString;
            /** Exact original setup/sync source; old rows require explicit Sync as me. */
            authorizerOrigin: any;
        }, "strict", z.ZodTypeAny, {
            [x: string]: any;
            userId?: unknown;
            subject?: unknown;
            tokenVersion?: unknown;
            organizationId?: unknown;
            teamId?: unknown;
            capturedAt?: unknown;
            authorizerOrigin?: unknown;
        }, {
            [x: string]: any;
            userId?: unknown;
            subject?: unknown;
            tokenVersion?: unknown;
            organizationId?: unknown;
            teamId?: unknown;
            capturedAt?: unknown;
            authorizerOrigin?: unknown;
        }>;
        toolListEtag: z.ZodNullable<z.ZodString>;
        lastSyncedAt: z.ZodNullable<z.ZodString>;
        lastAttemptAt: z.ZodNullable<z.ZodString>;
        health: z.ZodEnum<["ok", "needs_reauthorization", "unavailable"]>;
        healthReason: z.ZodNullable<z.ZodString>;
        /** Bumps on every health transition; the owners' alert is keyed on it. */
        healthRevision: z.ZodNumber;
        counts: z.ZodObject<{
            tools: z.ZodNumber;
            explicit: z.ZodNumber;
            groups: z.ZodNumber;
        }, "strict", z.ZodTypeAny, {
            tools: number;
            explicit: number;
            groups: number;
        }, {
            tools: number;
            explicit: number;
            groups: number;
        }>;
        guides: z.ZodArray<z.ZodObject<{
            /** `filtering`, `limits`, `templates`, `playbook-qualify-lead`, … */
            id: z.ZodString;
            title: z.ZodString;
            text: z.ZodEffects<z.ZodString, string, string>;
            etag: z.ZodNullable<z.ZodString>;
        }, "strict", z.ZodTypeAny, {
            id: string;
            text: string;
            title: string;
            etag: string | null;
        }, {
            id: string;
            text: string;
            title: string;
            etag: string | null;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        identity: {
            [x: string]: any;
            userId?: unknown;
            subject?: unknown;
            tokenVersion?: unknown;
            organizationId?: unknown;
            teamId?: unknown;
            capturedAt?: unknown;
            authorizerOrigin?: unknown;
        };
        toolListEtag: string | null;
        lastSyncedAt: string | null;
        lastAttemptAt: string | null;
        health: "ok" | "needs_reauthorization" | "unavailable";
        healthReason: string | null;
        healthRevision: number;
        counts: {
            tools: number;
            explicit: number;
            groups: number;
        };
        guides: {
            id: string;
            text: string;
            title: string;
            etag: string | null;
        }[];
    }, {
        identity: {
            [x: string]: any;
            userId?: unknown;
            subject?: unknown;
            tokenVersion?: unknown;
            organizationId?: unknown;
            teamId?: unknown;
            capturedAt?: unknown;
            authorizerOrigin?: unknown;
        };
        toolListEtag: string | null;
        lastSyncedAt: string | null;
        lastAttemptAt: string | null;
        health: "ok" | "needs_reauthorization" | "unavailable";
        healthReason: string | null;
        healthRevision: number;
        counts: {
            tools: number;
            explicit: number;
            groups: number;
        };
        guides: {
            id: string;
            text: string;
            title: string;
            etag: string | null;
        }[];
    }>;
}, "strict", z.ZodTypeAny, {
    authority: "comms_crm_authority";
    sync: {
        identity: {
            [x: string]: any;
            userId?: unknown;
            subject?: unknown;
            tokenVersion?: unknown;
            organizationId?: unknown;
            teamId?: unknown;
            capturedAt?: unknown;
            authorizerOrigin?: unknown;
        };
        toolListEtag: string | null;
        lastSyncedAt: string | null;
        lastAttemptAt: string | null;
        health: "ok" | "needs_reauthorization" | "unavailable";
        healthReason: string | null;
        healthRevision: number;
        counts: {
            tools: number;
            explicit: number;
            groups: number;
        };
        guides: {
            id: string;
            text: string;
            title: string;
            etag: string | null;
        }[];
    };
}, {
    authority: "comms_crm_authority";
    sync: {
        identity: {
            [x: string]: any;
            userId?: unknown;
            subject?: unknown;
            tokenVersion?: unknown;
            organizationId?: unknown;
            teamId?: unknown;
            capturedAt?: unknown;
            authorizerOrigin?: unknown;
        };
        toolListEtag: string | null;
        lastSyncedAt: string | null;
        lastAttemptAt: string | null;
        health: "ok" | "needs_reauthorization" | "unavailable";
        healthReason: string | null;
        healthRevision: number;
        counts: {
            tools: number;
            explicit: number;
            groups: number;
        };
        guides: {
            id: string;
            text: string;
            title: string;
            etag: string | null;
        }[];
    };
}>;
export type DeepCrmSyncState = z.infer<typeof DeepCrmSyncStateSchema>;
/**
 * `GET /api/integrations/products/deep-crm/agent-tools?agentId=` — member-safe,
 * assembled field by field: no endpoint, credential reference or transport
 * config can appear in it. `enabled` is the worker's verdict for this agent.
 */
export declare const DeepCrmAgentToolsResponseSchema: z.ZodObject<{
    agentId: z.ZodString;
    agentKind: z.ZodEnum<["personal_assistant", "shared"]>;
    /** The caller is an organisation owner or admin: explicit rows may be written. */
    viewerCanGrant: z.ZodBoolean;
    /** The caller may edit the agent: standard rows may be switched. */
    viewerCanEdit: z.ZodBoolean;
    teams: z.ZodArray<z.ZodObject<{
        teamId: z.ZodString;
        teamName: z.ZodNullable<z.ZodString>;
        instanceId: z.ZodString;
        lastSyncedAt: z.ZodNullable<z.ZodString>;
        counts: z.ZodObject<{
            tools: z.ZodNumber;
            enabled: z.ZodNumber;
            explicit: z.ZodNumber;
        }, "strict", z.ZodTypeAny, {
            tools: number;
            enabled: number;
            explicit: number;
        }, {
            tools: number;
            enabled: number;
            explicit: number;
        }>;
        groups: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            label: z.ZodString;
            order: z.ZodNumber;
            counts: z.ZodObject<{
                tools: z.ZodNumber;
                enabled: z.ZodNumber;
            }, "strict", z.ZodTypeAny, {
                tools: number;
                enabled: number;
            }, {
                tools: number;
                enabled: number;
            }>;
            tools: z.ZodArray<z.ZodObject<{
                registryEntryId: z.ZodString;
                /** DeepCRM's name, e.g. `crm_record_get`. */
                name: z.ZodString;
                /** What the model calls, e.g. `mcp_crm_record_get`. */
                exposedName: z.ZodString;
                /** DeepCRM's description, summarised to 240 characters. */
                description: z.ZodString;
                access: z.ZodEnum<["standard", "explicit"]>;
                enabled: z.ZodBoolean;
                /** Provider-declared, pinned descriptor annotation; missing annotations never establish readback. */
                readOnly: z.ZodOptional<z.ZodBoolean>;
                /** Explicit only: a grant exists but its fingerprint is stale. Drawn as off, with why. */
                stale: z.ZodBoolean;
            }, "strict", z.ZodTypeAny, {
                name: string;
                description: string;
                enabled: boolean;
                access: "standard" | "explicit";
                registryEntryId: string;
                exposedName: string;
                stale: boolean;
                readOnly?: boolean | undefined;
            }, {
                name: string;
                description: string;
                enabled: boolean;
                access: "standard" | "explicit";
                registryEntryId: string;
                exposedName: string;
                stale: boolean;
                readOnly?: boolean | undefined;
            }>, "many">;
        }, "strict", z.ZodTypeAny, {
            tools: {
                name: string;
                description: string;
                enabled: boolean;
                access: "standard" | "explicit";
                registryEntryId: string;
                exposedName: string;
                stale: boolean;
                readOnly?: boolean | undefined;
            }[];
            label: string;
            id: string;
            order: number;
            counts: {
                tools: number;
                enabled: number;
            };
        }, {
            tools: {
                name: string;
                description: string;
                enabled: boolean;
                access: "standard" | "explicit";
                registryEntryId: string;
                exposedName: string;
                stale: boolean;
                readOnly?: boolean | undefined;
            }[];
            label: string;
            id: string;
            order: number;
            counts: {
                tools: number;
                enabled: number;
            };
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        teamId: string;
        lastSyncedAt: string | null;
        groups: {
            tools: {
                name: string;
                description: string;
                enabled: boolean;
                access: "standard" | "explicit";
                registryEntryId: string;
                exposedName: string;
                stale: boolean;
                readOnly?: boolean | undefined;
            }[];
            label: string;
            id: string;
            order: number;
            counts: {
                tools: number;
                enabled: number;
            };
        }[];
        counts: {
            tools: number;
            enabled: number;
            explicit: number;
        };
        teamName: string | null;
        instanceId: string;
    }, {
        teamId: string;
        lastSyncedAt: string | null;
        groups: {
            tools: {
                name: string;
                description: string;
                enabled: boolean;
                access: "standard" | "explicit";
                registryEntryId: string;
                exposedName: string;
                stale: boolean;
                readOnly?: boolean | undefined;
            }[];
            label: string;
            id: string;
            order: number;
            counts: {
                tools: number;
                enabled: number;
            };
        }[];
        counts: {
            tools: number;
            enabled: number;
            explicit: number;
        };
        teamName: string | null;
        instanceId: string;
    }>, "many">;
}, "strict", z.ZodTypeAny, {
    agentId: string;
    agentKind: "shared" | "personal_assistant";
    viewerCanGrant: boolean;
    viewerCanEdit: boolean;
    teams: {
        teamId: string;
        lastSyncedAt: string | null;
        groups: {
            tools: {
                name: string;
                description: string;
                enabled: boolean;
                access: "standard" | "explicit";
                registryEntryId: string;
                exposedName: string;
                stale: boolean;
                readOnly?: boolean | undefined;
            }[];
            label: string;
            id: string;
            order: number;
            counts: {
                tools: number;
                enabled: number;
            };
        }[];
        counts: {
            tools: number;
            enabled: number;
            explicit: number;
        };
        teamName: string | null;
        instanceId: string;
    }[];
}, {
    agentId: string;
    agentKind: "shared" | "personal_assistant";
    viewerCanGrant: boolean;
    viewerCanEdit: boolean;
    teams: {
        teamId: string;
        lastSyncedAt: string | null;
        groups: {
            tools: {
                name: string;
                description: string;
                enabled: boolean;
                access: "standard" | "explicit";
                registryEntryId: string;
                exposedName: string;
                stale: boolean;
                readOnly?: boolean | undefined;
            }[];
            label: string;
            id: string;
            order: number;
            counts: {
                tools: number;
                enabled: number;
            };
        }[];
        counts: {
            tools: number;
            enabled: number;
            explicit: number;
        };
        teamName: string | null;
        instanceId: string;
    }[];
}>;
export type DeepCrmAgentToolsResponse = z.infer<typeof DeepCrmAgentToolsResponseSchema>;
/**
 * `GET /api/integrations/products/deep-crm/tool-groups` — what the session
 * team's DeepCRM offers agents, group by group, for the app page's About tab.
 * The Access tab's rows and grouping, with no agent: counts and DeepCRM's own
 * group labels, nothing else. `team` is null when the team's tools have not
 * been read, or outside a team the caller can see.
 */
export declare const DeepCrmToolGroupsResponseSchema: z.ZodObject<{
    team: z.ZodNullable<z.ZodObject<{
        teamId: z.ZodString;
        teamName: z.ZodNullable<z.ZodString>;
        lastSyncedAt: z.ZodNullable<z.ZodString>;
        counts: z.ZodObject<{
            tools: z.ZodNumber;
            explicit: z.ZodNumber;
        }, "strict", z.ZodTypeAny, {
            tools: number;
            explicit: number;
        }, {
            tools: number;
            explicit: number;
        }>;
        groups: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            label: z.ZodString;
            order: z.ZodNumber;
            counts: z.ZodObject<{
                tools: z.ZodNumber;
                explicit: z.ZodNumber;
            }, "strict", z.ZodTypeAny, {
                tools: number;
                explicit: number;
            }, {
                tools: number;
                explicit: number;
            }>;
        }, "strict", z.ZodTypeAny, {
            label: string;
            id: string;
            order: number;
            counts: {
                tools: number;
                explicit: number;
            };
        }, {
            label: string;
            id: string;
            order: number;
            counts: {
                tools: number;
                explicit: number;
            };
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        teamId: string;
        lastSyncedAt: string | null;
        groups: {
            label: string;
            id: string;
            order: number;
            counts: {
                tools: number;
                explicit: number;
            };
        }[];
        counts: {
            tools: number;
            explicit: number;
        };
        teamName: string | null;
    }, {
        teamId: string;
        lastSyncedAt: string | null;
        groups: {
            label: string;
            id: string;
            order: number;
            counts: {
                tools: number;
                explicit: number;
            };
        }[];
        counts: {
            tools: number;
            explicit: number;
        };
        teamName: string | null;
    }>>;
}, "strict", z.ZodTypeAny, {
    team: {
        teamId: string;
        lastSyncedAt: string | null;
        groups: {
            label: string;
            id: string;
            order: number;
            counts: {
                tools: number;
                explicit: number;
            };
        }[];
        counts: {
            tools: number;
            explicit: number;
        };
        teamName: string | null;
    } | null;
}, {
    team: {
        teamId: string;
        lastSyncedAt: string | null;
        groups: {
            label: string;
            id: string;
            order: number;
            counts: {
                tools: number;
                explicit: number;
            };
        }[];
        counts: {
            tools: number;
            explicit: number;
        };
        teamName: string | null;
    } | null;
}>;
export type DeepCrmToolGroupsResponse = z.infer<typeof DeepCrmToolGroupsResponseSchema>;
export declare const DeepCrmReadinessStateSchema: z.ZodEnum<["ready", "not_selected", "not_synced", "needs_reauthorization", "unavailable"]>;
export type DeepCrmReadinessState = z.infer<typeof DeepCrmReadinessStateSchema>;
/**
 * The `crm` block on the `deep-crm` products entry, present only inside a team
 * context. Every DeepCRM surface reads the verdict here and never re-derives it.
 */
export declare const DeepCrmReadinessSchema: z.ZodObject<{
    state: z.ZodEnum<["ready", "not_selected", "not_synced", "needs_reauthorization", "unavailable"]>;
    toolCount: z.ZodNumber;
    explicitCount: z.ZodNumber;
    groupCount: z.ZodNumber;
    lastSyncedAt: z.ZodNullable<z.ZodString>;
    health: z.ZodObject<{
        state: z.ZodEnum<["ok", "needs_reauthorization", "unavailable"]>;
        reason: z.ZodNullable<z.ZodString>;
        at: z.ZodNullable<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        at: string | null;
        reason: string | null;
        state: "ok" | "needs_reauthorization" | "unavailable";
    }, {
        at: string | null;
        reason: string | null;
        state: "ok" | "needs_reauthorization" | "unavailable";
    }>;
    viewer: z.ZodObject<{
        /** The crm-authorities `canConfigure` rule for this team. */
        canConfigure: z.ZodBoolean;
        /** The viewer's live UOA team role, for the approval card. */
        role: z.ZodNullable<z.ZodEnum<["owner", "admin", "member"]>>;
        /** A UOA identity with a token version for this team. */
        signedIn: z.ZodBoolean;
    }, "strict", z.ZodTypeAny, {
        role: "owner" | "admin" | "member" | null;
        canConfigure: boolean;
        signedIn: boolean;
    }, {
        role: "owner" | "admin" | "member" | null;
        canConfigure: boolean;
        signedIn: boolean;
    }>;
    crmSettingsPath: z.ZodLiteral<"/comms/crm-settings">;
}, "strict", z.ZodTypeAny, {
    lastSyncedAt: string | null;
    health: {
        at: string | null;
        reason: string | null;
        state: "ok" | "needs_reauthorization" | "unavailable";
    };
    state: "needs_reauthorization" | "unavailable" | "ready" | "not_selected" | "not_synced";
    toolCount: number;
    explicitCount: number;
    groupCount: number;
    viewer: {
        role: "owner" | "admin" | "member" | null;
        canConfigure: boolean;
        signedIn: boolean;
    };
    crmSettingsPath: "/comms/crm-settings";
}, {
    lastSyncedAt: string | null;
    health: {
        at: string | null;
        reason: string | null;
        state: "ok" | "needs_reauthorization" | "unavailable";
    };
    state: "needs_reauthorization" | "unavailable" | "ready" | "not_selected" | "not_synced";
    toolCount: number;
    explicitCount: number;
    groupCount: number;
    viewer: {
        role: "owner" | "admin" | "member" | null;
        canConfigure: boolean;
        signedIn: boolean;
    };
    crmSettingsPath: "/comms/crm-settings";
}>;
export type DeepCrmReadiness = z.infer<typeof DeepCrmReadinessSchema>;
/** Which of DeepCRM's two elicitations a request answers. */
export declare const DeepCrmApprovalKindSchema: z.ZodEnum<["confirm", "approval"]>;
export type DeepCrmApprovalKind = z.infer<typeof DeepCrmApprovalKindSchema>;
/**
 * `ApprovalRequest.context.deepCrm` — what the card shows a person. DeepCRM's
 * words verbatim. Person and team names are response-only live projections;
 * persisted requests retain their stable references and null labels.
 */
export declare const DeepCrmApprovalContextSchema: z.ZodObject<{
    kind: z.ZodEnum<["confirm", "approval"]>;
    /** DeepCRM's elicitation message. */
    message: z.ZodString;
    tool: z.ZodString;
    exposedName: z.ZodString;
    requiredRole: z.ZodNullable<z.ZodEnum<["admin", "owner"]>>;
    requesterUserId: z.ZodString;
    requesterName: z.ZodNullable<z.ZodString>;
    agentName: z.ZodString;
    teamId: z.ZodString;
    teamName: z.ZodNullable<z.ZodString>;
    /** The run log's own summary of the arguments. */
    argumentsSummary: z.ZodString;
}, "strict", z.ZodTypeAny, {
    message: string;
    kind: "confirm" | "approval";
    agentName: string;
    teamId: string;
    teamName: string | null;
    exposedName: string;
    tool: string;
    requiredRole: "owner" | "admin" | null;
    requesterUserId: string;
    requesterName: string | null;
    argumentsSummary: string;
}, {
    message: string;
    kind: "confirm" | "approval";
    agentName: string;
    teamId: string;
    teamName: string | null;
    exposedName: string;
    tool: string;
    requiredRole: "owner" | "admin" | null;
    requesterUserId: string;
    requesterName: string | null;
    argumentsSummary: string;
}>;
export type DeepCrmApprovalContext = z.infer<typeof DeepCrmApprovalContextSchema>;
/**
 * `ApprovalRequest.resumeState.deepCrm` — server-only: the frozen call and the
 * opaque state DeepCRM must see echoed on the continuation.
 */
export declare const DeepCrmApprovalResumeStateSchema: z.ZodObject<{
    instanceId: z.ZodString;
    registryEntryId: z.ZodString;
    descriptorFingerprint: z.ZodString;
    tool: z.ZodString;
    exposedName: z.ZodString;
    /** The frozen arguments the continuation re-sends. */
    args: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    /** The `inputRequests` key DeepCRM asked under. */
    requestKey: z.ZodEnum<["confirm", "approval"]>;
    /** The elicitation's `requestedSchema`. */
    requestedSchema: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    /** DeepCRM's AEAD blob, echoed verbatim. */
    requestState: z.ZodString;
    externalOrgId: z.ZodString;
    externalTeamId: z.ZodString;
}, "strict", z.ZodTypeAny, {
    args: Record<string, unknown>;
    instanceId: string;
    registryEntryId: string;
    exposedName: string;
    tool: string;
    descriptorFingerprint: string;
    requestKey: "confirm" | "approval";
    requestedSchema: Record<string, unknown>;
    requestState: string;
    externalOrgId: string;
    externalTeamId: string;
}, {
    args: Record<string, unknown>;
    instanceId: string;
    registryEntryId: string;
    exposedName: string;
    tool: string;
    descriptorFingerprint: string;
    requestKey: "confirm" | "approval";
    requestedSchema: Record<string, unknown>;
    requestState: string;
    externalOrgId: string;
    externalTeamId: string;
}>;
export type DeepCrmApprovalResumeState = z.infer<typeof DeepCrmApprovalResumeStateSchema>;
/**
 * `RunExecuteJobPayload.deepCrmContinuation`: the decision a resumed run
 * re-issues its parked DeepCRM call with, once, before any model turn.
 */
export declare const DeepCrmContinuationSchema: z.ZodObject<{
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
}>;
export type DeepCrmContinuation = z.infer<typeof DeepCrmContinuationSchema>;
