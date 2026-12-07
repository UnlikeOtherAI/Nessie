import { z } from 'zod';
/**
 * Accounts: one read model over every login a person or the company holds at
 * another service (plan §6.7, §10.1). The six stores stay where they are —
 * comms connections, connected mailboxes, personal app connections, ticket
 * tool connections, personal AI plans and cloud browser accounts — and this is
 * the one row shape they are projected into, so a person sees one list with
 * one status vocabulary.
 */
/** The six stores an account row is projected from. */
export declare const ACCOUNT_KINDS: readonly ["comms", "mailbox", "app", "tickets", "ai-plan", "browser"];
export declare const AccountKindSchema: z.ZodEnum<["comms", "mailbox", "app", "tickets", "ai-plan", "browser"]>;
export type AccountKind = z.infer<typeof AccountKindSchema>;
/**
 * What the one grant write can name. A computer is not an account — it is a
 * paired machine with its own page — but "which agents may use it" is the same
 * decision, so the grant routes accept it and the same component renders it.
 */
export declare const GRANT_SUBJECT_KINDS: readonly ["comms", "mailbox", "app", "tickets", "ai-plan", "browser", "computer"];
export declare const GrantSubjectKindSchema: z.ZodEnum<["comms", "mailbox", "app", "tickets", "ai-plan", "browser", "computer"]>;
export type GrantSubjectKind = z.infer<typeof GrantSubjectKindSchema>;
/**
 * An account is addressed as `<kind>:<id>`, the shape the scope switch already
 * uses for `team:<id>`. The kind is structural: it names the store, so a read
 * never guesses which table an id belongs to.
 */
export declare const formatAccountId: (kind: GrantSubjectKind, id: string) => string;
export type ParsedAccountId = {
    id: string;
    kind: GrantSubjectKind;
};
export declare const parseAccountId: (value: string) => ParsedAccountId | null;
/** An account id that names a listed account — every grant subject but a computer. */
export declare const parseListedAccountId: (value: string) => {
    id: string;
    kind: AccountKind;
} | null;
/**
 * The five words (plan §6.9). Every store's own status and health reason maps
 * onto one of these, and the sentence beside it says what to do.
 */
export declare const AccountStatusWordSchema: z.ZodEnum<["connected", "needs_attention", "turned_off", "not_finished", "error"]>;
export type AccountStatusWord = z.infer<typeof AccountStatusWordSchema>;
/**
 * The one step that fixes a status, as a code the screen turns into a
 * control. `none` means nothing needs doing; `wait` means the service is
 * expected to recover on its own; `ask` means somebody else holds the fix.
 */
export declare const AccountRemedySchema: z.ZodEnum<["none", "reconnect", "replace_key", "test", "resync", "finish_setup", "wait", "ask"]>;
export type AccountRemedy = z.infer<typeof AccountRemedySchema>;
export declare const AccountStatusSchema: z.ZodObject<{
    word: z.ZodEnum<["connected", "needs_attention", "turned_off", "not_finished", "error"]>;
    sentence: any;
    remedy: z.ZodEnum<["none", "reconnect", "replace_key", "test", "resync", "finish_setup", "wait", "ask"]>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    word?: unknown;
    sentence?: unknown;
    remedy?: unknown;
}, {
    [x: string]: any;
    word?: unknown;
    sentence?: unknown;
    remedy?: unknown;
}>;
export type AccountStatus = z.infer<typeof AccountStatusSchema>;
/** Which Connected accounts tab lists the row — what the account is for. */
export declare const AccountPurposeSchema: z.ZodEnum<["mail", "chat", "tickets", "browsers", "ai", "apps"]>;
export type AccountPurpose = z.infer<typeof AccountPurposeSchema>;
export declare const AccountScopeSchema: z.ZodEnum<["person", "team", "organisation"]>;
export type AccountScope = z.infer<typeof AccountScopeSchema>;
export declare const AccountOwnerSchema: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
    kind: z.ZodLiteral<"person">;
    userId: z.ZodString;
    displayName: z.ZodNullable<z.ZodString>;
    isViewer: z.ZodBoolean;
}, "strip", z.ZodTypeAny, {
    kind: "person";
    userId: string;
    displayName: string | null;
    isViewer: boolean;
}, {
    kind: "person";
    userId: string;
    displayName: string | null;
    isViewer: boolean;
}>, z.ZodObject<{
    kind: z.ZodLiteral<"team">;
    teamId: z.ZodString;
    name: z.ZodString;
}, "strip", z.ZodTypeAny, {
    kind: "team";
    name: string;
    teamId: string;
}, {
    kind: "team";
    name: string;
    teamId: string;
}>, z.ZodObject<{
    kind: z.ZodLiteral<"organisation">;
}, "strip", z.ZodTypeAny, {
    kind: "organisation";
}, {
    kind: "organisation";
}>]>;
export type AccountOwner = z.infer<typeof AccountOwnerSchema>;
export { INTEGRATION_SLUGS, IntegrationSlugSchema, integrationPath, type IntegrationSlug } from './integration-pages.js';
/**
 * How an account decides which agents may use it. The rule is the store's own
 * and is never widened by this read:
 *
 * - `listed` — one access row per agent decides (a connected mailbox).
 * - `requester` — any agent the owner talks to may use it in the owner's own
 *   conversations (a Google, Microsoft or Slack account; a personal app).
 * - `assigned_agents` — the owner's own agents that run on it (an AI plan).
 * - `browser_grant` — agents holding the cloud browser grant.
 * - `not_used` — agents never use it directly; projects sync through it.
 */
export declare const AccountAgentRuleSchema: z.ZodEnum<["listed", "requester", "assigned_agents", "browser_grant", "not_used"]>;
export type AccountAgentRule = z.infer<typeof AccountAgentRuleSchema>;
export declare const AccountAgentsSummarySchema: z.ZodObject<{
    rule: z.ZodEnum<["listed", "requester", "assigned_agents", "browser_grant", "not_used"]>;
    /** Agents the rule names today; null where the rule is not a list. */
    count: z.ZodNullable<z.ZodNumber>;
    /** Whether the viewer may change which agents use it, here. */
    canManage: z.ZodBoolean;
}, "strip", z.ZodTypeAny, {
    rule: "listed" | "requester" | "assigned_agents" | "browser_grant" | "not_used";
    count: number | null;
    canManage: boolean;
}, {
    rule: "listed" | "requester" | "assigned_agents" | "browser_grant" | "not_used";
    count: number | null;
    canManage: boolean;
}>;
export type AccountAgentsSummary = z.infer<typeof AccountAgentsSummarySchema>;
/** What the viewer may do from the row, each already authorised by the server. */
export declare const AccountActionSchema: z.ZodEnum<["open_mail", "test", "resync", "reconnect", "disconnect"]>;
export type AccountAction = z.infer<typeof AccountActionSchema>;
export declare const AccountRecordSchema: z.ZodObject<{
    id: any;
    kind: z.ZodEnum<["comms", "mailbox", "app", "tickets", "ai-plan", "browser"]>;
    /** A stable key for the service: `google`, `imap`, `jira`, `kimi`, an app's slug. */
    service: any;
    /** The service by its name, never a protocol ("Other email provider"). */
    serviceName: any;
    purpose: z.ZodEnum<["mail", "chat", "tickets", "browsers", "ai", "apps"]>;
    /** The account itself: an address, a workspace, a plan's account label. */
    label: any;
    /** One secondary line, when there is something worth saying. */
    detail: z.ZodNullable<z.ZodString>;
    scope: z.ZodEnum<["person", "team", "organisation"]>;
    owner: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        kind: z.ZodLiteral<"person">;
        userId: z.ZodString;
        displayName: z.ZodNullable<z.ZodString>;
        isViewer: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        kind: "person";
        userId: string;
        displayName: string | null;
        isViewer: boolean;
    }, {
        kind: "person";
        userId: string;
        displayName: string | null;
        isViewer: boolean;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"team">;
        teamId: z.ZodString;
        name: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        kind: "team";
        name: string;
        teamId: string;
    }, {
        kind: "team";
        name: string;
        teamId: string;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"organisation">;
    }, "strip", z.ZodTypeAny, {
        kind: "organisation";
    }, {
        kind: "organisation";
    }>]>;
    status: z.ZodObject<{
        word: z.ZodEnum<["connected", "needs_attention", "turned_off", "not_finished", "error"]>;
        sentence: any;
        remedy: z.ZodEnum<["none", "reconnect", "replace_key", "test", "resync", "finish_setup", "wait", "ask"]>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        word?: unknown;
        sentence?: unknown;
        remedy?: unknown;
    }, {
        [x: string]: any;
        word?: unknown;
        sentence?: unknown;
        remedy?: unknown;
    }>;
    /** What it lets agents do, in words. */
    capabilities: z.ZodArray<any, "many">;
    agents: z.ZodObject<{
        rule: z.ZodEnum<["listed", "requester", "assigned_agents", "browser_grant", "not_used"]>;
        /** Agents the rule names today; null where the rule is not a list. */
        count: z.ZodNullable<z.ZodNumber>;
        /** Whether the viewer may change which agents use it, here. */
        canManage: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        rule: "listed" | "requester" | "assigned_agents" | "browser_grant" | "not_used";
        count: number | null;
        canManage: boolean;
    }, {
        rule: "listed" | "requester" | "assigned_agents" | "browser_grant" | "not_used";
        count: number | null;
        canManage: boolean;
    }>;
    actions: z.ZodArray<z.ZodEnum<["open_mail", "test", "resync", "reconnect", "disconnect"]>, "many">;
    integration: z.ZodNullable<z.ZodEnum<["google-workspace", "google-analytics", "odoo", "microsoft-365", "slack", "jira", "linear", "github", "trello", "deep-water", "cloud-browser", "local-ai", "memory"]>>;
    connectedAt: any;
    lastActiveAt: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    id?: unknown;
    kind?: unknown;
    service?: unknown;
    serviceName?: unknown;
    purpose?: unknown;
    label?: unknown;
    detail?: unknown;
    scope?: unknown;
    owner?: unknown;
    status?: unknown;
    capabilities?: unknown;
    agents?: unknown;
    actions?: unknown;
    integration?: unknown;
    connectedAt?: unknown;
    lastActiveAt?: unknown;
}, {
    [x: string]: any;
    id?: unknown;
    kind?: unknown;
    service?: unknown;
    serviceName?: unknown;
    purpose?: unknown;
    label?: unknown;
    detail?: unknown;
    scope?: unknown;
    owner?: unknown;
    status?: unknown;
    capabilities?: unknown;
    agents?: unknown;
    actions?: unknown;
    integration?: unknown;
    connectedAt?: unknown;
    lastActiveAt?: unknown;
}>;
export type AccountRecord = z.infer<typeof AccountRecordSchema>;
export declare const AccountListResponseSchema: z.ZodObject<{
    accounts: z.ZodArray<z.ZodObject<{
        id: any;
        kind: z.ZodEnum<["comms", "mailbox", "app", "tickets", "ai-plan", "browser"]>;
        /** A stable key for the service: `google`, `imap`, `jira`, `kimi`, an app's slug. */
        service: any;
        /** The service by its name, never a protocol ("Other email provider"). */
        serviceName: any;
        purpose: z.ZodEnum<["mail", "chat", "tickets", "browsers", "ai", "apps"]>;
        /** The account itself: an address, a workspace, a plan's account label. */
        label: any;
        /** One secondary line, when there is something worth saying. */
        detail: z.ZodNullable<z.ZodString>;
        scope: z.ZodEnum<["person", "team", "organisation"]>;
        owner: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
            kind: z.ZodLiteral<"person">;
            userId: z.ZodString;
            displayName: z.ZodNullable<z.ZodString>;
            isViewer: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            kind: "person";
            userId: string;
            displayName: string | null;
            isViewer: boolean;
        }, {
            kind: "person";
            userId: string;
            displayName: string | null;
            isViewer: boolean;
        }>, z.ZodObject<{
            kind: z.ZodLiteral<"team">;
            teamId: z.ZodString;
            name: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            kind: "team";
            name: string;
            teamId: string;
        }, {
            kind: "team";
            name: string;
            teamId: string;
        }>, z.ZodObject<{
            kind: z.ZodLiteral<"organisation">;
        }, "strip", z.ZodTypeAny, {
            kind: "organisation";
        }, {
            kind: "organisation";
        }>]>;
        status: z.ZodObject<{
            word: z.ZodEnum<["connected", "needs_attention", "turned_off", "not_finished", "error"]>;
            sentence: any;
            remedy: z.ZodEnum<["none", "reconnect", "replace_key", "test", "resync", "finish_setup", "wait", "ask"]>;
        }, "strip", z.ZodTypeAny, {
            [x: string]: any;
            word?: unknown;
            sentence?: unknown;
            remedy?: unknown;
        }, {
            [x: string]: any;
            word?: unknown;
            sentence?: unknown;
            remedy?: unknown;
        }>;
        /** What it lets agents do, in words. */
        capabilities: z.ZodArray<any, "many">;
        agents: z.ZodObject<{
            rule: z.ZodEnum<["listed", "requester", "assigned_agents", "browser_grant", "not_used"]>;
            /** Agents the rule names today; null where the rule is not a list. */
            count: z.ZodNullable<z.ZodNumber>;
            /** Whether the viewer may change which agents use it, here. */
            canManage: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            rule: "listed" | "requester" | "assigned_agents" | "browser_grant" | "not_used";
            count: number | null;
            canManage: boolean;
        }, {
            rule: "listed" | "requester" | "assigned_agents" | "browser_grant" | "not_used";
            count: number | null;
            canManage: boolean;
        }>;
        actions: z.ZodArray<z.ZodEnum<["open_mail", "test", "resync", "reconnect", "disconnect"]>, "many">;
        integration: z.ZodNullable<z.ZodEnum<["google-workspace", "google-analytics", "odoo", "microsoft-365", "slack", "jira", "linear", "github", "trello", "deep-water", "cloud-browser", "local-ai", "memory"]>>;
        connectedAt: any;
        lastActiveAt: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        kind?: unknown;
        service?: unknown;
        serviceName?: unknown;
        purpose?: unknown;
        label?: unknown;
        detail?: unknown;
        scope?: unknown;
        owner?: unknown;
        status?: unknown;
        capabilities?: unknown;
        agents?: unknown;
        actions?: unknown;
        integration?: unknown;
        connectedAt?: unknown;
        lastActiveAt?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        kind?: unknown;
        service?: unknown;
        serviceName?: unknown;
        purpose?: unknown;
        label?: unknown;
        detail?: unknown;
        scope?: unknown;
        owner?: unknown;
        status?: unknown;
        capabilities?: unknown;
        agents?: unknown;
        actions?: unknown;
        integration?: unknown;
        connectedAt?: unknown;
        lastActiveAt?: unknown;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    accounts: {
        [x: string]: any;
        id?: unknown;
        kind?: unknown;
        service?: unknown;
        serviceName?: unknown;
        purpose?: unknown;
        label?: unknown;
        detail?: unknown;
        scope?: unknown;
        owner?: unknown;
        status?: unknown;
        capabilities?: unknown;
        agents?: unknown;
        actions?: unknown;
        integration?: unknown;
        connectedAt?: unknown;
        lastActiveAt?: unknown;
    }[];
}, {
    accounts: {
        [x: string]: any;
        id?: unknown;
        kind?: unknown;
        service?: unknown;
        serviceName?: unknown;
        purpose?: unknown;
        label?: unknown;
        detail?: unknown;
        scope?: unknown;
        owner?: unknown;
        status?: unknown;
        capabilities?: unknown;
        agents?: unknown;
        actions?: unknown;
        integration?: unknown;
        connectedAt?: unknown;
        lastActiveAt?: unknown;
    }[];
}>;
export type AccountListResponse = z.infer<typeof AccountListResponseSchema>;
/** `?scope=me|organisation|team:<id>` — whose accounts a list reads. */
export type AccountListScope = {
    kind: 'me';
} | {
    kind: 'organisation';
} | {
    kind: 'team';
    teamId: string;
};
export declare const parseAccountListScope: (value: string | undefined) => AccountListScope | null;
export declare const formatAccountListScope: (scope: AccountListScope) => string;
/**
 * Why an agent depends on an account. Each reason is the store's own
 * relation, so revoking is never blind: `may_use` is an access row, `runs_on`
 * a model pinned to an AI plan, `browser` a durable agent browser on the
 * account, `acts_without_asking` a standing send permission.
 */
export declare const AccountDependentAgentReasonSchema: z.ZodEnum<["may_use", "runs_on", "browser", "acts_without_asking"]>;
export type AccountDependentAgentReason = z.infer<typeof AccountDependentAgentReasonSchema>;
export declare const AccountUsedInSchema: z.ZodObject<{
    agents: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        name: any;
        reason: z.ZodEnum<["may_use", "runs_on", "browser", "acts_without_asking"]>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
        reason?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
        reason?: unknown;
    }>, "many">;
    projects: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        name: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
    }>, "many">;
    automations: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        name: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
    }>, "many">;
    browsers: z.ZodArray<z.ZodObject<{
        agentId: z.ZodString;
        agentName: any;
        signedInSites: z.ZodNumber;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        agentId?: unknown;
        agentName?: unknown;
        signedInSites?: unknown;
    }, {
        [x: string]: any;
        agentId?: unknown;
        agentName?: unknown;
        signedInSites?: unknown;
    }>, "many">;
    /** Dependents the viewer may not see, counted but never named. */
    hiddenCount: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    agents: {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
        reason?: unknown;
    }[];
    browsers: {
        [x: string]: any;
        agentId?: unknown;
        agentName?: unknown;
        signedInSites?: unknown;
    }[];
    projects: {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
    }[];
    automations: {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
    }[];
    hiddenCount: number;
}, {
    agents: {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
        reason?: unknown;
    }[];
    browsers: {
        [x: string]: any;
        agentId?: unknown;
        agentName?: unknown;
        signedInSites?: unknown;
    }[];
    projects: {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
    }[];
    automations: {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
    }[];
    hiddenCount: number;
}>;
export type AccountUsedIn = z.infer<typeof AccountUsedInSchema>;
export declare const AccountDetailSchema: z.ZodObject<{
    account: z.ZodObject<{
        id: any;
        kind: z.ZodEnum<["comms", "mailbox", "app", "tickets", "ai-plan", "browser"]>;
        /** A stable key for the service: `google`, `imap`, `jira`, `kimi`, an app's slug. */
        service: any;
        /** The service by its name, never a protocol ("Other email provider"). */
        serviceName: any;
        purpose: z.ZodEnum<["mail", "chat", "tickets", "browsers", "ai", "apps"]>;
        /** The account itself: an address, a workspace, a plan's account label. */
        label: any;
        /** One secondary line, when there is something worth saying. */
        detail: z.ZodNullable<z.ZodString>;
        scope: z.ZodEnum<["person", "team", "organisation"]>;
        owner: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
            kind: z.ZodLiteral<"person">;
            userId: z.ZodString;
            displayName: z.ZodNullable<z.ZodString>;
            isViewer: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            kind: "person";
            userId: string;
            displayName: string | null;
            isViewer: boolean;
        }, {
            kind: "person";
            userId: string;
            displayName: string | null;
            isViewer: boolean;
        }>, z.ZodObject<{
            kind: z.ZodLiteral<"team">;
            teamId: z.ZodString;
            name: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            kind: "team";
            name: string;
            teamId: string;
        }, {
            kind: "team";
            name: string;
            teamId: string;
        }>, z.ZodObject<{
            kind: z.ZodLiteral<"organisation">;
        }, "strip", z.ZodTypeAny, {
            kind: "organisation";
        }, {
            kind: "organisation";
        }>]>;
        status: z.ZodObject<{
            word: z.ZodEnum<["connected", "needs_attention", "turned_off", "not_finished", "error"]>;
            sentence: any;
            remedy: z.ZodEnum<["none", "reconnect", "replace_key", "test", "resync", "finish_setup", "wait", "ask"]>;
        }, "strip", z.ZodTypeAny, {
            [x: string]: any;
            word?: unknown;
            sentence?: unknown;
            remedy?: unknown;
        }, {
            [x: string]: any;
            word?: unknown;
            sentence?: unknown;
            remedy?: unknown;
        }>;
        /** What it lets agents do, in words. */
        capabilities: z.ZodArray<any, "many">;
        agents: z.ZodObject<{
            rule: z.ZodEnum<["listed", "requester", "assigned_agents", "browser_grant", "not_used"]>;
            /** Agents the rule names today; null where the rule is not a list. */
            count: z.ZodNullable<z.ZodNumber>;
            /** Whether the viewer may change which agents use it, here. */
            canManage: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            rule: "listed" | "requester" | "assigned_agents" | "browser_grant" | "not_used";
            count: number | null;
            canManage: boolean;
        }, {
            rule: "listed" | "requester" | "assigned_agents" | "browser_grant" | "not_used";
            count: number | null;
            canManage: boolean;
        }>;
        actions: z.ZodArray<z.ZodEnum<["open_mail", "test", "resync", "reconnect", "disconnect"]>, "many">;
        integration: z.ZodNullable<z.ZodEnum<["google-workspace", "google-analytics", "odoo", "microsoft-365", "slack", "jira", "linear", "github", "trello", "deep-water", "cloud-browser", "local-ai", "memory"]>>;
        connectedAt: any;
        lastActiveAt: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        kind?: unknown;
        service?: unknown;
        serviceName?: unknown;
        purpose?: unknown;
        label?: unknown;
        detail?: unknown;
        scope?: unknown;
        owner?: unknown;
        status?: unknown;
        capabilities?: unknown;
        agents?: unknown;
        actions?: unknown;
        integration?: unknown;
        connectedAt?: unknown;
        lastActiveAt?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        kind?: unknown;
        service?: unknown;
        serviceName?: unknown;
        purpose?: unknown;
        label?: unknown;
        detail?: unknown;
        scope?: unknown;
        owner?: unknown;
        status?: unknown;
        capabilities?: unknown;
        agents?: unknown;
        actions?: unknown;
        integration?: unknown;
        connectedAt?: unknown;
        lastActiveAt?: unknown;
    }>;
    usedIn: z.ZodObject<{
        agents: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            name: any;
            reason: z.ZodEnum<["may_use", "runs_on", "browser", "acts_without_asking"]>;
        }, "strip", z.ZodTypeAny, {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
            reason?: unknown;
        }, {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
            reason?: unknown;
        }>, "many">;
        projects: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            name: any;
        }, "strip", z.ZodTypeAny, {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
        }, {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
        }>, "many">;
        automations: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            name: any;
        }, "strip", z.ZodTypeAny, {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
        }, {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
        }>, "many">;
        browsers: z.ZodArray<z.ZodObject<{
            agentId: z.ZodString;
            agentName: any;
            signedInSites: z.ZodNumber;
        }, "strip", z.ZodTypeAny, {
            [x: string]: any;
            agentId?: unknown;
            agentName?: unknown;
            signedInSites?: unknown;
        }, {
            [x: string]: any;
            agentId?: unknown;
            agentName?: unknown;
            signedInSites?: unknown;
        }>, "many">;
        /** Dependents the viewer may not see, counted but never named. */
        hiddenCount: z.ZodNumber;
    }, "strip", z.ZodTypeAny, {
        agents: {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
            reason?: unknown;
        }[];
        browsers: {
            [x: string]: any;
            agentId?: unknown;
            agentName?: unknown;
            signedInSites?: unknown;
        }[];
        projects: {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
        }[];
        automations: {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
        }[];
        hiddenCount: number;
    }, {
        agents: {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
            reason?: unknown;
        }[];
        browsers: {
            [x: string]: any;
            agentId?: unknown;
            agentName?: unknown;
            signedInSites?: unknown;
        }[];
        projects: {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
        }[];
        automations: {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
        }[];
        hiddenCount: number;
    }>;
}, "strip", z.ZodTypeAny, {
    account: {
        [x: string]: any;
        id?: unknown;
        kind?: unknown;
        service?: unknown;
        serviceName?: unknown;
        purpose?: unknown;
        label?: unknown;
        detail?: unknown;
        scope?: unknown;
        owner?: unknown;
        status?: unknown;
        capabilities?: unknown;
        agents?: unknown;
        actions?: unknown;
        integration?: unknown;
        connectedAt?: unknown;
        lastActiveAt?: unknown;
    };
    usedIn: {
        agents: {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
            reason?: unknown;
        }[];
        browsers: {
            [x: string]: any;
            agentId?: unknown;
            agentName?: unknown;
            signedInSites?: unknown;
        }[];
        projects: {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
        }[];
        automations: {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
        }[];
        hiddenCount: number;
    };
}, {
    account: {
        [x: string]: any;
        id?: unknown;
        kind?: unknown;
        service?: unknown;
        serviceName?: unknown;
        purpose?: unknown;
        label?: unknown;
        detail?: unknown;
        scope?: unknown;
        owner?: unknown;
        status?: unknown;
        capabilities?: unknown;
        agents?: unknown;
        actions?: unknown;
        integration?: unknown;
        connectedAt?: unknown;
        lastActiveAt?: unknown;
    };
    usedIn: {
        agents: {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
            reason?: unknown;
        }[];
        browsers: {
            [x: string]: any;
            agentId?: unknown;
            agentName?: unknown;
            signedInSites?: unknown;
        }[];
        projects: {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
        }[];
        automations: {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
        }[];
        hiddenCount: number;
    };
}>;
export type AccountDetail = z.infer<typeof AccountDetailSchema>;
/**
 * One agent beside one account, as the grant component shows it. `allowed` is
 * this account's own decision (null where the rule has no per-agent switch);
 * `tools` is the agent's own tool decision where the account needs one too —
 * a connected mailbox needs both, and neither write rewrites the other.
 */
export declare const AccountAgentGrantSchema: z.ZodObject<{
    agentId: z.ZodString;
    name: any;
    role: z.ZodNullable<z.ZodString>;
    visibility: z.ZodEnum<["team", "private"]>;
    allowed: z.ZodNullable<z.ZodBoolean>;
    tools: z.ZodNullable<z.ZodEnum<["on", "off"]>>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    agentId?: unknown;
    name?: unknown;
    role?: unknown;
    visibility?: unknown;
    allowed?: unknown;
    tools?: unknown;
}, {
    [x: string]: any;
    agentId?: unknown;
    name?: unknown;
    role?: unknown;
    visibility?: unknown;
    allowed?: unknown;
    tools?: unknown;
}>;
export type AccountAgentGrant = z.infer<typeof AccountAgentGrantSchema>;
export declare const AccountAgentGrantsSchema: z.ZodObject<{
    subjectId: any;
    rule: z.ZodEnum<["listed", "requester", "assigned_agents", "browser_grant", "not_used"]>;
    canManage: z.ZodBoolean;
    /** Who can change these when the viewer cannot, in words. */
    manageReason: z.ZodNullable<z.ZodString>;
    /** The name of the agent-side tool decision, when there is one ("Mailbox tools"). */
    toolsLabel: z.ZodNullable<z.ZodString>;
    agents: z.ZodArray<z.ZodObject<{
        agentId: z.ZodString;
        name: any;
        role: z.ZodNullable<z.ZodString>;
        visibility: z.ZodEnum<["team", "private"]>;
        allowed: z.ZodNullable<z.ZodBoolean>;
        tools: z.ZodNullable<z.ZodEnum<["on", "off"]>>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        agentId?: unknown;
        name?: unknown;
        role?: unknown;
        visibility?: unknown;
        allowed?: unknown;
        tools?: unknown;
    }, {
        [x: string]: any;
        agentId?: unknown;
        name?: unknown;
        role?: unknown;
        visibility?: unknown;
        allowed?: unknown;
        tools?: unknown;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    subjectId?: unknown;
    rule?: unknown;
    canManage?: unknown;
    manageReason?: unknown;
    toolsLabel?: unknown;
    agents?: unknown;
}, {
    [x: string]: any;
    subjectId?: unknown;
    rule?: unknown;
    canManage?: unknown;
    manageReason?: unknown;
    toolsLabel?: unknown;
    agents?: unknown;
}>;
export type AccountAgentGrants = z.infer<typeof AccountAgentGrantsSchema>;
export declare const SetAccountAgentAccessBodySchema: z.ZodObject<{
    allowed: z.ZodBoolean;
}, "strict", z.ZodTypeAny, {
    allowed: boolean;
}, {
    allowed: boolean;
}>;
export type SetAccountAgentAccessBody = z.infer<typeof SetAccountAgentAccessBodySchema>;
/**
 * The mirror: one agent's switchable accounts, read from the agent's side so
 * an agent's Access tab shows the same decisions an account page writes.
 */
export declare const AgentAccountGrantSchema: z.ZodObject<{
    account: z.ZodObject<{
        id: any;
        kind: z.ZodEnum<["comms", "mailbox", "app", "tickets", "ai-plan", "browser"]>;
        /** A stable key for the service: `google`, `imap`, `jira`, `kimi`, an app's slug. */
        service: any;
        /** The service by its name, never a protocol ("Other email provider"). */
        serviceName: any;
        purpose: z.ZodEnum<["mail", "chat", "tickets", "browsers", "ai", "apps"]>;
        /** The account itself: an address, a workspace, a plan's account label. */
        label: any;
        /** One secondary line, when there is something worth saying. */
        detail: z.ZodNullable<z.ZodString>;
        scope: z.ZodEnum<["person", "team", "organisation"]>;
        owner: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
            kind: z.ZodLiteral<"person">;
            userId: z.ZodString;
            displayName: z.ZodNullable<z.ZodString>;
            isViewer: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            kind: "person";
            userId: string;
            displayName: string | null;
            isViewer: boolean;
        }, {
            kind: "person";
            userId: string;
            displayName: string | null;
            isViewer: boolean;
        }>, z.ZodObject<{
            kind: z.ZodLiteral<"team">;
            teamId: z.ZodString;
            name: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            kind: "team";
            name: string;
            teamId: string;
        }, {
            kind: "team";
            name: string;
            teamId: string;
        }>, z.ZodObject<{
            kind: z.ZodLiteral<"organisation">;
        }, "strip", z.ZodTypeAny, {
            kind: "organisation";
        }, {
            kind: "organisation";
        }>]>;
        status: z.ZodObject<{
            word: z.ZodEnum<["connected", "needs_attention", "turned_off", "not_finished", "error"]>;
            sentence: any;
            remedy: z.ZodEnum<["none", "reconnect", "replace_key", "test", "resync", "finish_setup", "wait", "ask"]>;
        }, "strip", z.ZodTypeAny, {
            [x: string]: any;
            word?: unknown;
            sentence?: unknown;
            remedy?: unknown;
        }, {
            [x: string]: any;
            word?: unknown;
            sentence?: unknown;
            remedy?: unknown;
        }>;
        /** What it lets agents do, in words. */
        capabilities: z.ZodArray<any, "many">;
        agents: z.ZodObject<{
            rule: z.ZodEnum<["listed", "requester", "assigned_agents", "browser_grant", "not_used"]>;
            /** Agents the rule names today; null where the rule is not a list. */
            count: z.ZodNullable<z.ZodNumber>;
            /** Whether the viewer may change which agents use it, here. */
            canManage: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            rule: "listed" | "requester" | "assigned_agents" | "browser_grant" | "not_used";
            count: number | null;
            canManage: boolean;
        }, {
            rule: "listed" | "requester" | "assigned_agents" | "browser_grant" | "not_used";
            count: number | null;
            canManage: boolean;
        }>;
        actions: z.ZodArray<z.ZodEnum<["open_mail", "test", "resync", "reconnect", "disconnect"]>, "many">;
        integration: z.ZodNullable<z.ZodEnum<["google-workspace", "google-analytics", "odoo", "microsoft-365", "slack", "jira", "linear", "github", "trello", "deep-water", "cloud-browser", "local-ai", "memory"]>>;
        connectedAt: any;
        lastActiveAt: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        kind?: unknown;
        service?: unknown;
        serviceName?: unknown;
        purpose?: unknown;
        label?: unknown;
        detail?: unknown;
        scope?: unknown;
        owner?: unknown;
        status?: unknown;
        capabilities?: unknown;
        agents?: unknown;
        actions?: unknown;
        integration?: unknown;
        connectedAt?: unknown;
        lastActiveAt?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        kind?: unknown;
        service?: unknown;
        serviceName?: unknown;
        purpose?: unknown;
        label?: unknown;
        detail?: unknown;
        scope?: unknown;
        owner?: unknown;
        status?: unknown;
        capabilities?: unknown;
        agents?: unknown;
        actions?: unknown;
        integration?: unknown;
        connectedAt?: unknown;
        lastActiveAt?: unknown;
    }>;
    allowed: z.ZodBoolean;
    canManage: z.ZodBoolean;
    tools: z.ZodNullable<z.ZodEnum<["on", "off"]>>;
}, "strip", z.ZodTypeAny, {
    account: {
        [x: string]: any;
        id?: unknown;
        kind?: unknown;
        service?: unknown;
        serviceName?: unknown;
        purpose?: unknown;
        label?: unknown;
        detail?: unknown;
        scope?: unknown;
        owner?: unknown;
        status?: unknown;
        capabilities?: unknown;
        agents?: unknown;
        actions?: unknown;
        integration?: unknown;
        connectedAt?: unknown;
        lastActiveAt?: unknown;
    };
    tools: "on" | "off" | null;
    allowed: boolean;
    canManage: boolean;
}, {
    account: {
        [x: string]: any;
        id?: unknown;
        kind?: unknown;
        service?: unknown;
        serviceName?: unknown;
        purpose?: unknown;
        label?: unknown;
        detail?: unknown;
        scope?: unknown;
        owner?: unknown;
        status?: unknown;
        capabilities?: unknown;
        agents?: unknown;
        actions?: unknown;
        integration?: unknown;
        connectedAt?: unknown;
        lastActiveAt?: unknown;
    };
    tools: "on" | "off" | null;
    allowed: boolean;
    canManage: boolean;
}>;
export type AgentAccountGrant = z.infer<typeof AgentAccountGrantSchema>;
export declare const AgentAccountGrantsSchema: z.ZodObject<{
    agentId: z.ZodString;
    accounts: z.ZodArray<z.ZodObject<{
        account: z.ZodObject<{
            id: any;
            kind: z.ZodEnum<["comms", "mailbox", "app", "tickets", "ai-plan", "browser"]>;
            /** A stable key for the service: `google`, `imap`, `jira`, `kimi`, an app's slug. */
            service: any;
            /** The service by its name, never a protocol ("Other email provider"). */
            serviceName: any;
            purpose: z.ZodEnum<["mail", "chat", "tickets", "browsers", "ai", "apps"]>;
            /** The account itself: an address, a workspace, a plan's account label. */
            label: any;
            /** One secondary line, when there is something worth saying. */
            detail: z.ZodNullable<z.ZodString>;
            scope: z.ZodEnum<["person", "team", "organisation"]>;
            owner: z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
                kind: z.ZodLiteral<"person">;
                userId: z.ZodString;
                displayName: z.ZodNullable<z.ZodString>;
                isViewer: z.ZodBoolean;
            }, "strip", z.ZodTypeAny, {
                kind: "person";
                userId: string;
                displayName: string | null;
                isViewer: boolean;
            }, {
                kind: "person";
                userId: string;
                displayName: string | null;
                isViewer: boolean;
            }>, z.ZodObject<{
                kind: z.ZodLiteral<"team">;
                teamId: z.ZodString;
                name: z.ZodString;
            }, "strip", z.ZodTypeAny, {
                kind: "team";
                name: string;
                teamId: string;
            }, {
                kind: "team";
                name: string;
                teamId: string;
            }>, z.ZodObject<{
                kind: z.ZodLiteral<"organisation">;
            }, "strip", z.ZodTypeAny, {
                kind: "organisation";
            }, {
                kind: "organisation";
            }>]>;
            status: z.ZodObject<{
                word: z.ZodEnum<["connected", "needs_attention", "turned_off", "not_finished", "error"]>;
                sentence: any;
                remedy: z.ZodEnum<["none", "reconnect", "replace_key", "test", "resync", "finish_setup", "wait", "ask"]>;
            }, "strip", z.ZodTypeAny, {
                [x: string]: any;
                word?: unknown;
                sentence?: unknown;
                remedy?: unknown;
            }, {
                [x: string]: any;
                word?: unknown;
                sentence?: unknown;
                remedy?: unknown;
            }>;
            /** What it lets agents do, in words. */
            capabilities: z.ZodArray<any, "many">;
            agents: z.ZodObject<{
                rule: z.ZodEnum<["listed", "requester", "assigned_agents", "browser_grant", "not_used"]>;
                /** Agents the rule names today; null where the rule is not a list. */
                count: z.ZodNullable<z.ZodNumber>;
                /** Whether the viewer may change which agents use it, here. */
                canManage: z.ZodBoolean;
            }, "strip", z.ZodTypeAny, {
                rule: "listed" | "requester" | "assigned_agents" | "browser_grant" | "not_used";
                count: number | null;
                canManage: boolean;
            }, {
                rule: "listed" | "requester" | "assigned_agents" | "browser_grant" | "not_used";
                count: number | null;
                canManage: boolean;
            }>;
            actions: z.ZodArray<z.ZodEnum<["open_mail", "test", "resync", "reconnect", "disconnect"]>, "many">;
            integration: z.ZodNullable<z.ZodEnum<["google-workspace", "google-analytics", "odoo", "microsoft-365", "slack", "jira", "linear", "github", "trello", "deep-water", "cloud-browser", "local-ai", "memory"]>>;
            connectedAt: any;
            lastActiveAt: any;
        }, "strip", z.ZodTypeAny, {
            [x: string]: any;
            id?: unknown;
            kind?: unknown;
            service?: unknown;
            serviceName?: unknown;
            purpose?: unknown;
            label?: unknown;
            detail?: unknown;
            scope?: unknown;
            owner?: unknown;
            status?: unknown;
            capabilities?: unknown;
            agents?: unknown;
            actions?: unknown;
            integration?: unknown;
            connectedAt?: unknown;
            lastActiveAt?: unknown;
        }, {
            [x: string]: any;
            id?: unknown;
            kind?: unknown;
            service?: unknown;
            serviceName?: unknown;
            purpose?: unknown;
            label?: unknown;
            detail?: unknown;
            scope?: unknown;
            owner?: unknown;
            status?: unknown;
            capabilities?: unknown;
            agents?: unknown;
            actions?: unknown;
            integration?: unknown;
            connectedAt?: unknown;
            lastActiveAt?: unknown;
        }>;
        allowed: z.ZodBoolean;
        canManage: z.ZodBoolean;
        tools: z.ZodNullable<z.ZodEnum<["on", "off"]>>;
    }, "strip", z.ZodTypeAny, {
        account: {
            [x: string]: any;
            id?: unknown;
            kind?: unknown;
            service?: unknown;
            serviceName?: unknown;
            purpose?: unknown;
            label?: unknown;
            detail?: unknown;
            scope?: unknown;
            owner?: unknown;
            status?: unknown;
            capabilities?: unknown;
            agents?: unknown;
            actions?: unknown;
            integration?: unknown;
            connectedAt?: unknown;
            lastActiveAt?: unknown;
        };
        tools: "on" | "off" | null;
        allowed: boolean;
        canManage: boolean;
    }, {
        account: {
            [x: string]: any;
            id?: unknown;
            kind?: unknown;
            service?: unknown;
            serviceName?: unknown;
            purpose?: unknown;
            label?: unknown;
            detail?: unknown;
            scope?: unknown;
            owner?: unknown;
            status?: unknown;
            capabilities?: unknown;
            agents?: unknown;
            actions?: unknown;
            integration?: unknown;
            connectedAt?: unknown;
            lastActiveAt?: unknown;
        };
        tools: "on" | "off" | null;
        allowed: boolean;
        canManage: boolean;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    agentId: string;
    accounts: {
        account: {
            [x: string]: any;
            id?: unknown;
            kind?: unknown;
            service?: unknown;
            serviceName?: unknown;
            purpose?: unknown;
            label?: unknown;
            detail?: unknown;
            scope?: unknown;
            owner?: unknown;
            status?: unknown;
            capabilities?: unknown;
            agents?: unknown;
            actions?: unknown;
            integration?: unknown;
            connectedAt?: unknown;
            lastActiveAt?: unknown;
        };
        tools: "on" | "off" | null;
        allowed: boolean;
        canManage: boolean;
    }[];
}, {
    agentId: string;
    accounts: {
        account: {
            [x: string]: any;
            id?: unknown;
            kind?: unknown;
            service?: unknown;
            serviceName?: unknown;
            purpose?: unknown;
            label?: unknown;
            detail?: unknown;
            scope?: unknown;
            owner?: unknown;
            status?: unknown;
            capabilities?: unknown;
            agents?: unknown;
            actions?: unknown;
            integration?: unknown;
            connectedAt?: unknown;
            lastActiveAt?: unknown;
        };
        tools: "on" | "off" | null;
        allowed: boolean;
        canManage: boolean;
    }[];
}>;
export type AgentAccountGrants = z.infer<typeof AgentAccountGrantsSchema>;
