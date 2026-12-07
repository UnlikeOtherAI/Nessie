import { z } from 'zod';
export { BROWSER_SIGN_IN_MAX_SITES, BrowserSignInSiteSchema, BrowserSignInDoorwaySchema, BrowserSignInStateSchema, BrowserLoginCardPresenterSchema, BrowserSignInCardRecordSchema, type BrowserSignInSite, type BrowserSignInDoorway, type BrowserSignInState, type BrowserSignInCardRecord, type BrowserLoginCardPresenter } from './agent-card-presenter.js';
export { AgentCardSecretDestinationSchema, type AgentCardSecretDestination } from './agent-card-secret.js';
export { AgentCardDiagramSchema, type AgentCardDiagram } from './agent-card-diagram.js';
export * from './agent-card-choice.js';
export { AGENT_CARD_DEFAULT_INPUT_MAX_CHARS, AGENT_CARD_MAX_INPUT_CHARS } from './agent-card-limits.js';
export { AgentCardActionSchema, AgentCardActionStyleSchema, AgentCardKeySchema, type AgentCardActionStyle, type AgentCardKey, } from './agent-card-actions.js';
export { AgentCardServiceSchema, type AgentCardService } from './agent-card-service.js';
export { AgentCardExecutorReviewSchema, AgentCardMessageMetadataSchema, AgentCardRespondBodySchema, AgentCardRespondResultSchema, AgentCardResponseMetadataSchema, isAgentCardResponseMessage, type AgentCardExecutorReview, type AgentCardMessageMetadata, type AgentCardRespondBody, type AgentCardRespondResult, type AgentCardResponseMetadata, } from './agent-card-message-schema.js';
/**
 * Agent chat cards — one interactive card system for every agent.
 *
 * A card is a persistent, structured message an agent posts into a
 * conversation: a ticket summary, an email overview, an image with a caption,
 * a small form. It carries a row of buttons; a person presses one, the press
 * is claimed exactly once, and the card freezes into a terminal state that is
 * retained in the chat and in the agent's own context.
 *
 * "Universal" is delivered by making the body a list of **blocks** from a
 * closed vocabulary and the footer a list of **actions**, so a ticket, an
 * email overview, an image and a form are four arrangements of the same parts
 * under one renderer. There is deliberately no `kind: 'linear_ticket'` — a
 * kind enum is a per-integration renderer in waiting, and the eighth bespoke
 * card component is the defect Rule zero names.
 *
 * Design: docs/plans/2026-09-01-agent-chat-cards.md
 */
export declare function agentCardFieldIsVisible(block: {
    type: string;
    showWhen?: {
        field: string;
        equals: string | boolean;
    };
}, values: Record<string, unknown>): boolean;
export declare const AGENT_CARD_MAX_BLOCKS = 12;
export declare const AGENT_CARD_MAX_ACTIONS = 4;
export declare const AGENT_CARD_MAX_FIELDS = 12;
/** Words in one `chips` row. Past this it is a document, not a card. */
export declare const AGENT_CARD_MAX_CHIPS = 40;
/** Blocks folded inside one `details` block. */
export declare const AGENT_CARD_MAX_DETAIL_BLOCKS = 6;
export declare const AGENT_CARD_MAX_OPTIONS = 200;
/** The card's covering note. Same bound as a `text` block: past it, say it on the card. */
export declare const AGENT_CARD_MAX_MESSAGE_CHARS = 2000;
/** 60 seconds … 30 days. Below a minute nobody can answer; beyond a month is not a card. */
export declare const AGENT_CARD_MIN_EXPIRY_SECONDS = 60;
export declare const AGENT_CARD_MAX_EXPIRY_SECONDS: number;
export declare const AgentCardInputKindSchema: z.ZodEnum<["text", "textarea", "number", "select", "checkbox", "date"]>;
export type AgentCardInputKind = z.infer<typeof AgentCardInputKindSchema>;
export declare const AgentCardSummaryBlockSchema: z.ZodUnion<[z.ZodObject<{
    type: z.ZodLiteral<"text">;
    markdown: z.ZodString;
}, "strict", z.ZodTypeAny, {
    type: "text";
    markdown: string;
}, {
    type: "text";
    markdown: string;
}>, z.ZodObject<{
    type: z.ZodLiteral<"fields">;
    items: z.ZodArray<z.ZodObject<{
        label: z.ZodString;
        value: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        value: string;
        label: string;
    }, {
        value: string;
        label: string;
    }>, "many">;
}, "strict", z.ZodTypeAny, {
    type: "fields";
    items: {
        value: string;
        label: string;
    }[];
}, {
    type: "fields";
    items: {
        value: string;
        label: string;
    }[];
}>, z.ZodObject<{
    type: z.ZodLiteral<"chips">;
    label: z.ZodOptional<z.ZodString>;
    items: z.ZodArray<z.ZodString, "many">;
}, "strict", z.ZodTypeAny, {
    type: "chips";
    items: string[];
    label?: string | undefined;
}, {
    type: "chips";
    items: string[];
    label?: string | undefined;
}>]>;
export declare const AgentCardBlockSchema: z.ZodUnion<[z.ZodObject<{
    type: z.ZodLiteral<"text">;
    markdown: z.ZodString;
}, "strict", z.ZodTypeAny, {
    type: "text";
    markdown: string;
}, {
    type: "text";
    markdown: string;
}>, z.ZodObject<{
    type: z.ZodLiteral<"fields">;
    items: z.ZodArray<z.ZodObject<{
        label: z.ZodString;
        value: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        value: string;
        label: string;
    }, {
        value: string;
        label: string;
    }>, "many">;
}, "strict", z.ZodTypeAny, {
    type: "fields";
    items: {
        value: string;
        label: string;
    }[];
}, {
    type: "fields";
    items: {
        value: string;
        label: string;
    }[];
}>, z.ZodObject<{
    type: z.ZodLiteral<"chips">;
    label: z.ZodOptional<z.ZodString>;
    items: z.ZodArray<z.ZodString, "many">;
}, "strict", z.ZodTypeAny, {
    type: "chips";
    items: string[];
    label?: string | undefined;
}, {
    type: "chips";
    items: string[];
    label?: string | undefined;
}>, z.ZodObject<{
    type: z.ZodLiteral<"details">;
    /** The closed row's label. It must say what opening it shows. */
    summary: z.ZodString;
    blocks: z.ZodArray<z.ZodUnion<[z.ZodObject<{
        type: z.ZodLiteral<"text">;
        markdown: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        type: "text";
        markdown: string;
    }, {
        type: "text";
        markdown: string;
    }>, z.ZodObject<{
        type: z.ZodLiteral<"fields">;
        items: z.ZodArray<z.ZodObject<{
            label: z.ZodString;
            value: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            value: string;
            label: string;
        }, {
            value: string;
            label: string;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        type: "fields";
        items: {
            value: string;
            label: string;
        }[];
    }, {
        type: "fields";
        items: {
            value: string;
            label: string;
        }[];
    }>, z.ZodObject<{
        type: z.ZodLiteral<"chips">;
        label: z.ZodOptional<z.ZodString>;
        items: z.ZodArray<z.ZodString, "many">;
    }, "strict", z.ZodTypeAny, {
        type: "chips";
        items: string[];
        label?: string | undefined;
    }, {
        type: "chips";
        items: string[];
        label?: string | undefined;
    }>, z.ZodObject<{
        type: z.ZodLiteral<"link">;
        href: z.ZodEffects<z.ZodString, string, string>;
        label: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        type: "link";
        label: string;
        href: string;
    }, {
        type: "link";
        label: string;
        href: string;
    }>]>, "many">;
}, "strict", z.ZodTypeAny, {
    type: "details";
    summary: string;
    blocks: ({
        type: "text";
        markdown: string;
    } | {
        type: "fields";
        items: {
            value: string;
            label: string;
        }[];
    } | {
        type: "link";
        label: string;
        href: string;
    } | {
        type: "chips";
        items: string[];
        label?: string | undefined;
    })[];
}, {
    type: "details";
    summary: string;
    blocks: ({
        type: "text";
        markdown: string;
    } | {
        type: "fields";
        items: {
            value: string;
            label: string;
        }[];
    } | {
        type: "link";
        label: string;
        href: string;
    } | {
        type: "chips";
        items: string[];
        label?: string | undefined;
    })[];
}>, z.ZodEffects<z.ZodObject<{
    type: z.ZodLiteral<"diagram">;
    nodes: z.ZodArray<z.ZodEffects<z.ZodObject<{
        id: z.ZodString;
        label: z.ZodString;
        kind: z.ZodEnum<["agent", "system", "trigger"]>;
        systemScope: z.ZodOptional<z.ZodEnum<["internal", "external"]>>;
        status: z.ZodEnum<["ready", "needs_setup", "unverified"]>;
        detail: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }, {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }>, {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }, {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }>, "many">;
    edges: z.ZodArray<z.ZodObject<{
        from: z.ZodString;
        to: z.ZodString;
        kind: z.ZodEnum<["delegation", "read", "write", "sync", "trigger"]>;
        label: z.ZodString;
        status: z.ZodEnum<["ready", "needs_setup", "unverified"]>;
        detail: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        kind: "sync" | "trigger" | "delegation" | "read" | "write";
        detail: string;
        from: string;
        to: string;
    }, {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        kind: "sync" | "trigger" | "delegation" | "read" | "write";
        detail: string;
        from: string;
        to: string;
    }>, "many">;
}, "strict", z.ZodTypeAny, {
    type: "diagram";
    nodes: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }[];
    edges: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        kind: "sync" | "trigger" | "delegation" | "read" | "write";
        detail: string;
        from: string;
        to: string;
    }[];
}, {
    type: "diagram";
    nodes: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }[];
    edges: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        kind: "sync" | "trigger" | "delegation" | "read" | "write";
        detail: string;
        from: string;
        to: string;
    }[];
}>, {
    type: "diagram";
    nodes: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }[];
    edges: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        kind: "sync" | "trigger" | "delegation" | "read" | "write";
        detail: string;
        from: string;
        to: string;
    }[];
}, {
    type: "diagram";
    nodes: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }[];
    edges: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        kind: "sync" | "trigger" | "delegation" | "read" | "write";
        detail: string;
        from: string;
        to: string;
    }[];
}>, z.ZodObject<{
    type: z.ZodLiteral<"portrait">;
    styles: z.ZodArray<z.ZodEnum<["photo", "illustrated", "character", "abstract", "house"]>, "many">;
    locked: z.ZodBoolean;
}, "strict", z.ZodTypeAny, {
    type: "portrait";
    locked: boolean;
    styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
}, {
    type: "portrait";
    locked: boolean;
    styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
}>, z.ZodObject<{
    type: z.ZodLiteral<"image">;
    attachmentId: z.ZodString;
    alt: z.ZodString;
    caption: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    type: "image";
    attachmentId: string;
    alt: string;
    caption?: string | undefined;
}, {
    type: "image";
    attachmentId: string;
    alt: string;
    caption?: string | undefined;
}>, z.ZodObject<{
    type: z.ZodLiteral<"link">;
    href: z.ZodEffects<z.ZodString, string, string>;
    label: z.ZodString;
}, "strict", z.ZodTypeAny, {
    type: "link";
    label: string;
    href: string;
}, {
    type: "link";
    label: string;
    href: string;
}>, z.ZodEffects<z.ZodObject<{
    type: z.ZodLiteral<"input">;
    key: z.ZodString;
    label: z.ZodString;
    showWhen: z.ZodOptional<z.ZodObject<{
        field: z.ZodString;
        equals: z.ZodUnion<[z.ZodBoolean, z.ZodString]>;
    }, "strict", z.ZodTypeAny, {
        equals: string | boolean;
        field: string;
    }, {
        equals: string | boolean;
        field: string;
    }>>;
    input: z.ZodEnum<["text", "textarea", "number", "select", "checkbox", "date"]>;
    maxLength: z.ZodOptional<z.ZodNumber>;
    required: z.ZodOptional<z.ZodBoolean>;
    placeholder: z.ZodOptional<z.ZodString>;
    options: z.ZodOptional<z.ZodArray<z.ZodObject<{
        value: z.ZodString;
        label: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        value: string;
        label: string;
    }, {
        value: string;
        label: string;
    }>, "many">>;
    default: z.ZodOptional<z.ZodUnion<[z.ZodString, z.ZodNumber, z.ZodBoolean]>>;
}, "strict", z.ZodTypeAny, {
    type: "input";
    label: string;
    key: string;
    input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
    options?: {
        value: string;
        label: string;
    }[] | undefined;
    default?: string | number | boolean | undefined;
    showWhen?: {
        equals: string | boolean;
        field: string;
    } | undefined;
    maxLength?: number | undefined;
    required?: boolean | undefined;
    placeholder?: string | undefined;
}, {
    type: "input";
    label: string;
    key: string;
    input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
    options?: {
        value: string;
        label: string;
    }[] | undefined;
    default?: string | number | boolean | undefined;
    showWhen?: {
        equals: string | boolean;
        field: string;
    } | undefined;
    maxLength?: number | undefined;
    required?: boolean | undefined;
    placeholder?: string | undefined;
}>, {
    type: "input";
    label: string;
    key: string;
    input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
    options?: {
        value: string;
        label: string;
    }[] | undefined;
    default?: string | number | boolean | undefined;
    showWhen?: {
        equals: string | boolean;
        field: string;
    } | undefined;
    maxLength?: number | undefined;
    required?: boolean | undefined;
    placeholder?: string | undefined;
}, {
    type: "input";
    label: string;
    key: string;
    input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
    options?: {
        value: string;
        label: string;
    }[] | undefined;
    default?: string | number | boolean | undefined;
    showWhen?: {
        equals: string | boolean;
        field: string;
    } | undefined;
    maxLength?: number | undefined;
    required?: boolean | undefined;
    placeholder?: string | undefined;
}>, z.ZodEffects<z.ZodObject<{
    type: z.ZodLiteral<"choice">;
    key: z.ZodString;
    label: z.ZodString;
    mode: z.ZodEnum<["single", "multiple"]>;
    options: z.ZodArray<z.ZodObject<{
        value: z.ZodString;
        label: z.ZodString;
        description: z.ZodOptional<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        value: string;
        label: string;
        description?: string | undefined;
    }, {
        value: string;
        label: string;
        description?: string | undefined;
    }>, "many">;
    allowOwnAnswer: z.ZodOptional<z.ZodBoolean>;
}, "strict", z.ZodTypeAny, {
    options: {
        value: string;
        label: string;
        description?: string | undefined;
    }[];
    type: "choice";
    label: string;
    key: string;
    mode: "single" | "multiple";
    allowOwnAnswer?: boolean | undefined;
}, {
    options: {
        value: string;
        label: string;
        description?: string | undefined;
    }[];
    type: "choice";
    label: string;
    key: string;
    mode: "single" | "multiple";
    allowOwnAnswer?: boolean | undefined;
}>, {
    options: {
        value: string;
        label: string;
        description?: string | undefined;
    }[];
    type: "choice";
    label: string;
    key: string;
    mode: "single" | "multiple";
    allowOwnAnswer?: boolean | undefined;
}, {
    options: {
        value: string;
        label: string;
        description?: string | undefined;
    }[];
    type: "choice";
    label: string;
    key: string;
    mode: "single" | "multiple";
    allowOwnAnswer?: boolean | undefined;
}>, z.ZodObject<{
    type: z.ZodLiteral<"secret">;
    key: z.ZodString;
    label: z.ZodString;
    help: z.ZodOptional<z.ZodString>;
    destination: z.ZodUnion<[z.ZodEffects<z.ZodObject<{
        kind: z.ZodLiteral<"vault_secret">;
        name: z.ZodString;
        description: z.ZodOptional<z.ZodString>;
        provider: z.ZodOptional<z.ZodString>;
        scopeType: z.ZodDefault<z.ZodEnum<["personal", "team", "project", "organization"]>>;
        scopeId: z.ZodOptional<z.ZodString>;
        redactMessageId: z.ZodOptional<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        kind: "vault_secret";
        name: string;
        scopeType: "team" | "organization" | "project" | "personal";
        provider?: string | undefined;
        description?: string | undefined;
        scopeId?: string | undefined;
        redactMessageId?: string | undefined;
    }, {
        kind: "vault_secret";
        name: string;
        provider?: string | undefined;
        description?: string | undefined;
        scopeType?: "team" | "organization" | "project" | "personal" | undefined;
        scopeId?: string | undefined;
        redactMessageId?: string | undefined;
    }>, {
        kind: "vault_secret";
        name: string;
        scopeType: "team" | "organization" | "project" | "personal";
        provider?: string | undefined;
        description?: string | undefined;
        scopeId?: string | undefined;
        redactMessageId?: string | undefined;
    }, {
        kind: "vault_secret";
        name: string;
        provider?: string | undefined;
        description?: string | undefined;
        scopeType?: "team" | "organization" | "project" | "personal" | undefined;
        scopeId?: string | undefined;
        redactMessageId?: string | undefined;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"connector_credential">;
        instanceId: z.ZodString;
        shared: z.ZodOptional<z.ZodBoolean>;
    }, "strict", z.ZodTypeAny, {
        kind: "connector_credential";
        instanceId: string;
        shared?: boolean | undefined;
    }, {
        kind: "connector_credential";
        instanceId: string;
        shared?: boolean | undefined;
    }>, z.ZodEffects<z.ZodObject<{
        kind: z.ZodLiteral<"dashboard_source_credential">;
        sourceId: z.ZodString;
        mode: z.ZodEnum<["bearer", "header"]>;
        headerName: z.ZodOptional<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        kind: "dashboard_source_credential";
        mode: "bearer" | "header";
        sourceId: string;
        headerName?: string | undefined;
    }, {
        kind: "dashboard_source_credential";
        mode: "bearer" | "header";
        sourceId: string;
        headerName?: string | undefined;
    }>, {
        kind: "dashboard_source_credential";
        mode: "bearer" | "header";
        sourceId: string;
        headerName?: string | undefined;
    }, {
        kind: "dashboard_source_credential";
        mode: "bearer" | "header";
        sourceId: string;
        headerName?: string | undefined;
    }>, z.ZodEffects<z.ZodObject<{
        kind: z.ZodLiteral<"browserbase_connection">;
        scope: z.ZodDefault<z.ZodEnum<["user", "team", "organization"]>>;
        teamId: z.ZodOptional<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        kind: "browserbase_connection";
        scope: "user" | "team" | "organization";
        teamId?: string | undefined;
    }, {
        kind: "browserbase_connection";
        teamId?: string | undefined;
        scope?: "user" | "team" | "organization" | undefined;
    }>, {
        kind: "browserbase_connection";
        scope: "user" | "team" | "organization";
        teamId?: string | undefined;
    }, {
        kind: "browserbase_connection";
        teamId?: string | undefined;
        scope?: "user" | "team" | "organization" | undefined;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"browser_field">;
        agentBrowserId: z.ZodString;
        origin: z.ZodEffects<z.ZodString, string, string>;
    }, "strict", z.ZodTypeAny, {
        kind: "browser_field";
        origin: string;
        agentBrowserId: string;
    }, {
        kind: "browser_field";
        origin: string;
        agentBrowserId: string;
    }>]>;
}, "strict", z.ZodTypeAny, {
    type: "secret";
    label: string;
    key: string;
    destination: {
        kind: "vault_secret";
        name: string;
        scopeType: "team" | "organization" | "project" | "personal";
        provider?: string | undefined;
        description?: string | undefined;
        scopeId?: string | undefined;
        redactMessageId?: string | undefined;
    } | {
        kind: "connector_credential";
        instanceId: string;
        shared?: boolean | undefined;
    } | {
        kind: "dashboard_source_credential";
        mode: "bearer" | "header";
        sourceId: string;
        headerName?: string | undefined;
    } | {
        kind: "browserbase_connection";
        scope: "user" | "team" | "organization";
        teamId?: string | undefined;
    } | {
        kind: "browser_field";
        origin: string;
        agentBrowserId: string;
    };
    help?: string | undefined;
}, {
    type: "secret";
    label: string;
    key: string;
    destination: {
        kind: "vault_secret";
        name: string;
        provider?: string | undefined;
        description?: string | undefined;
        scopeType?: "team" | "organization" | "project" | "personal" | undefined;
        scopeId?: string | undefined;
        redactMessageId?: string | undefined;
    } | {
        kind: "connector_credential";
        instanceId: string;
        shared?: boolean | undefined;
    } | {
        kind: "dashboard_source_credential";
        mode: "bearer" | "header";
        sourceId: string;
        headerName?: string | undefined;
    } | {
        kind: "browserbase_connection";
        teamId?: string | undefined;
        scope?: "user" | "team" | "organization" | undefined;
    } | {
        kind: "browser_field";
        origin: string;
        agentBrowserId: string;
    };
    help?: string | undefined;
}>]>;
export type AgentCardBlock = z.infer<typeof AgentCardBlockSchema>;
export declare const AgentCardSpecSchema: z.ZodEffects<z.ZodObject<{
    schemaVersion: z.ZodLiteral<1>;
    service: z.ZodOptional<z.ZodObject<{
        key: z.ZodString;
        label: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        label: string;
        key: string;
    }, {
        label: string;
        key: string;
    }>>;
    title: z.ZodString;
    subtitle: z.ZodOptional<z.ZodString>;
    /**
     * What the agent would otherwise have said in a separate chat message,
     * carried inside the card so a decision arrives as one message rather than
     * prose followed by a card. Rendered above the card's header, in the same
     * bubble, with the actions still at the bottom. Optional: a card posted
     * before this field existed, or one that needs no covering note, is
     * unchanged.
     */
    message: z.ZodOptional<z.ZodString>;
    blocks: z.ZodArray<z.ZodUnion<[z.ZodObject<{
        type: z.ZodLiteral<"text">;
        markdown: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        type: "text";
        markdown: string;
    }, {
        type: "text";
        markdown: string;
    }>, z.ZodObject<{
        type: z.ZodLiteral<"fields">;
        items: z.ZodArray<z.ZodObject<{
            label: z.ZodString;
            value: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            value: string;
            label: string;
        }, {
            value: string;
            label: string;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        type: "fields";
        items: {
            value: string;
            label: string;
        }[];
    }, {
        type: "fields";
        items: {
            value: string;
            label: string;
        }[];
    }>, z.ZodObject<{
        type: z.ZodLiteral<"chips">;
        label: z.ZodOptional<z.ZodString>;
        items: z.ZodArray<z.ZodString, "many">;
    }, "strict", z.ZodTypeAny, {
        type: "chips";
        items: string[];
        label?: string | undefined;
    }, {
        type: "chips";
        items: string[];
        label?: string | undefined;
    }>, z.ZodObject<{
        type: z.ZodLiteral<"details">;
        /** The closed row's label. It must say what opening it shows. */
        summary: z.ZodString;
        blocks: z.ZodArray<z.ZodUnion<[z.ZodObject<{
            type: z.ZodLiteral<"text">;
            markdown: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            type: "text";
            markdown: string;
        }, {
            type: "text";
            markdown: string;
        }>, z.ZodObject<{
            type: z.ZodLiteral<"fields">;
            items: z.ZodArray<z.ZodObject<{
                label: z.ZodString;
                value: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                value: string;
                label: string;
            }, {
                value: string;
                label: string;
            }>, "many">;
        }, "strict", z.ZodTypeAny, {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        }, {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        }>, z.ZodObject<{
            type: z.ZodLiteral<"chips">;
            label: z.ZodOptional<z.ZodString>;
            items: z.ZodArray<z.ZodString, "many">;
        }, "strict", z.ZodTypeAny, {
            type: "chips";
            items: string[];
            label?: string | undefined;
        }, {
            type: "chips";
            items: string[];
            label?: string | undefined;
        }>, z.ZodObject<{
            type: z.ZodLiteral<"link">;
            href: z.ZodEffects<z.ZodString, string, string>;
            label: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            type: "link";
            label: string;
            href: string;
        }, {
            type: "link";
            label: string;
            href: string;
        }>]>, "many">;
    }, "strict", z.ZodTypeAny, {
        type: "details";
        summary: string;
        blocks: ({
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        })[];
    }, {
        type: "details";
        summary: string;
        blocks: ({
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        })[];
    }>, z.ZodEffects<z.ZodObject<{
        type: z.ZodLiteral<"diagram">;
        nodes: z.ZodArray<z.ZodEffects<z.ZodObject<{
            id: z.ZodString;
            label: z.ZodString;
            kind: z.ZodEnum<["agent", "system", "trigger"]>;
            systemScope: z.ZodOptional<z.ZodEnum<["internal", "external"]>>;
            status: z.ZodEnum<["ready", "needs_setup", "unverified"]>;
            detail: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }, {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }>, {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }, {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }>, "many">;
        edges: z.ZodArray<z.ZodObject<{
            from: z.ZodString;
            to: z.ZodString;
            kind: z.ZodEnum<["delegation", "read", "write", "sync", "trigger"]>;
            label: z.ZodString;
            status: z.ZodEnum<["ready", "needs_setup", "unverified"]>;
            detail: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            kind: "sync" | "trigger" | "delegation" | "read" | "write";
            detail: string;
            from: string;
            to: string;
        }, {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            kind: "sync" | "trigger" | "delegation" | "read" | "write";
            detail: string;
            from: string;
            to: string;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        type: "diagram";
        nodes: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }[];
        edges: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            kind: "sync" | "trigger" | "delegation" | "read" | "write";
            detail: string;
            from: string;
            to: string;
        }[];
    }, {
        type: "diagram";
        nodes: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }[];
        edges: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            kind: "sync" | "trigger" | "delegation" | "read" | "write";
            detail: string;
            from: string;
            to: string;
        }[];
    }>, {
        type: "diagram";
        nodes: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }[];
        edges: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            kind: "sync" | "trigger" | "delegation" | "read" | "write";
            detail: string;
            from: string;
            to: string;
        }[];
    }, {
        type: "diagram";
        nodes: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }[];
        edges: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            kind: "sync" | "trigger" | "delegation" | "read" | "write";
            detail: string;
            from: string;
            to: string;
        }[];
    }>, z.ZodObject<{
        type: z.ZodLiteral<"portrait">;
        styles: z.ZodArray<z.ZodEnum<["photo", "illustrated", "character", "abstract", "house"]>, "many">;
        locked: z.ZodBoolean;
    }, "strict", z.ZodTypeAny, {
        type: "portrait";
        locked: boolean;
        styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
    }, {
        type: "portrait";
        locked: boolean;
        styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
    }>, z.ZodObject<{
        type: z.ZodLiteral<"image">;
        attachmentId: z.ZodString;
        alt: z.ZodString;
        caption: z.ZodOptional<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        type: "image";
        attachmentId: string;
        alt: string;
        caption?: string | undefined;
    }, {
        type: "image";
        attachmentId: string;
        alt: string;
        caption?: string | undefined;
    }>, z.ZodObject<{
        type: z.ZodLiteral<"link">;
        href: z.ZodEffects<z.ZodString, string, string>;
        label: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        type: "link";
        label: string;
        href: string;
    }, {
        type: "link";
        label: string;
        href: string;
    }>, z.ZodEffects<z.ZodObject<{
        type: z.ZodLiteral<"input">;
        key: z.ZodString;
        label: z.ZodString;
        showWhen: z.ZodOptional<z.ZodObject<{
            field: z.ZodString;
            equals: z.ZodUnion<[z.ZodBoolean, z.ZodString]>;
        }, "strict", z.ZodTypeAny, {
            equals: string | boolean;
            field: string;
        }, {
            equals: string | boolean;
            field: string;
        }>>;
        input: z.ZodEnum<["text", "textarea", "number", "select", "checkbox", "date"]>;
        maxLength: z.ZodOptional<z.ZodNumber>;
        required: z.ZodOptional<z.ZodBoolean>;
        placeholder: z.ZodOptional<z.ZodString>;
        options: z.ZodOptional<z.ZodArray<z.ZodObject<{
            value: z.ZodString;
            label: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            value: string;
            label: string;
        }, {
            value: string;
            label: string;
        }>, "many">>;
        default: z.ZodOptional<z.ZodUnion<[z.ZodString, z.ZodNumber, z.ZodBoolean]>>;
    }, "strict", z.ZodTypeAny, {
        type: "input";
        label: string;
        key: string;
        input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
        options?: {
            value: string;
            label: string;
        }[] | undefined;
        default?: string | number | boolean | undefined;
        showWhen?: {
            equals: string | boolean;
            field: string;
        } | undefined;
        maxLength?: number | undefined;
        required?: boolean | undefined;
        placeholder?: string | undefined;
    }, {
        type: "input";
        label: string;
        key: string;
        input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
        options?: {
            value: string;
            label: string;
        }[] | undefined;
        default?: string | number | boolean | undefined;
        showWhen?: {
            equals: string | boolean;
            field: string;
        } | undefined;
        maxLength?: number | undefined;
        required?: boolean | undefined;
        placeholder?: string | undefined;
    }>, {
        type: "input";
        label: string;
        key: string;
        input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
        options?: {
            value: string;
            label: string;
        }[] | undefined;
        default?: string | number | boolean | undefined;
        showWhen?: {
            equals: string | boolean;
            field: string;
        } | undefined;
        maxLength?: number | undefined;
        required?: boolean | undefined;
        placeholder?: string | undefined;
    }, {
        type: "input";
        label: string;
        key: string;
        input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
        options?: {
            value: string;
            label: string;
        }[] | undefined;
        default?: string | number | boolean | undefined;
        showWhen?: {
            equals: string | boolean;
            field: string;
        } | undefined;
        maxLength?: number | undefined;
        required?: boolean | undefined;
        placeholder?: string | undefined;
    }>, z.ZodEffects<z.ZodObject<{
        type: z.ZodLiteral<"choice">;
        key: z.ZodString;
        label: z.ZodString;
        mode: z.ZodEnum<["single", "multiple"]>;
        options: z.ZodArray<z.ZodObject<{
            value: z.ZodString;
            label: z.ZodString;
            description: z.ZodOptional<z.ZodString>;
        }, "strict", z.ZodTypeAny, {
            value: string;
            label: string;
            description?: string | undefined;
        }, {
            value: string;
            label: string;
            description?: string | undefined;
        }>, "many">;
        allowOwnAnswer: z.ZodOptional<z.ZodBoolean>;
    }, "strict", z.ZodTypeAny, {
        options: {
            value: string;
            label: string;
            description?: string | undefined;
        }[];
        type: "choice";
        label: string;
        key: string;
        mode: "single" | "multiple";
        allowOwnAnswer?: boolean | undefined;
    }, {
        options: {
            value: string;
            label: string;
            description?: string | undefined;
        }[];
        type: "choice";
        label: string;
        key: string;
        mode: "single" | "multiple";
        allowOwnAnswer?: boolean | undefined;
    }>, {
        options: {
            value: string;
            label: string;
            description?: string | undefined;
        }[];
        type: "choice";
        label: string;
        key: string;
        mode: "single" | "multiple";
        allowOwnAnswer?: boolean | undefined;
    }, {
        options: {
            value: string;
            label: string;
            description?: string | undefined;
        }[];
        type: "choice";
        label: string;
        key: string;
        mode: "single" | "multiple";
        allowOwnAnswer?: boolean | undefined;
    }>, z.ZodObject<{
        type: z.ZodLiteral<"secret">;
        key: z.ZodString;
        label: z.ZodString;
        help: z.ZodOptional<z.ZodString>;
        destination: z.ZodUnion<[z.ZodEffects<z.ZodObject<{
            kind: z.ZodLiteral<"vault_secret">;
            name: z.ZodString;
            description: z.ZodOptional<z.ZodString>;
            provider: z.ZodOptional<z.ZodString>;
            scopeType: z.ZodDefault<z.ZodEnum<["personal", "team", "project", "organization"]>>;
            scopeId: z.ZodOptional<z.ZodString>;
            redactMessageId: z.ZodOptional<z.ZodString>;
        }, "strict", z.ZodTypeAny, {
            kind: "vault_secret";
            name: string;
            scopeType: "team" | "organization" | "project" | "personal";
            provider?: string | undefined;
            description?: string | undefined;
            scopeId?: string | undefined;
            redactMessageId?: string | undefined;
        }, {
            kind: "vault_secret";
            name: string;
            provider?: string | undefined;
            description?: string | undefined;
            scopeType?: "team" | "organization" | "project" | "personal" | undefined;
            scopeId?: string | undefined;
            redactMessageId?: string | undefined;
        }>, {
            kind: "vault_secret";
            name: string;
            scopeType: "team" | "organization" | "project" | "personal";
            provider?: string | undefined;
            description?: string | undefined;
            scopeId?: string | undefined;
            redactMessageId?: string | undefined;
        }, {
            kind: "vault_secret";
            name: string;
            provider?: string | undefined;
            description?: string | undefined;
            scopeType?: "team" | "organization" | "project" | "personal" | undefined;
            scopeId?: string | undefined;
            redactMessageId?: string | undefined;
        }>, z.ZodObject<{
            kind: z.ZodLiteral<"connector_credential">;
            instanceId: z.ZodString;
            shared: z.ZodOptional<z.ZodBoolean>;
        }, "strict", z.ZodTypeAny, {
            kind: "connector_credential";
            instanceId: string;
            shared?: boolean | undefined;
        }, {
            kind: "connector_credential";
            instanceId: string;
            shared?: boolean | undefined;
        }>, z.ZodEffects<z.ZodObject<{
            kind: z.ZodLiteral<"dashboard_source_credential">;
            sourceId: z.ZodString;
            mode: z.ZodEnum<["bearer", "header"]>;
            headerName: z.ZodOptional<z.ZodString>;
        }, "strict", z.ZodTypeAny, {
            kind: "dashboard_source_credential";
            mode: "bearer" | "header";
            sourceId: string;
            headerName?: string | undefined;
        }, {
            kind: "dashboard_source_credential";
            mode: "bearer" | "header";
            sourceId: string;
            headerName?: string | undefined;
        }>, {
            kind: "dashboard_source_credential";
            mode: "bearer" | "header";
            sourceId: string;
            headerName?: string | undefined;
        }, {
            kind: "dashboard_source_credential";
            mode: "bearer" | "header";
            sourceId: string;
            headerName?: string | undefined;
        }>, z.ZodEffects<z.ZodObject<{
            kind: z.ZodLiteral<"browserbase_connection">;
            scope: z.ZodDefault<z.ZodEnum<["user", "team", "organization"]>>;
            teamId: z.ZodOptional<z.ZodString>;
        }, "strict", z.ZodTypeAny, {
            kind: "browserbase_connection";
            scope: "user" | "team" | "organization";
            teamId?: string | undefined;
        }, {
            kind: "browserbase_connection";
            teamId?: string | undefined;
            scope?: "user" | "team" | "organization" | undefined;
        }>, {
            kind: "browserbase_connection";
            scope: "user" | "team" | "organization";
            teamId?: string | undefined;
        }, {
            kind: "browserbase_connection";
            teamId?: string | undefined;
            scope?: "user" | "team" | "organization" | undefined;
        }>, z.ZodObject<{
            kind: z.ZodLiteral<"browser_field">;
            agentBrowserId: z.ZodString;
            origin: z.ZodEffects<z.ZodString, string, string>;
        }, "strict", z.ZodTypeAny, {
            kind: "browser_field";
            origin: string;
            agentBrowserId: string;
        }, {
            kind: "browser_field";
            origin: string;
            agentBrowserId: string;
        }>]>;
    }, "strict", z.ZodTypeAny, {
        type: "secret";
        label: string;
        key: string;
        destination: {
            kind: "vault_secret";
            name: string;
            scopeType: "team" | "organization" | "project" | "personal";
            provider?: string | undefined;
            description?: string | undefined;
            scopeId?: string | undefined;
            redactMessageId?: string | undefined;
        } | {
            kind: "connector_credential";
            instanceId: string;
            shared?: boolean | undefined;
        } | {
            kind: "dashboard_source_credential";
            mode: "bearer" | "header";
            sourceId: string;
            headerName?: string | undefined;
        } | {
            kind: "browserbase_connection";
            scope: "user" | "team" | "organization";
            teamId?: string | undefined;
        } | {
            kind: "browser_field";
            origin: string;
            agentBrowserId: string;
        };
        help?: string | undefined;
    }, {
        type: "secret";
        label: string;
        key: string;
        destination: {
            kind: "vault_secret";
            name: string;
            provider?: string | undefined;
            description?: string | undefined;
            scopeType?: "team" | "organization" | "project" | "personal" | undefined;
            scopeId?: string | undefined;
            redactMessageId?: string | undefined;
        } | {
            kind: "connector_credential";
            instanceId: string;
            shared?: boolean | undefined;
        } | {
            kind: "dashboard_source_credential";
            mode: "bearer" | "header";
            sourceId: string;
            headerName?: string | undefined;
        } | {
            kind: "browserbase_connection";
            teamId?: string | undefined;
            scope?: "user" | "team" | "organization" | undefined;
        } | {
            kind: "browser_field";
            origin: string;
            agentBrowserId: string;
        };
        help?: string | undefined;
    }>]>, "many">;
    actions: z.ZodArray<z.ZodEffects<z.ZodObject<{
        key: z.ZodString;
        label: z.ZodString;
        style: z.ZodEnum<["primary", "secondary", "danger"]>;
        submits: z.ZodBoolean;
        collectsValues: z.ZodOptional<z.ZodBoolean>;
        href: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    }, "strict", z.ZodTypeAny, {
        label: string;
        style: "primary" | "secondary" | "danger";
        key: string;
        submits: boolean;
        href?: string | undefined;
        collectsValues?: boolean | undefined;
    }, {
        label: string;
        style: "primary" | "secondary" | "danger";
        key: string;
        submits: boolean;
        href?: string | undefined;
        collectsValues?: boolean | undefined;
    }>, {
        label: string;
        style: "primary" | "secondary" | "danger";
        key: string;
        submits: boolean;
        href?: string | undefined;
        collectsValues?: boolean | undefined;
    }, {
        label: string;
        style: "primary" | "secondary" | "danger";
        key: string;
        submits: boolean;
        href?: string | undefined;
        collectsValues?: boolean | undefined;
    }>, "many">;
}, "strict", z.ZodTypeAny, {
    title: string;
    schemaVersion: 1;
    actions: {
        label: string;
        style: "primary" | "secondary" | "danger";
        key: string;
        submits: boolean;
        href?: string | undefined;
        collectsValues?: boolean | undefined;
    }[];
    blocks: ({
        options: {
            value: string;
            label: string;
            description?: string | undefined;
        }[];
        type: "choice";
        label: string;
        key: string;
        mode: "single" | "multiple";
        allowOwnAnswer?: boolean | undefined;
    } | {
        type: "diagram";
        nodes: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }[];
        edges: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            kind: "sync" | "trigger" | "delegation" | "read" | "write";
            detail: string;
            from: string;
            to: string;
        }[];
    } | {
        type: "portrait";
        locked: boolean;
        styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
    } | {
        type: "text";
        markdown: string;
    } | {
        type: "fields";
        items: {
            value: string;
            label: string;
        }[];
    } | {
        type: "image";
        attachmentId: string;
        alt: string;
        caption?: string | undefined;
    } | {
        type: "link";
        label: string;
        href: string;
    } | {
        type: "chips";
        items: string[];
        label?: string | undefined;
    } | {
        type: "details";
        summary: string;
        blocks: ({
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        })[];
    } | {
        type: "input";
        label: string;
        key: string;
        input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
        options?: {
            value: string;
            label: string;
        }[] | undefined;
        default?: string | number | boolean | undefined;
        showWhen?: {
            equals: string | boolean;
            field: string;
        } | undefined;
        maxLength?: number | undefined;
        required?: boolean | undefined;
        placeholder?: string | undefined;
    } | {
        type: "secret";
        label: string;
        key: string;
        destination: {
            kind: "vault_secret";
            name: string;
            scopeType: "team" | "organization" | "project" | "personal";
            provider?: string | undefined;
            description?: string | undefined;
            scopeId?: string | undefined;
            redactMessageId?: string | undefined;
        } | {
            kind: "connector_credential";
            instanceId: string;
            shared?: boolean | undefined;
        } | {
            kind: "dashboard_source_credential";
            mode: "bearer" | "header";
            sourceId: string;
            headerName?: string | undefined;
        } | {
            kind: "browserbase_connection";
            scope: "user" | "team" | "organization";
            teamId?: string | undefined;
        } | {
            kind: "browser_field";
            origin: string;
            agentBrowserId: string;
        };
        help?: string | undefined;
    })[];
    message?: string | undefined;
    service?: {
        label: string;
        key: string;
    } | undefined;
    subtitle?: string | undefined;
}, {
    title: string;
    schemaVersion: 1;
    actions: {
        label: string;
        style: "primary" | "secondary" | "danger";
        key: string;
        submits: boolean;
        href?: string | undefined;
        collectsValues?: boolean | undefined;
    }[];
    blocks: ({
        options: {
            value: string;
            label: string;
            description?: string | undefined;
        }[];
        type: "choice";
        label: string;
        key: string;
        mode: "single" | "multiple";
        allowOwnAnswer?: boolean | undefined;
    } | {
        type: "diagram";
        nodes: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }[];
        edges: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            kind: "sync" | "trigger" | "delegation" | "read" | "write";
            detail: string;
            from: string;
            to: string;
        }[];
    } | {
        type: "portrait";
        locked: boolean;
        styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
    } | {
        type: "text";
        markdown: string;
    } | {
        type: "fields";
        items: {
            value: string;
            label: string;
        }[];
    } | {
        type: "image";
        attachmentId: string;
        alt: string;
        caption?: string | undefined;
    } | {
        type: "link";
        label: string;
        href: string;
    } | {
        type: "chips";
        items: string[];
        label?: string | undefined;
    } | {
        type: "details";
        summary: string;
        blocks: ({
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        })[];
    } | {
        type: "input";
        label: string;
        key: string;
        input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
        options?: {
            value: string;
            label: string;
        }[] | undefined;
        default?: string | number | boolean | undefined;
        showWhen?: {
            equals: string | boolean;
            field: string;
        } | undefined;
        maxLength?: number | undefined;
        required?: boolean | undefined;
        placeholder?: string | undefined;
    } | {
        type: "secret";
        label: string;
        key: string;
        destination: {
            kind: "vault_secret";
            name: string;
            provider?: string | undefined;
            description?: string | undefined;
            scopeType?: "team" | "organization" | "project" | "personal" | undefined;
            scopeId?: string | undefined;
            redactMessageId?: string | undefined;
        } | {
            kind: "connector_credential";
            instanceId: string;
            shared?: boolean | undefined;
        } | {
            kind: "dashboard_source_credential";
            mode: "bearer" | "header";
            sourceId: string;
            headerName?: string | undefined;
        } | {
            kind: "browserbase_connection";
            teamId?: string | undefined;
            scope?: "user" | "team" | "organization" | undefined;
        } | {
            kind: "browser_field";
            origin: string;
            agentBrowserId: string;
        };
        help?: string | undefined;
    })[];
    message?: string | undefined;
    service?: {
        label: string;
        key: string;
    } | undefined;
    subtitle?: string | undefined;
}>, {
    title: string;
    schemaVersion: 1;
    actions: {
        label: string;
        style: "primary" | "secondary" | "danger";
        key: string;
        submits: boolean;
        href?: string | undefined;
        collectsValues?: boolean | undefined;
    }[];
    blocks: ({
        options: {
            value: string;
            label: string;
            description?: string | undefined;
        }[];
        type: "choice";
        label: string;
        key: string;
        mode: "single" | "multiple";
        allowOwnAnswer?: boolean | undefined;
    } | {
        type: "diagram";
        nodes: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }[];
        edges: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            kind: "sync" | "trigger" | "delegation" | "read" | "write";
            detail: string;
            from: string;
            to: string;
        }[];
    } | {
        type: "portrait";
        locked: boolean;
        styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
    } | {
        type: "text";
        markdown: string;
    } | {
        type: "fields";
        items: {
            value: string;
            label: string;
        }[];
    } | {
        type: "image";
        attachmentId: string;
        alt: string;
        caption?: string | undefined;
    } | {
        type: "link";
        label: string;
        href: string;
    } | {
        type: "chips";
        items: string[];
        label?: string | undefined;
    } | {
        type: "details";
        summary: string;
        blocks: ({
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        })[];
    } | {
        type: "input";
        label: string;
        key: string;
        input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
        options?: {
            value: string;
            label: string;
        }[] | undefined;
        default?: string | number | boolean | undefined;
        showWhen?: {
            equals: string | boolean;
            field: string;
        } | undefined;
        maxLength?: number | undefined;
        required?: boolean | undefined;
        placeholder?: string | undefined;
    } | {
        type: "secret";
        label: string;
        key: string;
        destination: {
            kind: "vault_secret";
            name: string;
            scopeType: "team" | "organization" | "project" | "personal";
            provider?: string | undefined;
            description?: string | undefined;
            scopeId?: string | undefined;
            redactMessageId?: string | undefined;
        } | {
            kind: "connector_credential";
            instanceId: string;
            shared?: boolean | undefined;
        } | {
            kind: "dashboard_source_credential";
            mode: "bearer" | "header";
            sourceId: string;
            headerName?: string | undefined;
        } | {
            kind: "browserbase_connection";
            scope: "user" | "team" | "organization";
            teamId?: string | undefined;
        } | {
            kind: "browser_field";
            origin: string;
            agentBrowserId: string;
        };
        help?: string | undefined;
    })[];
    message?: string | undefined;
    service?: {
        label: string;
        key: string;
    } | undefined;
    subtitle?: string | undefined;
}, {
    title: string;
    schemaVersion: 1;
    actions: {
        label: string;
        style: "primary" | "secondary" | "danger";
        key: string;
        submits: boolean;
        href?: string | undefined;
        collectsValues?: boolean | undefined;
    }[];
    blocks: ({
        options: {
            value: string;
            label: string;
            description?: string | undefined;
        }[];
        type: "choice";
        label: string;
        key: string;
        mode: "single" | "multiple";
        allowOwnAnswer?: boolean | undefined;
    } | {
        type: "diagram";
        nodes: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }[];
        edges: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            kind: "sync" | "trigger" | "delegation" | "read" | "write";
            detail: string;
            from: string;
            to: string;
        }[];
    } | {
        type: "portrait";
        locked: boolean;
        styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
    } | {
        type: "text";
        markdown: string;
    } | {
        type: "fields";
        items: {
            value: string;
            label: string;
        }[];
    } | {
        type: "image";
        attachmentId: string;
        alt: string;
        caption?: string | undefined;
    } | {
        type: "link";
        label: string;
        href: string;
    } | {
        type: "chips";
        items: string[];
        label?: string | undefined;
    } | {
        type: "details";
        summary: string;
        blocks: ({
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        })[];
    } | {
        type: "input";
        label: string;
        key: string;
        input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
        options?: {
            value: string;
            label: string;
        }[] | undefined;
        default?: string | number | boolean | undefined;
        showWhen?: {
            equals: string | boolean;
            field: string;
        } | undefined;
        maxLength?: number | undefined;
        required?: boolean | undefined;
        placeholder?: string | undefined;
    } | {
        type: "secret";
        label: string;
        key: string;
        destination: {
            kind: "vault_secret";
            name: string;
            provider?: string | undefined;
            description?: string | undefined;
            scopeType?: "team" | "organization" | "project" | "personal" | undefined;
            scopeId?: string | undefined;
            redactMessageId?: string | undefined;
        } | {
            kind: "connector_credential";
            instanceId: string;
            shared?: boolean | undefined;
        } | {
            kind: "dashboard_source_credential";
            mode: "bearer" | "header";
            sourceId: string;
            headerName?: string | undefined;
        } | {
            kind: "browserbase_connection";
            teamId?: string | undefined;
            scope?: "user" | "team" | "organization" | undefined;
        } | {
            kind: "browser_field";
            origin: string;
            agentBrowserId: string;
        };
        help?: string | undefined;
    })[];
    message?: string | undefined;
    service?: {
        label: string;
        key: string;
    } | undefined;
    subtitle?: string | undefined;
}>;
export type AgentCardSpec = z.infer<typeof AgentCardSpecSchema>;
export declare const AgentCardStatusSchema: z.ZodEnum<["open", "resolved", "expired", "cancelled"]>;
export type AgentCardStatus = z.infer<typeof AgentCardStatusSchema>;
/** Who the agent asked. Resolved to user ids at post time. */
export declare const AgentCardRespondentsSchema: z.ZodUnion<[z.ZodLiteral<"requester">, z.ZodLiteral<"thread">, z.ZodObject<{
    userIds: z.ZodArray<z.ZodString, "many">;
}, "strict", z.ZodTypeAny, {
    userIds: string[];
}, {
    userIds: string[];
}>]>;
export type AgentCardRespondents = z.infer<typeof AgentCardRespondentsSchema>;
/**
 * The exact tool call a card button stands for, prepared by the agent that
 * posts the card (docs/standards/agent-cards.md → "A prepared button runs its
 * call"). `tool` is the name the agent calls it by; `arguments` are complete.
 * Stored server-side only: never part of the spec a viewer receives.
 */
export declare const PreparedCardActionSchema: z.ZodObject<{
    tool: z.ZodString;
    arguments: z.ZodRecord<z.ZodString, z.ZodUnknown>;
}, "strict", z.ZodTypeAny, {
    tool: string;
    arguments: Record<string, unknown>;
}, {
    tool: string;
    arguments: Record<string, unknown>;
}>;
export type PreparedCardAction = z.infer<typeof PreparedCardActionSchema>;
/** At most one prepared call per button, keyed by the action's key. */
export declare const PreparedCardActionsSchema: z.ZodRecord<z.ZodString, z.ZodObject<{
    tool: z.ZodString;
    arguments: z.ZodRecord<z.ZodString, z.ZodUnknown>;
}, "strict", z.ZodTypeAny, {
    tool: string;
    arguments: Record<string, unknown>;
}, {
    tool: string;
    arguments: Record<string, unknown>;
}>>;
export type PreparedCardActions = z.infer<typeof PreparedCardActionsSchema>;
/** Which run executed a pressed button's prepared call, and how it ended. */
export declare const PreparedCardExecutionSchema: z.ZodObject<{
    runId: z.ZodString;
    outcome: z.ZodOptional<z.ZodEnum<["succeeded", "handed_to_model"]>>;
}, "strict", z.ZodTypeAny, {
    runId: string;
    outcome?: "succeeded" | "handed_to_model" | undefined;
}, {
    runId: string;
    outcome?: "succeeded" | "handed_to_model" | undefined;
}>;
export type PreparedCardExecution = z.infer<typeof PreparedCardExecutionSchema>;
export declare const CardPostToolInputSchema: z.ZodObject<{
    card: z.ZodEffects<z.ZodUnion<[z.ZodPipeline<z.ZodEffects<z.ZodObject<{
        macro: z.ZodLiteral<"choice.v1">;
        title: z.ZodString;
        message: z.ZodOptional<z.ZodString>;
        options: z.ZodArray<z.ZodString, "many">;
        submit: z.ZodString;
        multiple: z.ZodOptional<z.ZodBoolean>;
    }, "strict", z.ZodTypeAny, {
        options: string[];
        title: string;
        macro: "choice.v1";
        submit: string;
        message?: string | undefined;
        multiple?: boolean | undefined;
    }, {
        options: string[];
        title: string;
        macro: "choice.v1";
        submit: string;
        message?: string | undefined;
        multiple?: boolean | undefined;
    }>, {
        blocks: {
            type: string;
            key: string;
            label: string;
            mode: string;
            options: {
                value: string;
                label: string;
            }[];
        }[];
        actions: {
            key: string;
            label: string;
            style: string;
            submits: boolean;
        }[];
        message?: string | undefined;
        schemaVersion: number;
        title: string;
    }, {
        options: string[];
        title: string;
        macro: "choice.v1";
        submit: string;
        message?: string | undefined;
        multiple?: boolean | undefined;
    }>, z.ZodEffects<z.ZodObject<{
        schemaVersion: z.ZodLiteral<1>;
        service: z.ZodOptional<z.ZodObject<{
            key: z.ZodString;
            label: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            label: string;
            key: string;
        }, {
            label: string;
            key: string;
        }>>;
        title: z.ZodString;
        subtitle: z.ZodOptional<z.ZodString>;
        /**
         * What the agent would otherwise have said in a separate chat message,
         * carried inside the card so a decision arrives as one message rather than
         * prose followed by a card. Rendered above the card's header, in the same
         * bubble, with the actions still at the bottom. Optional: a card posted
         * before this field existed, or one that needs no covering note, is
         * unchanged.
         */
        message: z.ZodOptional<z.ZodString>;
        blocks: z.ZodArray<z.ZodUnion<[z.ZodObject<{
            type: z.ZodLiteral<"text">;
            markdown: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            type: "text";
            markdown: string;
        }, {
            type: "text";
            markdown: string;
        }>, z.ZodObject<{
            type: z.ZodLiteral<"fields">;
            items: z.ZodArray<z.ZodObject<{
                label: z.ZodString;
                value: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                value: string;
                label: string;
            }, {
                value: string;
                label: string;
            }>, "many">;
        }, "strict", z.ZodTypeAny, {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        }, {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        }>, z.ZodObject<{
            type: z.ZodLiteral<"chips">;
            label: z.ZodOptional<z.ZodString>;
            items: z.ZodArray<z.ZodString, "many">;
        }, "strict", z.ZodTypeAny, {
            type: "chips";
            items: string[];
            label?: string | undefined;
        }, {
            type: "chips";
            items: string[];
            label?: string | undefined;
        }>, z.ZodObject<{
            type: z.ZodLiteral<"details">;
            /** The closed row's label. It must say what opening it shows. */
            summary: z.ZodString;
            blocks: z.ZodArray<z.ZodUnion<[z.ZodObject<{
                type: z.ZodLiteral<"text">;
                markdown: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                type: "text";
                markdown: string;
            }, {
                type: "text";
                markdown: string;
            }>, z.ZodObject<{
                type: z.ZodLiteral<"fields">;
                items: z.ZodArray<z.ZodObject<{
                    label: z.ZodString;
                    value: z.ZodString;
                }, "strict", z.ZodTypeAny, {
                    value: string;
                    label: string;
                }, {
                    value: string;
                    label: string;
                }>, "many">;
            }, "strict", z.ZodTypeAny, {
                type: "fields";
                items: {
                    value: string;
                    label: string;
                }[];
            }, {
                type: "fields";
                items: {
                    value: string;
                    label: string;
                }[];
            }>, z.ZodObject<{
                type: z.ZodLiteral<"chips">;
                label: z.ZodOptional<z.ZodString>;
                items: z.ZodArray<z.ZodString, "many">;
            }, "strict", z.ZodTypeAny, {
                type: "chips";
                items: string[];
                label?: string | undefined;
            }, {
                type: "chips";
                items: string[];
                label?: string | undefined;
            }>, z.ZodObject<{
                type: z.ZodLiteral<"link">;
                href: z.ZodEffects<z.ZodString, string, string>;
                label: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                type: "link";
                label: string;
                href: string;
            }, {
                type: "link";
                label: string;
                href: string;
            }>]>, "many">;
        }, "strict", z.ZodTypeAny, {
            type: "details";
            summary: string;
            blocks: ({
                type: "text";
                markdown: string;
            } | {
                type: "fields";
                items: {
                    value: string;
                    label: string;
                }[];
            } | {
                type: "link";
                label: string;
                href: string;
            } | {
                type: "chips";
                items: string[];
                label?: string | undefined;
            })[];
        }, {
            type: "details";
            summary: string;
            blocks: ({
                type: "text";
                markdown: string;
            } | {
                type: "fields";
                items: {
                    value: string;
                    label: string;
                }[];
            } | {
                type: "link";
                label: string;
                href: string;
            } | {
                type: "chips";
                items: string[];
                label?: string | undefined;
            })[];
        }>, z.ZodEffects<z.ZodObject<{
            type: z.ZodLiteral<"diagram">;
            nodes: z.ZodArray<z.ZodEffects<z.ZodObject<{
                id: z.ZodString;
                label: z.ZodString;
                kind: z.ZodEnum<["agent", "system", "trigger"]>;
                systemScope: z.ZodOptional<z.ZodEnum<["internal", "external"]>>;
                status: z.ZodEnum<["ready", "needs_setup", "unverified"]>;
                detail: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }, {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }>, {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }, {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }>, "many">;
            edges: z.ZodArray<z.ZodObject<{
                from: z.ZodString;
                to: z.ZodString;
                kind: z.ZodEnum<["delegation", "read", "write", "sync", "trigger"]>;
                label: z.ZodString;
                status: z.ZodEnum<["ready", "needs_setup", "unverified"]>;
                detail: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }, {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }>, "many">;
        }, "strict", z.ZodTypeAny, {
            type: "diagram";
            nodes: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }[];
            edges: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }[];
        }, {
            type: "diagram";
            nodes: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }[];
            edges: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }[];
        }>, {
            type: "diagram";
            nodes: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }[];
            edges: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }[];
        }, {
            type: "diagram";
            nodes: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }[];
            edges: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }[];
        }>, z.ZodObject<{
            type: z.ZodLiteral<"portrait">;
            styles: z.ZodArray<z.ZodEnum<["photo", "illustrated", "character", "abstract", "house"]>, "many">;
            locked: z.ZodBoolean;
        }, "strict", z.ZodTypeAny, {
            type: "portrait";
            locked: boolean;
            styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
        }, {
            type: "portrait";
            locked: boolean;
            styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
        }>, z.ZodObject<{
            type: z.ZodLiteral<"image">;
            attachmentId: z.ZodString;
            alt: z.ZodString;
            caption: z.ZodOptional<z.ZodString>;
        }, "strict", z.ZodTypeAny, {
            type: "image";
            attachmentId: string;
            alt: string;
            caption?: string | undefined;
        }, {
            type: "image";
            attachmentId: string;
            alt: string;
            caption?: string | undefined;
        }>, z.ZodObject<{
            type: z.ZodLiteral<"link">;
            href: z.ZodEffects<z.ZodString, string, string>;
            label: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            type: "link";
            label: string;
            href: string;
        }, {
            type: "link";
            label: string;
            href: string;
        }>, z.ZodEffects<z.ZodObject<{
            type: z.ZodLiteral<"input">;
            key: z.ZodString;
            label: z.ZodString;
            showWhen: z.ZodOptional<z.ZodObject<{
                field: z.ZodString;
                equals: z.ZodUnion<[z.ZodBoolean, z.ZodString]>;
            }, "strict", z.ZodTypeAny, {
                equals: string | boolean;
                field: string;
            }, {
                equals: string | boolean;
                field: string;
            }>>;
            input: z.ZodEnum<["text", "textarea", "number", "select", "checkbox", "date"]>;
            maxLength: z.ZodOptional<z.ZodNumber>;
            required: z.ZodOptional<z.ZodBoolean>;
            placeholder: z.ZodOptional<z.ZodString>;
            options: z.ZodOptional<z.ZodArray<z.ZodObject<{
                value: z.ZodString;
                label: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                value: string;
                label: string;
            }, {
                value: string;
                label: string;
            }>, "many">>;
            default: z.ZodOptional<z.ZodUnion<[z.ZodString, z.ZodNumber, z.ZodBoolean]>>;
        }, "strict", z.ZodTypeAny, {
            type: "input";
            label: string;
            key: string;
            input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
            options?: {
                value: string;
                label: string;
            }[] | undefined;
            default?: string | number | boolean | undefined;
            showWhen?: {
                equals: string | boolean;
                field: string;
            } | undefined;
            maxLength?: number | undefined;
            required?: boolean | undefined;
            placeholder?: string | undefined;
        }, {
            type: "input";
            label: string;
            key: string;
            input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
            options?: {
                value: string;
                label: string;
            }[] | undefined;
            default?: string | number | boolean | undefined;
            showWhen?: {
                equals: string | boolean;
                field: string;
            } | undefined;
            maxLength?: number | undefined;
            required?: boolean | undefined;
            placeholder?: string | undefined;
        }>, {
            type: "input";
            label: string;
            key: string;
            input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
            options?: {
                value: string;
                label: string;
            }[] | undefined;
            default?: string | number | boolean | undefined;
            showWhen?: {
                equals: string | boolean;
                field: string;
            } | undefined;
            maxLength?: number | undefined;
            required?: boolean | undefined;
            placeholder?: string | undefined;
        }, {
            type: "input";
            label: string;
            key: string;
            input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
            options?: {
                value: string;
                label: string;
            }[] | undefined;
            default?: string | number | boolean | undefined;
            showWhen?: {
                equals: string | boolean;
                field: string;
            } | undefined;
            maxLength?: number | undefined;
            required?: boolean | undefined;
            placeholder?: string | undefined;
        }>, z.ZodEffects<z.ZodObject<{
            type: z.ZodLiteral<"choice">;
            key: z.ZodString;
            label: z.ZodString;
            mode: z.ZodEnum<["single", "multiple"]>;
            options: z.ZodArray<z.ZodObject<{
                value: z.ZodString;
                label: z.ZodString;
                description: z.ZodOptional<z.ZodString>;
            }, "strict", z.ZodTypeAny, {
                value: string;
                label: string;
                description?: string | undefined;
            }, {
                value: string;
                label: string;
                description?: string | undefined;
            }>, "many">;
            allowOwnAnswer: z.ZodOptional<z.ZodBoolean>;
        }, "strict", z.ZodTypeAny, {
            options: {
                value: string;
                label: string;
                description?: string | undefined;
            }[];
            type: "choice";
            label: string;
            key: string;
            mode: "single" | "multiple";
            allowOwnAnswer?: boolean | undefined;
        }, {
            options: {
                value: string;
                label: string;
                description?: string | undefined;
            }[];
            type: "choice";
            label: string;
            key: string;
            mode: "single" | "multiple";
            allowOwnAnswer?: boolean | undefined;
        }>, {
            options: {
                value: string;
                label: string;
                description?: string | undefined;
            }[];
            type: "choice";
            label: string;
            key: string;
            mode: "single" | "multiple";
            allowOwnAnswer?: boolean | undefined;
        }, {
            options: {
                value: string;
                label: string;
                description?: string | undefined;
            }[];
            type: "choice";
            label: string;
            key: string;
            mode: "single" | "multiple";
            allowOwnAnswer?: boolean | undefined;
        }>, z.ZodObject<{
            type: z.ZodLiteral<"secret">;
            key: z.ZodString;
            label: z.ZodString;
            help: z.ZodOptional<z.ZodString>;
            destination: z.ZodUnion<[z.ZodEffects<z.ZodObject<{
                kind: z.ZodLiteral<"vault_secret">;
                name: z.ZodString;
                description: z.ZodOptional<z.ZodString>;
                provider: z.ZodOptional<z.ZodString>;
                scopeType: z.ZodDefault<z.ZodEnum<["personal", "team", "project", "organization"]>>;
                scopeId: z.ZodOptional<z.ZodString>;
                redactMessageId: z.ZodOptional<z.ZodString>;
            }, "strict", z.ZodTypeAny, {
                kind: "vault_secret";
                name: string;
                scopeType: "team" | "organization" | "project" | "personal";
                provider?: string | undefined;
                description?: string | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            }, {
                kind: "vault_secret";
                name: string;
                provider?: string | undefined;
                description?: string | undefined;
                scopeType?: "team" | "organization" | "project" | "personal" | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            }>, {
                kind: "vault_secret";
                name: string;
                scopeType: "team" | "organization" | "project" | "personal";
                provider?: string | undefined;
                description?: string | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            }, {
                kind: "vault_secret";
                name: string;
                provider?: string | undefined;
                description?: string | undefined;
                scopeType?: "team" | "organization" | "project" | "personal" | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            }>, z.ZodObject<{
                kind: z.ZodLiteral<"connector_credential">;
                instanceId: z.ZodString;
                shared: z.ZodOptional<z.ZodBoolean>;
            }, "strict", z.ZodTypeAny, {
                kind: "connector_credential";
                instanceId: string;
                shared?: boolean | undefined;
            }, {
                kind: "connector_credential";
                instanceId: string;
                shared?: boolean | undefined;
            }>, z.ZodEffects<z.ZodObject<{
                kind: z.ZodLiteral<"dashboard_source_credential">;
                sourceId: z.ZodString;
                mode: z.ZodEnum<["bearer", "header"]>;
                headerName: z.ZodOptional<z.ZodString>;
            }, "strict", z.ZodTypeAny, {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            }, {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            }>, {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            }, {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            }>, z.ZodEffects<z.ZodObject<{
                kind: z.ZodLiteral<"browserbase_connection">;
                scope: z.ZodDefault<z.ZodEnum<["user", "team", "organization"]>>;
                teamId: z.ZodOptional<z.ZodString>;
            }, "strict", z.ZodTypeAny, {
                kind: "browserbase_connection";
                scope: "user" | "team" | "organization";
                teamId?: string | undefined;
            }, {
                kind: "browserbase_connection";
                teamId?: string | undefined;
                scope?: "user" | "team" | "organization" | undefined;
            }>, {
                kind: "browserbase_connection";
                scope: "user" | "team" | "organization";
                teamId?: string | undefined;
            }, {
                kind: "browserbase_connection";
                teamId?: string | undefined;
                scope?: "user" | "team" | "organization" | undefined;
            }>, z.ZodObject<{
                kind: z.ZodLiteral<"browser_field">;
                agentBrowserId: z.ZodString;
                origin: z.ZodEffects<z.ZodString, string, string>;
            }, "strict", z.ZodTypeAny, {
                kind: "browser_field";
                origin: string;
                agentBrowserId: string;
            }, {
                kind: "browser_field";
                origin: string;
                agentBrowserId: string;
            }>]>;
        }, "strict", z.ZodTypeAny, {
            type: "secret";
            label: string;
            key: string;
            destination: {
                kind: "vault_secret";
                name: string;
                scopeType: "team" | "organization" | "project" | "personal";
                provider?: string | undefined;
                description?: string | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            } | {
                kind: "connector_credential";
                instanceId: string;
                shared?: boolean | undefined;
            } | {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            } | {
                kind: "browserbase_connection";
                scope: "user" | "team" | "organization";
                teamId?: string | undefined;
            } | {
                kind: "browser_field";
                origin: string;
                agentBrowserId: string;
            };
            help?: string | undefined;
        }, {
            type: "secret";
            label: string;
            key: string;
            destination: {
                kind: "vault_secret";
                name: string;
                provider?: string | undefined;
                description?: string | undefined;
                scopeType?: "team" | "organization" | "project" | "personal" | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            } | {
                kind: "connector_credential";
                instanceId: string;
                shared?: boolean | undefined;
            } | {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            } | {
                kind: "browserbase_connection";
                teamId?: string | undefined;
                scope?: "user" | "team" | "organization" | undefined;
            } | {
                kind: "browser_field";
                origin: string;
                agentBrowserId: string;
            };
            help?: string | undefined;
        }>]>, "many">;
        actions: z.ZodArray<z.ZodEffects<z.ZodObject<{
            key: z.ZodString;
            label: z.ZodString;
            style: z.ZodEnum<["primary", "secondary", "danger"]>;
            submits: z.ZodBoolean;
            collectsValues: z.ZodOptional<z.ZodBoolean>;
            href: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        }, "strict", z.ZodTypeAny, {
            label: string;
            style: "primary" | "secondary" | "danger";
            key: string;
            submits: boolean;
            href?: string | undefined;
            collectsValues?: boolean | undefined;
        }, {
            label: string;
            style: "primary" | "secondary" | "danger";
            key: string;
            submits: boolean;
            href?: string | undefined;
            collectsValues?: boolean | undefined;
        }>, {
            label: string;
            style: "primary" | "secondary" | "danger";
            key: string;
            submits: boolean;
            href?: string | undefined;
            collectsValues?: boolean | undefined;
        }, {
            label: string;
            style: "primary" | "secondary" | "danger";
            key: string;
            submits: boolean;
            href?: string | undefined;
            collectsValues?: boolean | undefined;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        title: string;
        schemaVersion: 1;
        actions: {
            label: string;
            style: "primary" | "secondary" | "danger";
            key: string;
            submits: boolean;
            href?: string | undefined;
            collectsValues?: boolean | undefined;
        }[];
        blocks: ({
            options: {
                value: string;
                label: string;
                description?: string | undefined;
            }[];
            type: "choice";
            label: string;
            key: string;
            mode: "single" | "multiple";
            allowOwnAnswer?: boolean | undefined;
        } | {
            type: "diagram";
            nodes: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }[];
            edges: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }[];
        } | {
            type: "portrait";
            locked: boolean;
            styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
        } | {
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "image";
            attachmentId: string;
            alt: string;
            caption?: string | undefined;
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        } | {
            type: "details";
            summary: string;
            blocks: ({
                type: "text";
                markdown: string;
            } | {
                type: "fields";
                items: {
                    value: string;
                    label: string;
                }[];
            } | {
                type: "link";
                label: string;
                href: string;
            } | {
                type: "chips";
                items: string[];
                label?: string | undefined;
            })[];
        } | {
            type: "input";
            label: string;
            key: string;
            input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
            options?: {
                value: string;
                label: string;
            }[] | undefined;
            default?: string | number | boolean | undefined;
            showWhen?: {
                equals: string | boolean;
                field: string;
            } | undefined;
            maxLength?: number | undefined;
            required?: boolean | undefined;
            placeholder?: string | undefined;
        } | {
            type: "secret";
            label: string;
            key: string;
            destination: {
                kind: "vault_secret";
                name: string;
                scopeType: "team" | "organization" | "project" | "personal";
                provider?: string | undefined;
                description?: string | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            } | {
                kind: "connector_credential";
                instanceId: string;
                shared?: boolean | undefined;
            } | {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            } | {
                kind: "browserbase_connection";
                scope: "user" | "team" | "organization";
                teamId?: string | undefined;
            } | {
                kind: "browser_field";
                origin: string;
                agentBrowserId: string;
            };
            help?: string | undefined;
        })[];
        message?: string | undefined;
        service?: {
            label: string;
            key: string;
        } | undefined;
        subtitle?: string | undefined;
    }, {
        title: string;
        schemaVersion: 1;
        actions: {
            label: string;
            style: "primary" | "secondary" | "danger";
            key: string;
            submits: boolean;
            href?: string | undefined;
            collectsValues?: boolean | undefined;
        }[];
        blocks: ({
            options: {
                value: string;
                label: string;
                description?: string | undefined;
            }[];
            type: "choice";
            label: string;
            key: string;
            mode: "single" | "multiple";
            allowOwnAnswer?: boolean | undefined;
        } | {
            type: "diagram";
            nodes: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }[];
            edges: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }[];
        } | {
            type: "portrait";
            locked: boolean;
            styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
        } | {
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "image";
            attachmentId: string;
            alt: string;
            caption?: string | undefined;
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        } | {
            type: "details";
            summary: string;
            blocks: ({
                type: "text";
                markdown: string;
            } | {
                type: "fields";
                items: {
                    value: string;
                    label: string;
                }[];
            } | {
                type: "link";
                label: string;
                href: string;
            } | {
                type: "chips";
                items: string[];
                label?: string | undefined;
            })[];
        } | {
            type: "input";
            label: string;
            key: string;
            input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
            options?: {
                value: string;
                label: string;
            }[] | undefined;
            default?: string | number | boolean | undefined;
            showWhen?: {
                equals: string | boolean;
                field: string;
            } | undefined;
            maxLength?: number | undefined;
            required?: boolean | undefined;
            placeholder?: string | undefined;
        } | {
            type: "secret";
            label: string;
            key: string;
            destination: {
                kind: "vault_secret";
                name: string;
                provider?: string | undefined;
                description?: string | undefined;
                scopeType?: "team" | "organization" | "project" | "personal" | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            } | {
                kind: "connector_credential";
                instanceId: string;
                shared?: boolean | undefined;
            } | {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            } | {
                kind: "browserbase_connection";
                teamId?: string | undefined;
                scope?: "user" | "team" | "organization" | undefined;
            } | {
                kind: "browser_field";
                origin: string;
                agentBrowserId: string;
            };
            help?: string | undefined;
        })[];
        message?: string | undefined;
        service?: {
            label: string;
            key: string;
        } | undefined;
        subtitle?: string | undefined;
    }>, {
        title: string;
        schemaVersion: 1;
        actions: {
            label: string;
            style: "primary" | "secondary" | "danger";
            key: string;
            submits: boolean;
            href?: string | undefined;
            collectsValues?: boolean | undefined;
        }[];
        blocks: ({
            options: {
                value: string;
                label: string;
                description?: string | undefined;
            }[];
            type: "choice";
            label: string;
            key: string;
            mode: "single" | "multiple";
            allowOwnAnswer?: boolean | undefined;
        } | {
            type: "diagram";
            nodes: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }[];
            edges: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }[];
        } | {
            type: "portrait";
            locked: boolean;
            styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
        } | {
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "image";
            attachmentId: string;
            alt: string;
            caption?: string | undefined;
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        } | {
            type: "details";
            summary: string;
            blocks: ({
                type: "text";
                markdown: string;
            } | {
                type: "fields";
                items: {
                    value: string;
                    label: string;
                }[];
            } | {
                type: "link";
                label: string;
                href: string;
            } | {
                type: "chips";
                items: string[];
                label?: string | undefined;
            })[];
        } | {
            type: "input";
            label: string;
            key: string;
            input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
            options?: {
                value: string;
                label: string;
            }[] | undefined;
            default?: string | number | boolean | undefined;
            showWhen?: {
                equals: string | boolean;
                field: string;
            } | undefined;
            maxLength?: number | undefined;
            required?: boolean | undefined;
            placeholder?: string | undefined;
        } | {
            type: "secret";
            label: string;
            key: string;
            destination: {
                kind: "vault_secret";
                name: string;
                scopeType: "team" | "organization" | "project" | "personal";
                provider?: string | undefined;
                description?: string | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            } | {
                kind: "connector_credential";
                instanceId: string;
                shared?: boolean | undefined;
            } | {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            } | {
                kind: "browserbase_connection";
                scope: "user" | "team" | "organization";
                teamId?: string | undefined;
            } | {
                kind: "browser_field";
                origin: string;
                agentBrowserId: string;
            };
            help?: string | undefined;
        })[];
        message?: string | undefined;
        service?: {
            label: string;
            key: string;
        } | undefined;
        subtitle?: string | undefined;
    }, {
        title: string;
        schemaVersion: 1;
        actions: {
            label: string;
            style: "primary" | "secondary" | "danger";
            key: string;
            submits: boolean;
            href?: string | undefined;
            collectsValues?: boolean | undefined;
        }[];
        blocks: ({
            options: {
                value: string;
                label: string;
                description?: string | undefined;
            }[];
            type: "choice";
            label: string;
            key: string;
            mode: "single" | "multiple";
            allowOwnAnswer?: boolean | undefined;
        } | {
            type: "diagram";
            nodes: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }[];
            edges: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }[];
        } | {
            type: "portrait";
            locked: boolean;
            styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
        } | {
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "image";
            attachmentId: string;
            alt: string;
            caption?: string | undefined;
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        } | {
            type: "details";
            summary: string;
            blocks: ({
                type: "text";
                markdown: string;
            } | {
                type: "fields";
                items: {
                    value: string;
                    label: string;
                }[];
            } | {
                type: "link";
                label: string;
                href: string;
            } | {
                type: "chips";
                items: string[];
                label?: string | undefined;
            })[];
        } | {
            type: "input";
            label: string;
            key: string;
            input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
            options?: {
                value: string;
                label: string;
            }[] | undefined;
            default?: string | number | boolean | undefined;
            showWhen?: {
                equals: string | boolean;
                field: string;
            } | undefined;
            maxLength?: number | undefined;
            required?: boolean | undefined;
            placeholder?: string | undefined;
        } | {
            type: "secret";
            label: string;
            key: string;
            destination: {
                kind: "vault_secret";
                name: string;
                provider?: string | undefined;
                description?: string | undefined;
                scopeType?: "team" | "organization" | "project" | "personal" | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            } | {
                kind: "connector_credential";
                instanceId: string;
                shared?: boolean | undefined;
            } | {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            } | {
                kind: "browserbase_connection";
                teamId?: string | undefined;
                scope?: "user" | "team" | "organization" | undefined;
            } | {
                kind: "browser_field";
                origin: string;
                agentBrowserId: string;
            };
            help?: string | undefined;
        })[];
        message?: string | undefined;
        service?: {
            label: string;
            key: string;
        } | undefined;
        subtitle?: string | undefined;
    }>>, z.ZodEffects<z.ZodObject<{
        schemaVersion: z.ZodLiteral<1>;
        service: z.ZodOptional<z.ZodObject<{
            key: z.ZodString;
            label: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            label: string;
            key: string;
        }, {
            label: string;
            key: string;
        }>>;
        title: z.ZodString;
        subtitle: z.ZodOptional<z.ZodString>;
        /**
         * What the agent would otherwise have said in a separate chat message,
         * carried inside the card so a decision arrives as one message rather than
         * prose followed by a card. Rendered above the card's header, in the same
         * bubble, with the actions still at the bottom. Optional: a card posted
         * before this field existed, or one that needs no covering note, is
         * unchanged.
         */
        message: z.ZodOptional<z.ZodString>;
        blocks: z.ZodArray<z.ZodUnion<[z.ZodObject<{
            type: z.ZodLiteral<"text">;
            markdown: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            type: "text";
            markdown: string;
        }, {
            type: "text";
            markdown: string;
        }>, z.ZodObject<{
            type: z.ZodLiteral<"fields">;
            items: z.ZodArray<z.ZodObject<{
                label: z.ZodString;
                value: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                value: string;
                label: string;
            }, {
                value: string;
                label: string;
            }>, "many">;
        }, "strict", z.ZodTypeAny, {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        }, {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        }>, z.ZodObject<{
            type: z.ZodLiteral<"chips">;
            label: z.ZodOptional<z.ZodString>;
            items: z.ZodArray<z.ZodString, "many">;
        }, "strict", z.ZodTypeAny, {
            type: "chips";
            items: string[];
            label?: string | undefined;
        }, {
            type: "chips";
            items: string[];
            label?: string | undefined;
        }>, z.ZodObject<{
            type: z.ZodLiteral<"details">;
            /** The closed row's label. It must say what opening it shows. */
            summary: z.ZodString;
            blocks: z.ZodArray<z.ZodUnion<[z.ZodObject<{
                type: z.ZodLiteral<"text">;
                markdown: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                type: "text";
                markdown: string;
            }, {
                type: "text";
                markdown: string;
            }>, z.ZodObject<{
                type: z.ZodLiteral<"fields">;
                items: z.ZodArray<z.ZodObject<{
                    label: z.ZodString;
                    value: z.ZodString;
                }, "strict", z.ZodTypeAny, {
                    value: string;
                    label: string;
                }, {
                    value: string;
                    label: string;
                }>, "many">;
            }, "strict", z.ZodTypeAny, {
                type: "fields";
                items: {
                    value: string;
                    label: string;
                }[];
            }, {
                type: "fields";
                items: {
                    value: string;
                    label: string;
                }[];
            }>, z.ZodObject<{
                type: z.ZodLiteral<"chips">;
                label: z.ZodOptional<z.ZodString>;
                items: z.ZodArray<z.ZodString, "many">;
            }, "strict", z.ZodTypeAny, {
                type: "chips";
                items: string[];
                label?: string | undefined;
            }, {
                type: "chips";
                items: string[];
                label?: string | undefined;
            }>, z.ZodObject<{
                type: z.ZodLiteral<"link">;
                href: z.ZodEffects<z.ZodString, string, string>;
                label: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                type: "link";
                label: string;
                href: string;
            }, {
                type: "link";
                label: string;
                href: string;
            }>]>, "many">;
        }, "strict", z.ZodTypeAny, {
            type: "details";
            summary: string;
            blocks: ({
                type: "text";
                markdown: string;
            } | {
                type: "fields";
                items: {
                    value: string;
                    label: string;
                }[];
            } | {
                type: "link";
                label: string;
                href: string;
            } | {
                type: "chips";
                items: string[];
                label?: string | undefined;
            })[];
        }, {
            type: "details";
            summary: string;
            blocks: ({
                type: "text";
                markdown: string;
            } | {
                type: "fields";
                items: {
                    value: string;
                    label: string;
                }[];
            } | {
                type: "link";
                label: string;
                href: string;
            } | {
                type: "chips";
                items: string[];
                label?: string | undefined;
            })[];
        }>, z.ZodEffects<z.ZodObject<{
            type: z.ZodLiteral<"diagram">;
            nodes: z.ZodArray<z.ZodEffects<z.ZodObject<{
                id: z.ZodString;
                label: z.ZodString;
                kind: z.ZodEnum<["agent", "system", "trigger"]>;
                systemScope: z.ZodOptional<z.ZodEnum<["internal", "external"]>>;
                status: z.ZodEnum<["ready", "needs_setup", "unverified"]>;
                detail: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }, {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }>, {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }, {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }>, "many">;
            edges: z.ZodArray<z.ZodObject<{
                from: z.ZodString;
                to: z.ZodString;
                kind: z.ZodEnum<["delegation", "read", "write", "sync", "trigger"]>;
                label: z.ZodString;
                status: z.ZodEnum<["ready", "needs_setup", "unverified"]>;
                detail: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }, {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }>, "many">;
        }, "strict", z.ZodTypeAny, {
            type: "diagram";
            nodes: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }[];
            edges: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }[];
        }, {
            type: "diagram";
            nodes: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }[];
            edges: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }[];
        }>, {
            type: "diagram";
            nodes: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }[];
            edges: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }[];
        }, {
            type: "diagram";
            nodes: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }[];
            edges: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }[];
        }>, z.ZodObject<{
            type: z.ZodLiteral<"portrait">;
            styles: z.ZodArray<z.ZodEnum<["photo", "illustrated", "character", "abstract", "house"]>, "many">;
            locked: z.ZodBoolean;
        }, "strict", z.ZodTypeAny, {
            type: "portrait";
            locked: boolean;
            styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
        }, {
            type: "portrait";
            locked: boolean;
            styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
        }>, z.ZodObject<{
            type: z.ZodLiteral<"image">;
            attachmentId: z.ZodString;
            alt: z.ZodString;
            caption: z.ZodOptional<z.ZodString>;
        }, "strict", z.ZodTypeAny, {
            type: "image";
            attachmentId: string;
            alt: string;
            caption?: string | undefined;
        }, {
            type: "image";
            attachmentId: string;
            alt: string;
            caption?: string | undefined;
        }>, z.ZodObject<{
            type: z.ZodLiteral<"link">;
            href: z.ZodEffects<z.ZodString, string, string>;
            label: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            type: "link";
            label: string;
            href: string;
        }, {
            type: "link";
            label: string;
            href: string;
        }>, z.ZodEffects<z.ZodObject<{
            type: z.ZodLiteral<"input">;
            key: z.ZodString;
            label: z.ZodString;
            showWhen: z.ZodOptional<z.ZodObject<{
                field: z.ZodString;
                equals: z.ZodUnion<[z.ZodBoolean, z.ZodString]>;
            }, "strict", z.ZodTypeAny, {
                equals: string | boolean;
                field: string;
            }, {
                equals: string | boolean;
                field: string;
            }>>;
            input: z.ZodEnum<["text", "textarea", "number", "select", "checkbox", "date"]>;
            maxLength: z.ZodOptional<z.ZodNumber>;
            required: z.ZodOptional<z.ZodBoolean>;
            placeholder: z.ZodOptional<z.ZodString>;
            options: z.ZodOptional<z.ZodArray<z.ZodObject<{
                value: z.ZodString;
                label: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                value: string;
                label: string;
            }, {
                value: string;
                label: string;
            }>, "many">>;
            default: z.ZodOptional<z.ZodUnion<[z.ZodString, z.ZodNumber, z.ZodBoolean]>>;
        }, "strict", z.ZodTypeAny, {
            type: "input";
            label: string;
            key: string;
            input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
            options?: {
                value: string;
                label: string;
            }[] | undefined;
            default?: string | number | boolean | undefined;
            showWhen?: {
                equals: string | boolean;
                field: string;
            } | undefined;
            maxLength?: number | undefined;
            required?: boolean | undefined;
            placeholder?: string | undefined;
        }, {
            type: "input";
            label: string;
            key: string;
            input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
            options?: {
                value: string;
                label: string;
            }[] | undefined;
            default?: string | number | boolean | undefined;
            showWhen?: {
                equals: string | boolean;
                field: string;
            } | undefined;
            maxLength?: number | undefined;
            required?: boolean | undefined;
            placeholder?: string | undefined;
        }>, {
            type: "input";
            label: string;
            key: string;
            input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
            options?: {
                value: string;
                label: string;
            }[] | undefined;
            default?: string | number | boolean | undefined;
            showWhen?: {
                equals: string | boolean;
                field: string;
            } | undefined;
            maxLength?: number | undefined;
            required?: boolean | undefined;
            placeholder?: string | undefined;
        }, {
            type: "input";
            label: string;
            key: string;
            input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
            options?: {
                value: string;
                label: string;
            }[] | undefined;
            default?: string | number | boolean | undefined;
            showWhen?: {
                equals: string | boolean;
                field: string;
            } | undefined;
            maxLength?: number | undefined;
            required?: boolean | undefined;
            placeholder?: string | undefined;
        }>, z.ZodEffects<z.ZodObject<{
            type: z.ZodLiteral<"choice">;
            key: z.ZodString;
            label: z.ZodString;
            mode: z.ZodEnum<["single", "multiple"]>;
            options: z.ZodArray<z.ZodObject<{
                value: z.ZodString;
                label: z.ZodString;
                description: z.ZodOptional<z.ZodString>;
            }, "strict", z.ZodTypeAny, {
                value: string;
                label: string;
                description?: string | undefined;
            }, {
                value: string;
                label: string;
                description?: string | undefined;
            }>, "many">;
            allowOwnAnswer: z.ZodOptional<z.ZodBoolean>;
        }, "strict", z.ZodTypeAny, {
            options: {
                value: string;
                label: string;
                description?: string | undefined;
            }[];
            type: "choice";
            label: string;
            key: string;
            mode: "single" | "multiple";
            allowOwnAnswer?: boolean | undefined;
        }, {
            options: {
                value: string;
                label: string;
                description?: string | undefined;
            }[];
            type: "choice";
            label: string;
            key: string;
            mode: "single" | "multiple";
            allowOwnAnswer?: boolean | undefined;
        }>, {
            options: {
                value: string;
                label: string;
                description?: string | undefined;
            }[];
            type: "choice";
            label: string;
            key: string;
            mode: "single" | "multiple";
            allowOwnAnswer?: boolean | undefined;
        }, {
            options: {
                value: string;
                label: string;
                description?: string | undefined;
            }[];
            type: "choice";
            label: string;
            key: string;
            mode: "single" | "multiple";
            allowOwnAnswer?: boolean | undefined;
        }>, z.ZodObject<{
            type: z.ZodLiteral<"secret">;
            key: z.ZodString;
            label: z.ZodString;
            help: z.ZodOptional<z.ZodString>;
            destination: z.ZodUnion<[z.ZodEffects<z.ZodObject<{
                kind: z.ZodLiteral<"vault_secret">;
                name: z.ZodString;
                description: z.ZodOptional<z.ZodString>;
                provider: z.ZodOptional<z.ZodString>;
                scopeType: z.ZodDefault<z.ZodEnum<["personal", "team", "project", "organization"]>>;
                scopeId: z.ZodOptional<z.ZodString>;
                redactMessageId: z.ZodOptional<z.ZodString>;
            }, "strict", z.ZodTypeAny, {
                kind: "vault_secret";
                name: string;
                scopeType: "team" | "organization" | "project" | "personal";
                provider?: string | undefined;
                description?: string | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            }, {
                kind: "vault_secret";
                name: string;
                provider?: string | undefined;
                description?: string | undefined;
                scopeType?: "team" | "organization" | "project" | "personal" | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            }>, {
                kind: "vault_secret";
                name: string;
                scopeType: "team" | "organization" | "project" | "personal";
                provider?: string | undefined;
                description?: string | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            }, {
                kind: "vault_secret";
                name: string;
                provider?: string | undefined;
                description?: string | undefined;
                scopeType?: "team" | "organization" | "project" | "personal" | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            }>, z.ZodObject<{
                kind: z.ZodLiteral<"connector_credential">;
                instanceId: z.ZodString;
                shared: z.ZodOptional<z.ZodBoolean>;
            }, "strict", z.ZodTypeAny, {
                kind: "connector_credential";
                instanceId: string;
                shared?: boolean | undefined;
            }, {
                kind: "connector_credential";
                instanceId: string;
                shared?: boolean | undefined;
            }>, z.ZodEffects<z.ZodObject<{
                kind: z.ZodLiteral<"dashboard_source_credential">;
                sourceId: z.ZodString;
                mode: z.ZodEnum<["bearer", "header"]>;
                headerName: z.ZodOptional<z.ZodString>;
            }, "strict", z.ZodTypeAny, {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            }, {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            }>, {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            }, {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            }>, z.ZodEffects<z.ZodObject<{
                kind: z.ZodLiteral<"browserbase_connection">;
                scope: z.ZodDefault<z.ZodEnum<["user", "team", "organization"]>>;
                teamId: z.ZodOptional<z.ZodString>;
            }, "strict", z.ZodTypeAny, {
                kind: "browserbase_connection";
                scope: "user" | "team" | "organization";
                teamId?: string | undefined;
            }, {
                kind: "browserbase_connection";
                teamId?: string | undefined;
                scope?: "user" | "team" | "organization" | undefined;
            }>, {
                kind: "browserbase_connection";
                scope: "user" | "team" | "organization";
                teamId?: string | undefined;
            }, {
                kind: "browserbase_connection";
                teamId?: string | undefined;
                scope?: "user" | "team" | "organization" | undefined;
            }>, z.ZodObject<{
                kind: z.ZodLiteral<"browser_field">;
                agentBrowserId: z.ZodString;
                origin: z.ZodEffects<z.ZodString, string, string>;
            }, "strict", z.ZodTypeAny, {
                kind: "browser_field";
                origin: string;
                agentBrowserId: string;
            }, {
                kind: "browser_field";
                origin: string;
                agentBrowserId: string;
            }>]>;
        }, "strict", z.ZodTypeAny, {
            type: "secret";
            label: string;
            key: string;
            destination: {
                kind: "vault_secret";
                name: string;
                scopeType: "team" | "organization" | "project" | "personal";
                provider?: string | undefined;
                description?: string | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            } | {
                kind: "connector_credential";
                instanceId: string;
                shared?: boolean | undefined;
            } | {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            } | {
                kind: "browserbase_connection";
                scope: "user" | "team" | "organization";
                teamId?: string | undefined;
            } | {
                kind: "browser_field";
                origin: string;
                agentBrowserId: string;
            };
            help?: string | undefined;
        }, {
            type: "secret";
            label: string;
            key: string;
            destination: {
                kind: "vault_secret";
                name: string;
                provider?: string | undefined;
                description?: string | undefined;
                scopeType?: "team" | "organization" | "project" | "personal" | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            } | {
                kind: "connector_credential";
                instanceId: string;
                shared?: boolean | undefined;
            } | {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            } | {
                kind: "browserbase_connection";
                teamId?: string | undefined;
                scope?: "user" | "team" | "organization" | undefined;
            } | {
                kind: "browser_field";
                origin: string;
                agentBrowserId: string;
            };
            help?: string | undefined;
        }>]>, "many">;
        actions: z.ZodArray<z.ZodEffects<z.ZodObject<{
            key: z.ZodString;
            label: z.ZodString;
            style: z.ZodEnum<["primary", "secondary", "danger"]>;
            submits: z.ZodBoolean;
            collectsValues: z.ZodOptional<z.ZodBoolean>;
            href: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        }, "strict", z.ZodTypeAny, {
            label: string;
            style: "primary" | "secondary" | "danger";
            key: string;
            submits: boolean;
            href?: string | undefined;
            collectsValues?: boolean | undefined;
        }, {
            label: string;
            style: "primary" | "secondary" | "danger";
            key: string;
            submits: boolean;
            href?: string | undefined;
            collectsValues?: boolean | undefined;
        }>, {
            label: string;
            style: "primary" | "secondary" | "danger";
            key: string;
            submits: boolean;
            href?: string | undefined;
            collectsValues?: boolean | undefined;
        }, {
            label: string;
            style: "primary" | "secondary" | "danger";
            key: string;
            submits: boolean;
            href?: string | undefined;
            collectsValues?: boolean | undefined;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        title: string;
        schemaVersion: 1;
        actions: {
            label: string;
            style: "primary" | "secondary" | "danger";
            key: string;
            submits: boolean;
            href?: string | undefined;
            collectsValues?: boolean | undefined;
        }[];
        blocks: ({
            options: {
                value: string;
                label: string;
                description?: string | undefined;
            }[];
            type: "choice";
            label: string;
            key: string;
            mode: "single" | "multiple";
            allowOwnAnswer?: boolean | undefined;
        } | {
            type: "diagram";
            nodes: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }[];
            edges: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }[];
        } | {
            type: "portrait";
            locked: boolean;
            styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
        } | {
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "image";
            attachmentId: string;
            alt: string;
            caption?: string | undefined;
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        } | {
            type: "details";
            summary: string;
            blocks: ({
                type: "text";
                markdown: string;
            } | {
                type: "fields";
                items: {
                    value: string;
                    label: string;
                }[];
            } | {
                type: "link";
                label: string;
                href: string;
            } | {
                type: "chips";
                items: string[];
                label?: string | undefined;
            })[];
        } | {
            type: "input";
            label: string;
            key: string;
            input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
            options?: {
                value: string;
                label: string;
            }[] | undefined;
            default?: string | number | boolean | undefined;
            showWhen?: {
                equals: string | boolean;
                field: string;
            } | undefined;
            maxLength?: number | undefined;
            required?: boolean | undefined;
            placeholder?: string | undefined;
        } | {
            type: "secret";
            label: string;
            key: string;
            destination: {
                kind: "vault_secret";
                name: string;
                scopeType: "team" | "organization" | "project" | "personal";
                provider?: string | undefined;
                description?: string | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            } | {
                kind: "connector_credential";
                instanceId: string;
                shared?: boolean | undefined;
            } | {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            } | {
                kind: "browserbase_connection";
                scope: "user" | "team" | "organization";
                teamId?: string | undefined;
            } | {
                kind: "browser_field";
                origin: string;
                agentBrowserId: string;
            };
            help?: string | undefined;
        })[];
        message?: string | undefined;
        service?: {
            label: string;
            key: string;
        } | undefined;
        subtitle?: string | undefined;
    }, {
        title: string;
        schemaVersion: 1;
        actions: {
            label: string;
            style: "primary" | "secondary" | "danger";
            key: string;
            submits: boolean;
            href?: string | undefined;
            collectsValues?: boolean | undefined;
        }[];
        blocks: ({
            options: {
                value: string;
                label: string;
                description?: string | undefined;
            }[];
            type: "choice";
            label: string;
            key: string;
            mode: "single" | "multiple";
            allowOwnAnswer?: boolean | undefined;
        } | {
            type: "diagram";
            nodes: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }[];
            edges: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }[];
        } | {
            type: "portrait";
            locked: boolean;
            styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
        } | {
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "image";
            attachmentId: string;
            alt: string;
            caption?: string | undefined;
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        } | {
            type: "details";
            summary: string;
            blocks: ({
                type: "text";
                markdown: string;
            } | {
                type: "fields";
                items: {
                    value: string;
                    label: string;
                }[];
            } | {
                type: "link";
                label: string;
                href: string;
            } | {
                type: "chips";
                items: string[];
                label?: string | undefined;
            })[];
        } | {
            type: "input";
            label: string;
            key: string;
            input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
            options?: {
                value: string;
                label: string;
            }[] | undefined;
            default?: string | number | boolean | undefined;
            showWhen?: {
                equals: string | boolean;
                field: string;
            } | undefined;
            maxLength?: number | undefined;
            required?: boolean | undefined;
            placeholder?: string | undefined;
        } | {
            type: "secret";
            label: string;
            key: string;
            destination: {
                kind: "vault_secret";
                name: string;
                provider?: string | undefined;
                description?: string | undefined;
                scopeType?: "team" | "organization" | "project" | "personal" | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            } | {
                kind: "connector_credential";
                instanceId: string;
                shared?: boolean | undefined;
            } | {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            } | {
                kind: "browserbase_connection";
                teamId?: string | undefined;
                scope?: "user" | "team" | "organization" | undefined;
            } | {
                kind: "browser_field";
                origin: string;
                agentBrowserId: string;
            };
            help?: string | undefined;
        })[];
        message?: string | undefined;
        service?: {
            label: string;
            key: string;
        } | undefined;
        subtitle?: string | undefined;
    }>, {
        title: string;
        schemaVersion: 1;
        actions: {
            label: string;
            style: "primary" | "secondary" | "danger";
            key: string;
            submits: boolean;
            href?: string | undefined;
            collectsValues?: boolean | undefined;
        }[];
        blocks: ({
            options: {
                value: string;
                label: string;
                description?: string | undefined;
            }[];
            type: "choice";
            label: string;
            key: string;
            mode: "single" | "multiple";
            allowOwnAnswer?: boolean | undefined;
        } | {
            type: "diagram";
            nodes: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }[];
            edges: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }[];
        } | {
            type: "portrait";
            locked: boolean;
            styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
        } | {
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "image";
            attachmentId: string;
            alt: string;
            caption?: string | undefined;
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        } | {
            type: "details";
            summary: string;
            blocks: ({
                type: "text";
                markdown: string;
            } | {
                type: "fields";
                items: {
                    value: string;
                    label: string;
                }[];
            } | {
                type: "link";
                label: string;
                href: string;
            } | {
                type: "chips";
                items: string[];
                label?: string | undefined;
            })[];
        } | {
            type: "input";
            label: string;
            key: string;
            input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
            options?: {
                value: string;
                label: string;
            }[] | undefined;
            default?: string | number | boolean | undefined;
            showWhen?: {
                equals: string | boolean;
                field: string;
            } | undefined;
            maxLength?: number | undefined;
            required?: boolean | undefined;
            placeholder?: string | undefined;
        } | {
            type: "secret";
            label: string;
            key: string;
            destination: {
                kind: "vault_secret";
                name: string;
                scopeType: "team" | "organization" | "project" | "personal";
                provider?: string | undefined;
                description?: string | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            } | {
                kind: "connector_credential";
                instanceId: string;
                shared?: boolean | undefined;
            } | {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            } | {
                kind: "browserbase_connection";
                scope: "user" | "team" | "organization";
                teamId?: string | undefined;
            } | {
                kind: "browser_field";
                origin: string;
                agentBrowserId: string;
            };
            help?: string | undefined;
        })[];
        message?: string | undefined;
        service?: {
            label: string;
            key: string;
        } | undefined;
        subtitle?: string | undefined;
    }, {
        title: string;
        schemaVersion: 1;
        actions: {
            label: string;
            style: "primary" | "secondary" | "danger";
            key: string;
            submits: boolean;
            href?: string | undefined;
            collectsValues?: boolean | undefined;
        }[];
        blocks: ({
            options: {
                value: string;
                label: string;
                description?: string | undefined;
            }[];
            type: "choice";
            label: string;
            key: string;
            mode: "single" | "multiple";
            allowOwnAnswer?: boolean | undefined;
        } | {
            type: "diagram";
            nodes: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }[];
            edges: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }[];
        } | {
            type: "portrait";
            locked: boolean;
            styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
        } | {
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "image";
            attachmentId: string;
            alt: string;
            caption?: string | undefined;
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        } | {
            type: "details";
            summary: string;
            blocks: ({
                type: "text";
                markdown: string;
            } | {
                type: "fields";
                items: {
                    value: string;
                    label: string;
                }[];
            } | {
                type: "link";
                label: string;
                href: string;
            } | {
                type: "chips";
                items: string[];
                label?: string | undefined;
            })[];
        } | {
            type: "input";
            label: string;
            key: string;
            input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
            options?: {
                value: string;
                label: string;
            }[] | undefined;
            default?: string | number | boolean | undefined;
            showWhen?: {
                equals: string | boolean;
                field: string;
            } | undefined;
            maxLength?: number | undefined;
            required?: boolean | undefined;
            placeholder?: string | undefined;
        } | {
            type: "secret";
            label: string;
            key: string;
            destination: {
                kind: "vault_secret";
                name: string;
                provider?: string | undefined;
                description?: string | undefined;
                scopeType?: "team" | "organization" | "project" | "personal" | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            } | {
                kind: "connector_credential";
                instanceId: string;
                shared?: boolean | undefined;
            } | {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            } | {
                kind: "browserbase_connection";
                teamId?: string | undefined;
                scope?: "user" | "team" | "organization" | undefined;
            } | {
                kind: "browser_field";
                origin: string;
                agentBrowserId: string;
            };
            help?: string | undefined;
        })[];
        message?: string | undefined;
        service?: {
            label: string;
            key: string;
        } | undefined;
        subtitle?: string | undefined;
    }>]>, {
        title: string;
        schemaVersion: 1;
        actions: {
            label: string;
            style: "primary" | "secondary" | "danger";
            key: string;
            submits: boolean;
            href?: string | undefined;
            collectsValues?: boolean | undefined;
        }[];
        blocks: ({
            options: {
                value: string;
                label: string;
                description?: string | undefined;
            }[];
            type: "choice";
            label: string;
            key: string;
            mode: "single" | "multiple";
            allowOwnAnswer?: boolean | undefined;
        } | {
            type: "diagram";
            nodes: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }[];
            edges: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }[];
        } | {
            type: "portrait";
            locked: boolean;
            styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
        } | {
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "image";
            attachmentId: string;
            alt: string;
            caption?: string | undefined;
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        } | {
            type: "details";
            summary: string;
            blocks: ({
                type: "text";
                markdown: string;
            } | {
                type: "fields";
                items: {
                    value: string;
                    label: string;
                }[];
            } | {
                type: "link";
                label: string;
                href: string;
            } | {
                type: "chips";
                items: string[];
                label?: string | undefined;
            })[];
        } | {
            type: "input";
            label: string;
            key: string;
            input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
            options?: {
                value: string;
                label: string;
            }[] | undefined;
            default?: string | number | boolean | undefined;
            showWhen?: {
                equals: string | boolean;
                field: string;
            } | undefined;
            maxLength?: number | undefined;
            required?: boolean | undefined;
            placeholder?: string | undefined;
        } | {
            type: "secret";
            label: string;
            key: string;
            destination: {
                kind: "vault_secret";
                name: string;
                scopeType: "team" | "organization" | "project" | "personal";
                provider?: string | undefined;
                description?: string | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            } | {
                kind: "connector_credential";
                instanceId: string;
                shared?: boolean | undefined;
            } | {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            } | {
                kind: "browserbase_connection";
                scope: "user" | "team" | "organization";
                teamId?: string | undefined;
            } | {
                kind: "browser_field";
                origin: string;
                agentBrowserId: string;
            };
            help?: string | undefined;
        })[];
        message?: string | undefined;
        service?: {
            label: string;
            key: string;
        } | undefined;
        subtitle?: string | undefined;
    }, {
        title: string;
        schemaVersion: 1;
        actions: {
            label: string;
            style: "primary" | "secondary" | "danger";
            key: string;
            submits: boolean;
            href?: string | undefined;
            collectsValues?: boolean | undefined;
        }[];
        blocks: ({
            options: {
                value: string;
                label: string;
                description?: string | undefined;
            }[];
            type: "choice";
            label: string;
            key: string;
            mode: "single" | "multiple";
            allowOwnAnswer?: boolean | undefined;
        } | {
            type: "diagram";
            nodes: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }[];
            edges: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }[];
        } | {
            type: "portrait";
            locked: boolean;
            styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
        } | {
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "image";
            attachmentId: string;
            alt: string;
            caption?: string | undefined;
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        } | {
            type: "details";
            summary: string;
            blocks: ({
                type: "text";
                markdown: string;
            } | {
                type: "fields";
                items: {
                    value: string;
                    label: string;
                }[];
            } | {
                type: "link";
                label: string;
                href: string;
            } | {
                type: "chips";
                items: string[];
                label?: string | undefined;
            })[];
        } | {
            type: "input";
            label: string;
            key: string;
            input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
            options?: {
                value: string;
                label: string;
            }[] | undefined;
            default?: string | number | boolean | undefined;
            showWhen?: {
                equals: string | boolean;
                field: string;
            } | undefined;
            maxLength?: number | undefined;
            required?: boolean | undefined;
            placeholder?: string | undefined;
        } | {
            type: "secret";
            label: string;
            key: string;
            destination: {
                kind: "vault_secret";
                name: string;
                provider?: string | undefined;
                description?: string | undefined;
                scopeType?: "team" | "organization" | "project" | "personal" | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            } | {
                kind: "connector_credential";
                instanceId: string;
                shared?: boolean | undefined;
            } | {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            } | {
                kind: "browserbase_connection";
                teamId?: string | undefined;
                scope?: "user" | "team" | "organization" | undefined;
            } | {
                kind: "browser_field";
                origin: string;
                agentBrowserId: string;
            };
            help?: string | undefined;
        })[];
        message?: string | undefined;
        service?: {
            label: string;
            key: string;
        } | undefined;
        subtitle?: string | undefined;
    } | {
        options: string[];
        title: string;
        macro: "choice.v1";
        submit: string;
        message?: string | undefined;
        multiple?: boolean | undefined;
    }>;
    respondents: z.ZodOptional<z.ZodUnion<[z.ZodLiteral<"requester">, z.ZodLiteral<"thread">, z.ZodObject<{
        userIds: z.ZodArray<z.ZodString, "many">;
    }, "strict", z.ZodTypeAny, {
        userIds: string[];
    }, {
        userIds: string[];
    }>]>>;
    wait: z.ZodOptional<z.ZodBoolean>;
    prepared: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodObject<{
        tool: z.ZodString;
        arguments: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    }, "strict", z.ZodTypeAny, {
        tool: string;
        arguments: Record<string, unknown>;
    }, {
        tool: string;
        arguments: Record<string, unknown>;
    }>>>;
    expiresIn: z.ZodOptional<z.ZodNumber>;
}, "strict", z.ZodTypeAny, {
    card: {
        title: string;
        schemaVersion: 1;
        actions: {
            label: string;
            style: "primary" | "secondary" | "danger";
            key: string;
            submits: boolean;
            href?: string | undefined;
            collectsValues?: boolean | undefined;
        }[];
        blocks: ({
            options: {
                value: string;
                label: string;
                description?: string | undefined;
            }[];
            type: "choice";
            label: string;
            key: string;
            mode: "single" | "multiple";
            allowOwnAnswer?: boolean | undefined;
        } | {
            type: "diagram";
            nodes: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }[];
            edges: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }[];
        } | {
            type: "portrait";
            locked: boolean;
            styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
        } | {
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "image";
            attachmentId: string;
            alt: string;
            caption?: string | undefined;
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        } | {
            type: "details";
            summary: string;
            blocks: ({
                type: "text";
                markdown: string;
            } | {
                type: "fields";
                items: {
                    value: string;
                    label: string;
                }[];
            } | {
                type: "link";
                label: string;
                href: string;
            } | {
                type: "chips";
                items: string[];
                label?: string | undefined;
            })[];
        } | {
            type: "input";
            label: string;
            key: string;
            input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
            options?: {
                value: string;
                label: string;
            }[] | undefined;
            default?: string | number | boolean | undefined;
            showWhen?: {
                equals: string | boolean;
                field: string;
            } | undefined;
            maxLength?: number | undefined;
            required?: boolean | undefined;
            placeholder?: string | undefined;
        } | {
            type: "secret";
            label: string;
            key: string;
            destination: {
                kind: "vault_secret";
                name: string;
                scopeType: "team" | "organization" | "project" | "personal";
                provider?: string | undefined;
                description?: string | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            } | {
                kind: "connector_credential";
                instanceId: string;
                shared?: boolean | undefined;
            } | {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            } | {
                kind: "browserbase_connection";
                scope: "user" | "team" | "organization";
                teamId?: string | undefined;
            } | {
                kind: "browser_field";
                origin: string;
                agentBrowserId: string;
            };
            help?: string | undefined;
        })[];
        message?: string | undefined;
        service?: {
            label: string;
            key: string;
        } | undefined;
        subtitle?: string | undefined;
    };
    wait?: boolean | undefined;
    respondents?: "thread" | "requester" | {
        userIds: string[];
    } | undefined;
    prepared?: Record<string, {
        tool: string;
        arguments: Record<string, unknown>;
    }> | undefined;
    expiresIn?: number | undefined;
}, {
    card: {
        title: string;
        schemaVersion: 1;
        actions: {
            label: string;
            style: "primary" | "secondary" | "danger";
            key: string;
            submits: boolean;
            href?: string | undefined;
            collectsValues?: boolean | undefined;
        }[];
        blocks: ({
            options: {
                value: string;
                label: string;
                description?: string | undefined;
            }[];
            type: "choice";
            label: string;
            key: string;
            mode: "single" | "multiple";
            allowOwnAnswer?: boolean | undefined;
        } | {
            type: "diagram";
            nodes: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                id: string;
                kind: "agent" | "system" | "trigger";
                detail: string;
                systemScope?: "internal" | "external" | undefined;
            }[];
            edges: {
                status: "ready" | "unverified" | "needs_setup";
                label: string;
                kind: "sync" | "trigger" | "delegation" | "read" | "write";
                detail: string;
                from: string;
                to: string;
            }[];
        } | {
            type: "portrait";
            locked: boolean;
            styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
        } | {
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "image";
            attachmentId: string;
            alt: string;
            caption?: string | undefined;
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        } | {
            type: "details";
            summary: string;
            blocks: ({
                type: "text";
                markdown: string;
            } | {
                type: "fields";
                items: {
                    value: string;
                    label: string;
                }[];
            } | {
                type: "link";
                label: string;
                href: string;
            } | {
                type: "chips";
                items: string[];
                label?: string | undefined;
            })[];
        } | {
            type: "input";
            label: string;
            key: string;
            input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
            options?: {
                value: string;
                label: string;
            }[] | undefined;
            default?: string | number | boolean | undefined;
            showWhen?: {
                equals: string | boolean;
                field: string;
            } | undefined;
            maxLength?: number | undefined;
            required?: boolean | undefined;
            placeholder?: string | undefined;
        } | {
            type: "secret";
            label: string;
            key: string;
            destination: {
                kind: "vault_secret";
                name: string;
                provider?: string | undefined;
                description?: string | undefined;
                scopeType?: "team" | "organization" | "project" | "personal" | undefined;
                scopeId?: string | undefined;
                redactMessageId?: string | undefined;
            } | {
                kind: "connector_credential";
                instanceId: string;
                shared?: boolean | undefined;
            } | {
                kind: "dashboard_source_credential";
                mode: "bearer" | "header";
                sourceId: string;
                headerName?: string | undefined;
            } | {
                kind: "browserbase_connection";
                teamId?: string | undefined;
                scope?: "user" | "team" | "organization" | undefined;
            } | {
                kind: "browser_field";
                origin: string;
                agentBrowserId: string;
            };
            help?: string | undefined;
        })[];
        message?: string | undefined;
        service?: {
            label: string;
            key: string;
        } | undefined;
        subtitle?: string | undefined;
    } | {
        options: string[];
        title: string;
        macro: "choice.v1";
        submit: string;
        message?: string | undefined;
        multiple?: boolean | undefined;
    };
    wait?: boolean | undefined;
    respondents?: "thread" | "requester" | {
        userIds: string[];
    } | undefined;
    prepared?: Record<string, {
        tool: string;
        arguments: Record<string, unknown>;
    }> | undefined;
    expiresIn?: number | undefined;
}>;
export type CardPostToolInput = z.infer<typeof CardPostToolInputSchema>;
export declare const CardPostToolOutputSchema: z.ZodObject<{
    cardId: z.ZodString;
    messageId: z.ZodString;
    status: z.ZodEnum<["open", "resolved", "expired", "cancelled"]>;
}, "strict", z.ZodTypeAny, {
    status: "cancelled" | "expired" | "resolved" | "open";
    messageId: string;
    cardId: string;
}, {
    status: "cancelled" | "expired" | "resolved" | "open";
    messageId: string;
    cardId: string;
}>;
export type CardPostToolOutput = z.infer<typeof CardPostToolOutputSchema>;
/**
 * The presenter's view of a `secret` block: the destination is replaced by a
 * human label, because an instance id is not the viewer's business and the
 * client only needs to know the field is a secret.
 */
export declare const PresentedSecretBlockSchema: z.ZodObject<{
    type: z.ZodLiteral<"secret">;
    key: z.ZodString;
    label: z.ZodString;
    help: z.ZodOptional<z.ZodString>;
    /** Where the value is kept, or — for `page` — the host it is entered on. */
    destinationLabel: z.ZodString;
    /**
     * `store`: kept in a credential store. `page`: entered into a page in the
     * agent's browser and kept nowhere. Absent on an older card means `store`.
     */
    delivery: z.ZodOptional<z.ZodEnum<["store", "page"]>>;
}, "strict", z.ZodTypeAny, {
    type: "secret";
    label: string;
    key: string;
    destinationLabel: string;
    delivery?: "store" | "page" | undefined;
    help?: string | undefined;
}, {
    type: "secret";
    label: string;
    key: string;
    destinationLabel: string;
    delivery?: "store" | "page" | undefined;
    help?: string | undefined;
}>;
export declare const PresentedAgentCardBlockSchema: z.ZodUnion<[z.ZodObject<{
    type: z.ZodLiteral<"text">;
    markdown: z.ZodString;
}, "strict", z.ZodTypeAny, {
    type: "text";
    markdown: string;
}, {
    type: "text";
    markdown: string;
}>, z.ZodObject<{
    type: z.ZodLiteral<"fields">;
    items: z.ZodArray<z.ZodObject<{
        label: z.ZodString;
        value: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        value: string;
        label: string;
    }, {
        value: string;
        label: string;
    }>, "many">;
}, "strict", z.ZodTypeAny, {
    type: "fields";
    items: {
        value: string;
        label: string;
    }[];
}, {
    type: "fields";
    items: {
        value: string;
        label: string;
    }[];
}>, z.ZodObject<{
    type: z.ZodLiteral<"chips">;
    label: z.ZodOptional<z.ZodString>;
    items: z.ZodArray<z.ZodString, "many">;
}, "strict", z.ZodTypeAny, {
    type: "chips";
    items: string[];
    label?: string | undefined;
}, {
    type: "chips";
    items: string[];
    label?: string | undefined;
}>, z.ZodObject<{
    type: z.ZodLiteral<"details">;
    /** The closed row's label. It must say what opening it shows. */
    summary: z.ZodString;
    blocks: z.ZodArray<z.ZodUnion<[z.ZodObject<{
        type: z.ZodLiteral<"text">;
        markdown: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        type: "text";
        markdown: string;
    }, {
        type: "text";
        markdown: string;
    }>, z.ZodObject<{
        type: z.ZodLiteral<"fields">;
        items: z.ZodArray<z.ZodObject<{
            label: z.ZodString;
            value: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            value: string;
            label: string;
        }, {
            value: string;
            label: string;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        type: "fields";
        items: {
            value: string;
            label: string;
        }[];
    }, {
        type: "fields";
        items: {
            value: string;
            label: string;
        }[];
    }>, z.ZodObject<{
        type: z.ZodLiteral<"chips">;
        label: z.ZodOptional<z.ZodString>;
        items: z.ZodArray<z.ZodString, "many">;
    }, "strict", z.ZodTypeAny, {
        type: "chips";
        items: string[];
        label?: string | undefined;
    }, {
        type: "chips";
        items: string[];
        label?: string | undefined;
    }>, z.ZodObject<{
        type: z.ZodLiteral<"link">;
        href: z.ZodEffects<z.ZodString, string, string>;
        label: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        type: "link";
        label: string;
        href: string;
    }, {
        type: "link";
        label: string;
        href: string;
    }>]>, "many">;
}, "strict", z.ZodTypeAny, {
    type: "details";
    summary: string;
    blocks: ({
        type: "text";
        markdown: string;
    } | {
        type: "fields";
        items: {
            value: string;
            label: string;
        }[];
    } | {
        type: "link";
        label: string;
        href: string;
    } | {
        type: "chips";
        items: string[];
        label?: string | undefined;
    })[];
}, {
    type: "details";
    summary: string;
    blocks: ({
        type: "text";
        markdown: string;
    } | {
        type: "fields";
        items: {
            value: string;
            label: string;
        }[];
    } | {
        type: "link";
        label: string;
        href: string;
    } | {
        type: "chips";
        items: string[];
        label?: string | undefined;
    })[];
}>, z.ZodEffects<z.ZodObject<{
    type: z.ZodLiteral<"diagram">;
    nodes: z.ZodArray<z.ZodEffects<z.ZodObject<{
        id: z.ZodString;
        label: z.ZodString;
        kind: z.ZodEnum<["agent", "system", "trigger"]>;
        systemScope: z.ZodOptional<z.ZodEnum<["internal", "external"]>>;
        status: z.ZodEnum<["ready", "needs_setup", "unverified"]>;
        detail: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }, {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }>, {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }, {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }>, "many">;
    edges: z.ZodArray<z.ZodObject<{
        from: z.ZodString;
        to: z.ZodString;
        kind: z.ZodEnum<["delegation", "read", "write", "sync", "trigger"]>;
        label: z.ZodString;
        status: z.ZodEnum<["ready", "needs_setup", "unverified"]>;
        detail: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        kind: "sync" | "trigger" | "delegation" | "read" | "write";
        detail: string;
        from: string;
        to: string;
    }, {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        kind: "sync" | "trigger" | "delegation" | "read" | "write";
        detail: string;
        from: string;
        to: string;
    }>, "many">;
}, "strict", z.ZodTypeAny, {
    type: "diagram";
    nodes: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }[];
    edges: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        kind: "sync" | "trigger" | "delegation" | "read" | "write";
        detail: string;
        from: string;
        to: string;
    }[];
}, {
    type: "diagram";
    nodes: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }[];
    edges: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        kind: "sync" | "trigger" | "delegation" | "read" | "write";
        detail: string;
        from: string;
        to: string;
    }[];
}>, {
    type: "diagram";
    nodes: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }[];
    edges: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        kind: "sync" | "trigger" | "delegation" | "read" | "write";
        detail: string;
        from: string;
        to: string;
    }[];
}, {
    type: "diagram";
    nodes: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }[];
    edges: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        kind: "sync" | "trigger" | "delegation" | "read" | "write";
        detail: string;
        from: string;
        to: string;
    }[];
}>, z.ZodObject<{
    type: z.ZodLiteral<"portrait">;
    styles: z.ZodArray<z.ZodEnum<["photo", "illustrated", "character", "abstract", "house"]>, "many">;
    locked: z.ZodBoolean;
}, "strict", z.ZodTypeAny, {
    type: "portrait";
    locked: boolean;
    styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
}, {
    type: "portrait";
    locked: boolean;
    styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
}>, z.ZodObject<{
    type: z.ZodLiteral<"image">;
    attachmentId: z.ZodString;
    alt: z.ZodString;
    caption: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    type: "image";
    attachmentId: string;
    alt: string;
    caption?: string | undefined;
}, {
    type: "image";
    attachmentId: string;
    alt: string;
    caption?: string | undefined;
}>, z.ZodObject<{
    type: z.ZodLiteral<"link">;
    href: z.ZodEffects<z.ZodString, string, string>;
    label: z.ZodString;
}, "strict", z.ZodTypeAny, {
    type: "link";
    label: string;
    href: string;
}, {
    type: "link";
    label: string;
    href: string;
}>, z.ZodEffects<z.ZodObject<{
    type: z.ZodLiteral<"input">;
    key: z.ZodString;
    label: z.ZodString;
    showWhen: z.ZodOptional<z.ZodObject<{
        field: z.ZodString;
        equals: z.ZodUnion<[z.ZodBoolean, z.ZodString]>;
    }, "strict", z.ZodTypeAny, {
        equals: string | boolean;
        field: string;
    }, {
        equals: string | boolean;
        field: string;
    }>>;
    input: z.ZodEnum<["text", "textarea", "number", "select", "checkbox", "date"]>;
    maxLength: z.ZodOptional<z.ZodNumber>;
    required: z.ZodOptional<z.ZodBoolean>;
    placeholder: z.ZodOptional<z.ZodString>;
    options: z.ZodOptional<z.ZodArray<z.ZodObject<{
        value: z.ZodString;
        label: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        value: string;
        label: string;
    }, {
        value: string;
        label: string;
    }>, "many">>;
    default: z.ZodOptional<z.ZodUnion<[z.ZodString, z.ZodNumber, z.ZodBoolean]>>;
}, "strict", z.ZodTypeAny, {
    type: "input";
    label: string;
    key: string;
    input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
    options?: {
        value: string;
        label: string;
    }[] | undefined;
    default?: string | number | boolean | undefined;
    showWhen?: {
        equals: string | boolean;
        field: string;
    } | undefined;
    maxLength?: number | undefined;
    required?: boolean | undefined;
    placeholder?: string | undefined;
}, {
    type: "input";
    label: string;
    key: string;
    input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
    options?: {
        value: string;
        label: string;
    }[] | undefined;
    default?: string | number | boolean | undefined;
    showWhen?: {
        equals: string | boolean;
        field: string;
    } | undefined;
    maxLength?: number | undefined;
    required?: boolean | undefined;
    placeholder?: string | undefined;
}>, {
    type: "input";
    label: string;
    key: string;
    input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
    options?: {
        value: string;
        label: string;
    }[] | undefined;
    default?: string | number | boolean | undefined;
    showWhen?: {
        equals: string | boolean;
        field: string;
    } | undefined;
    maxLength?: number | undefined;
    required?: boolean | undefined;
    placeholder?: string | undefined;
}, {
    type: "input";
    label: string;
    key: string;
    input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
    options?: {
        value: string;
        label: string;
    }[] | undefined;
    default?: string | number | boolean | undefined;
    showWhen?: {
        equals: string | boolean;
        field: string;
    } | undefined;
    maxLength?: number | undefined;
    required?: boolean | undefined;
    placeholder?: string | undefined;
}>, z.ZodEffects<z.ZodObject<{
    type: z.ZodLiteral<"choice">;
    key: z.ZodString;
    label: z.ZodString;
    mode: z.ZodEnum<["single", "multiple"]>;
    options: z.ZodArray<z.ZodObject<{
        value: z.ZodString;
        label: z.ZodString;
        description: z.ZodOptional<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        value: string;
        label: string;
        description?: string | undefined;
    }, {
        value: string;
        label: string;
        description?: string | undefined;
    }>, "many">;
    allowOwnAnswer: z.ZodOptional<z.ZodBoolean>;
}, "strict", z.ZodTypeAny, {
    options: {
        value: string;
        label: string;
        description?: string | undefined;
    }[];
    type: "choice";
    label: string;
    key: string;
    mode: "single" | "multiple";
    allowOwnAnswer?: boolean | undefined;
}, {
    options: {
        value: string;
        label: string;
        description?: string | undefined;
    }[];
    type: "choice";
    label: string;
    key: string;
    mode: "single" | "multiple";
    allowOwnAnswer?: boolean | undefined;
}>, {
    options: {
        value: string;
        label: string;
        description?: string | undefined;
    }[];
    type: "choice";
    label: string;
    key: string;
    mode: "single" | "multiple";
    allowOwnAnswer?: boolean | undefined;
}, {
    options: {
        value: string;
        label: string;
        description?: string | undefined;
    }[];
    type: "choice";
    label: string;
    key: string;
    mode: "single" | "multiple";
    allowOwnAnswer?: boolean | undefined;
}>, z.ZodObject<{
    type: z.ZodLiteral<"secret">;
    key: z.ZodString;
    label: z.ZodString;
    help: z.ZodOptional<z.ZodString>;
    /** Where the value is kept, or — for `page` — the host it is entered on. */
    destinationLabel: z.ZodString;
    /**
     * `store`: kept in a credential store. `page`: entered into a page in the
     * agent's browser and kept nowhere. Absent on an older card means `store`.
     */
    delivery: z.ZodOptional<z.ZodEnum<["store", "page"]>>;
}, "strict", z.ZodTypeAny, {
    type: "secret";
    label: string;
    key: string;
    destinationLabel: string;
    delivery?: "store" | "page" | undefined;
    help?: string | undefined;
}, {
    type: "secret";
    label: string;
    key: string;
    destinationLabel: string;
    delivery?: "store" | "page" | undefined;
    help?: string | undefined;
}>]>;
export type PresentedAgentCardBlock = z.infer<typeof PresentedAgentCardBlockSchema>;
export declare const AgentCardResolutionSchema: z.ZodObject<{
    actionKey: z.ZodString;
    actionLabel: z.ZodString;
    byUserId: z.ZodNullable<z.ZodString>;
    byName: z.ZodNullable<z.ZodString>;
    at: z.ZodString;
    values: z.ZodRecord<z.ZodString, z.ZodUnion<[z.ZodString, z.ZodNumber, z.ZodBoolean, z.ZodArray<z.ZodString, "many">]>>;
    /**
     * Key → the person's own words for a choice. Absent on a card resolved
     * before choices existed.
     */
    ownAnswers: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    /** Key → 'provided'. Never a value, never a reference. */
    secrets: z.ZodRecord<z.ZodString, z.ZodLiteral<"provided">>;
}, "strict", z.ZodTypeAny, {
    values: Record<string, string | number | boolean | string[]>;
    at: string;
    actionKey: string;
    secrets: Record<string, "provided">;
    actionLabel: string;
    byUserId: string | null;
    byName: string | null;
    ownAnswers?: Record<string, string> | undefined;
}, {
    values: Record<string, string | number | boolean | string[]>;
    at: string;
    actionKey: string;
    secrets: Record<string, "provided">;
    actionLabel: string;
    byUserId: string | null;
    byName: string | null;
    ownAnswers?: Record<string, string> | undefined;
}>;
export type AgentCardResolution = z.infer<typeof AgentCardResolutionSchema>;
/**
 * A respondent answered a waiting card in words instead of pressing it
 * (docs/standards/agent-cards.md → "A typed reply answers a waiting card").
 * It took no action, so the card has no `resolution`; this is what it shows.
 */
export declare const AgentCardChatAnswerSchema: z.ZodObject<{
    byName: z.ZodNullable<z.ZodString>;
    at: z.ZodString;
}, "strict", z.ZodTypeAny, {
    at: string;
    byName: string | null;
}, {
    at: string;
    byName: string | null;
}>;
export type AgentCardChatAnswer = z.infer<typeof AgentCardChatAnswerSchema>;
/** Viewer schemas are composed after the authored card components are initialized. */
export declare const AgentCardPresenterSchema: z.ZodObject<{
    clientsQuestion: z.ZodOptional<z.ZodBoolean>;
    clientsQuestionDelivery: z.ZodOptional<z.ZodEnum<["resuming", "sent", "access_required", "review_required", "stopped"]>>;
    mailCompose: z.ZodOptional<z.ZodEffects<z.ZodObject<{
        source: z.ZodEnum<["gmail", "mailbox"]>;
        accountId: z.ZodString;
        folder: z.ZodOptional<z.ZodString>;
        threadId: z.ZodOptional<z.ZodString>;
        inReplyTo: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        inReplyToUid: z.ZodOptional<z.ZodNumber>;
        uidValidity: z.ZodOptional<z.ZodNumber>;
    }, "strict", z.ZodTypeAny, {
        accountId: string;
        source: "mailbox" | "gmail";
        threadId?: string | undefined;
        folder?: string | undefined;
        inReplyTo?: string | undefined;
        inReplyToUid?: number | undefined;
        uidValidity?: number | undefined;
    }, {
        accountId: string;
        source: "mailbox" | "gmail";
        threadId?: string | undefined;
        folder?: string | undefined;
        inReplyTo?: string | undefined;
        inReplyToUid?: number | undefined;
        uidValidity?: number | undefined;
    }>, {
        accountId: string;
        source: "mailbox" | "gmail";
        threadId?: string | undefined;
        folder?: string | undefined;
        inReplyTo?: string | undefined;
        inReplyToUid?: number | undefined;
        uidValidity?: number | undefined;
    }, {
        accountId: string;
        source: "mailbox" | "gmail";
        threadId?: string | undefined;
        folder?: string | undefined;
        inReplyTo?: string | undefined;
        inReplyToUid?: number | undefined;
        uidValidity?: number | undefined;
    }>>;
    portrait: z.ZodOptional<z.ZodObject<{
        self: z.ZodBoolean;
        targetName: z.ZodString;
        outcome: z.ZodOptional<z.ZodEnum<["pending", "saved", "default", "failed", "superseded"]>>;
    }, "strict", z.ZodTypeAny, {
        targetName: string;
        self: boolean;
        outcome?: "pending" | "failed" | "saved" | "default" | "superseded" | undefined;
    }, {
        targetName: string;
        self: boolean;
        outcome?: "pending" | "failed" | "saved" | "default" | "superseded" | undefined;
    }>>;
    cardId: z.ZodString;
    messageId: z.ZodString;
    postingRunId: z.ZodOptional<z.ZodString>;
    threadId: z.ZodString;
    agentId: z.ZodString;
    agentName: z.ZodNullable<z.ZodString>;
    title: z.ZodString;
    subtitle: z.ZodOptional<z.ZodString>;
    message: z.ZodOptional<z.ZodString>;
    service: z.ZodNullable<z.ZodObject<{
        key: z.ZodString;
        label: z.ZodString;
        iconUrl: z.ZodNullable<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        label: string;
        key: string;
        iconUrl: string | null;
    }, {
        label: string;
        key: string;
        iconUrl: string | null;
    }>>;
    blocks: z.ZodArray<z.ZodUnion<[z.ZodObject<{
        type: z.ZodLiteral<"text">;
        markdown: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        type: "text";
        markdown: string;
    }, {
        type: "text";
        markdown: string;
    }>, z.ZodObject<{
        type: z.ZodLiteral<"fields">;
        items: z.ZodArray<z.ZodObject<{
            label: z.ZodString;
            value: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            value: string;
            label: string;
        }, {
            value: string;
            label: string;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        type: "fields";
        items: {
            value: string;
            label: string;
        }[];
    }, {
        type: "fields";
        items: {
            value: string;
            label: string;
        }[];
    }>, z.ZodObject<{
        type: z.ZodLiteral<"chips">;
        label: z.ZodOptional<z.ZodString>;
        items: z.ZodArray<z.ZodString, "many">;
    }, "strict", z.ZodTypeAny, {
        type: "chips";
        items: string[];
        label?: string | undefined;
    }, {
        type: "chips";
        items: string[];
        label?: string | undefined;
    }>, z.ZodObject<{
        type: z.ZodLiteral<"details">;
        /** The closed row's label. It must say what opening it shows. */
        summary: z.ZodString;
        blocks: z.ZodArray<z.ZodUnion<[z.ZodObject<{
            type: z.ZodLiteral<"text">;
            markdown: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            type: "text";
            markdown: string;
        }, {
            type: "text";
            markdown: string;
        }>, z.ZodObject<{
            type: z.ZodLiteral<"fields">;
            items: z.ZodArray<z.ZodObject<{
                label: z.ZodString;
                value: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                value: string;
                label: string;
            }, {
                value: string;
                label: string;
            }>, "many">;
        }, "strict", z.ZodTypeAny, {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        }, {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        }>, z.ZodObject<{
            type: z.ZodLiteral<"chips">;
            label: z.ZodOptional<z.ZodString>;
            items: z.ZodArray<z.ZodString, "many">;
        }, "strict", z.ZodTypeAny, {
            type: "chips";
            items: string[];
            label?: string | undefined;
        }, {
            type: "chips";
            items: string[];
            label?: string | undefined;
        }>, z.ZodObject<{
            type: z.ZodLiteral<"link">;
            href: z.ZodEffects<z.ZodString, string, string>;
            label: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            type: "link";
            label: string;
            href: string;
        }, {
            type: "link";
            label: string;
            href: string;
        }>]>, "many">;
    }, "strict", z.ZodTypeAny, {
        type: "details";
        summary: string;
        blocks: ({
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        })[];
    }, {
        type: "details";
        summary: string;
        blocks: ({
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        })[];
    }>, z.ZodEffects<z.ZodObject<{
        type: z.ZodLiteral<"diagram">;
        nodes: z.ZodArray<z.ZodEffects<z.ZodObject<{
            id: z.ZodString;
            label: z.ZodString;
            kind: z.ZodEnum<["agent", "system", "trigger"]>;
            systemScope: z.ZodOptional<z.ZodEnum<["internal", "external"]>>;
            status: z.ZodEnum<["ready", "needs_setup", "unverified"]>;
            detail: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }, {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }>, {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }, {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }>, "many">;
        edges: z.ZodArray<z.ZodObject<{
            from: z.ZodString;
            to: z.ZodString;
            kind: z.ZodEnum<["delegation", "read", "write", "sync", "trigger"]>;
            label: z.ZodString;
            status: z.ZodEnum<["ready", "needs_setup", "unverified"]>;
            detail: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            kind: "sync" | "trigger" | "delegation" | "read" | "write";
            detail: string;
            from: string;
            to: string;
        }, {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            kind: "sync" | "trigger" | "delegation" | "read" | "write";
            detail: string;
            from: string;
            to: string;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        type: "diagram";
        nodes: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }[];
        edges: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            kind: "sync" | "trigger" | "delegation" | "read" | "write";
            detail: string;
            from: string;
            to: string;
        }[];
    }, {
        type: "diagram";
        nodes: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }[];
        edges: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            kind: "sync" | "trigger" | "delegation" | "read" | "write";
            detail: string;
            from: string;
            to: string;
        }[];
    }>, {
        type: "diagram";
        nodes: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }[];
        edges: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            kind: "sync" | "trigger" | "delegation" | "read" | "write";
            detail: string;
            from: string;
            to: string;
        }[];
    }, {
        type: "diagram";
        nodes: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }[];
        edges: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            kind: "sync" | "trigger" | "delegation" | "read" | "write";
            detail: string;
            from: string;
            to: string;
        }[];
    }>, z.ZodObject<{
        type: z.ZodLiteral<"portrait">;
        styles: z.ZodArray<z.ZodEnum<["photo", "illustrated", "character", "abstract", "house"]>, "many">;
        locked: z.ZodBoolean;
    }, "strict", z.ZodTypeAny, {
        type: "portrait";
        locked: boolean;
        styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
    }, {
        type: "portrait";
        locked: boolean;
        styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
    }>, z.ZodObject<{
        type: z.ZodLiteral<"image">;
        attachmentId: z.ZodString;
        alt: z.ZodString;
        caption: z.ZodOptional<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        type: "image";
        attachmentId: string;
        alt: string;
        caption?: string | undefined;
    }, {
        type: "image";
        attachmentId: string;
        alt: string;
        caption?: string | undefined;
    }>, z.ZodObject<{
        type: z.ZodLiteral<"link">;
        href: z.ZodEffects<z.ZodString, string, string>;
        label: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        type: "link";
        label: string;
        href: string;
    }, {
        type: "link";
        label: string;
        href: string;
    }>, z.ZodEffects<z.ZodObject<{
        type: z.ZodLiteral<"input">;
        key: z.ZodString;
        label: z.ZodString;
        showWhen: z.ZodOptional<z.ZodObject<{
            field: z.ZodString;
            equals: z.ZodUnion<[z.ZodBoolean, z.ZodString]>;
        }, "strict", z.ZodTypeAny, {
            equals: string | boolean;
            field: string;
        }, {
            equals: string | boolean;
            field: string;
        }>>;
        input: z.ZodEnum<["text", "textarea", "number", "select", "checkbox", "date"]>;
        maxLength: z.ZodOptional<z.ZodNumber>;
        required: z.ZodOptional<z.ZodBoolean>;
        placeholder: z.ZodOptional<z.ZodString>;
        options: z.ZodOptional<z.ZodArray<z.ZodObject<{
            value: z.ZodString;
            label: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            value: string;
            label: string;
        }, {
            value: string;
            label: string;
        }>, "many">>;
        default: z.ZodOptional<z.ZodUnion<[z.ZodString, z.ZodNumber, z.ZodBoolean]>>;
    }, "strict", z.ZodTypeAny, {
        type: "input";
        label: string;
        key: string;
        input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
        options?: {
            value: string;
            label: string;
        }[] | undefined;
        default?: string | number | boolean | undefined;
        showWhen?: {
            equals: string | boolean;
            field: string;
        } | undefined;
        maxLength?: number | undefined;
        required?: boolean | undefined;
        placeholder?: string | undefined;
    }, {
        type: "input";
        label: string;
        key: string;
        input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
        options?: {
            value: string;
            label: string;
        }[] | undefined;
        default?: string | number | boolean | undefined;
        showWhen?: {
            equals: string | boolean;
            field: string;
        } | undefined;
        maxLength?: number | undefined;
        required?: boolean | undefined;
        placeholder?: string | undefined;
    }>, {
        type: "input";
        label: string;
        key: string;
        input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
        options?: {
            value: string;
            label: string;
        }[] | undefined;
        default?: string | number | boolean | undefined;
        showWhen?: {
            equals: string | boolean;
            field: string;
        } | undefined;
        maxLength?: number | undefined;
        required?: boolean | undefined;
        placeholder?: string | undefined;
    }, {
        type: "input";
        label: string;
        key: string;
        input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
        options?: {
            value: string;
            label: string;
        }[] | undefined;
        default?: string | number | boolean | undefined;
        showWhen?: {
            equals: string | boolean;
            field: string;
        } | undefined;
        maxLength?: number | undefined;
        required?: boolean | undefined;
        placeholder?: string | undefined;
    }>, z.ZodEffects<z.ZodObject<{
        type: z.ZodLiteral<"choice">;
        key: z.ZodString;
        label: z.ZodString;
        mode: z.ZodEnum<["single", "multiple"]>;
        options: z.ZodArray<z.ZodObject<{
            value: z.ZodString;
            label: z.ZodString;
            description: z.ZodOptional<z.ZodString>;
        }, "strict", z.ZodTypeAny, {
            value: string;
            label: string;
            description?: string | undefined;
        }, {
            value: string;
            label: string;
            description?: string | undefined;
        }>, "many">;
        allowOwnAnswer: z.ZodOptional<z.ZodBoolean>;
    }, "strict", z.ZodTypeAny, {
        options: {
            value: string;
            label: string;
            description?: string | undefined;
        }[];
        type: "choice";
        label: string;
        key: string;
        mode: "single" | "multiple";
        allowOwnAnswer?: boolean | undefined;
    }, {
        options: {
            value: string;
            label: string;
            description?: string | undefined;
        }[];
        type: "choice";
        label: string;
        key: string;
        mode: "single" | "multiple";
        allowOwnAnswer?: boolean | undefined;
    }>, {
        options: {
            value: string;
            label: string;
            description?: string | undefined;
        }[];
        type: "choice";
        label: string;
        key: string;
        mode: "single" | "multiple";
        allowOwnAnswer?: boolean | undefined;
    }, {
        options: {
            value: string;
            label: string;
            description?: string | undefined;
        }[];
        type: "choice";
        label: string;
        key: string;
        mode: "single" | "multiple";
        allowOwnAnswer?: boolean | undefined;
    }>, z.ZodObject<{
        type: z.ZodLiteral<"secret">;
        key: z.ZodString;
        label: z.ZodString;
        help: z.ZodOptional<z.ZodString>;
        /** Where the value is kept, or — for `page` — the host it is entered on. */
        destinationLabel: z.ZodString;
        /**
         * `store`: kept in a credential store. `page`: entered into a page in the
         * agent's browser and kept nowhere. Absent on an older card means `store`.
         */
        delivery: z.ZodOptional<z.ZodEnum<["store", "page"]>>;
    }, "strict", z.ZodTypeAny, {
        type: "secret";
        label: string;
        key: string;
        destinationLabel: string;
        delivery?: "store" | "page" | undefined;
        help?: string | undefined;
    }, {
        type: "secret";
        label: string;
        key: string;
        destinationLabel: string;
        delivery?: "store" | "page" | undefined;
        help?: string | undefined;
    }>]>, "many">;
    actions: z.ZodArray<z.ZodEffects<z.ZodObject<{
        key: z.ZodString;
        label: z.ZodString;
        style: z.ZodEnum<["primary", "secondary", "danger"]>;
        submits: z.ZodBoolean;
        collectsValues: z.ZodOptional<z.ZodBoolean>;
        href: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    }, "strict", z.ZodTypeAny, {
        label: string;
        style: "primary" | "secondary" | "danger";
        key: string;
        submits: boolean;
        href?: string | undefined;
        collectsValues?: boolean | undefined;
    }, {
        label: string;
        style: "primary" | "secondary" | "danger";
        key: string;
        submits: boolean;
        href?: string | undefined;
        collectsValues?: boolean | undefined;
    }>, {
        label: string;
        style: "primary" | "secondary" | "danger";
        key: string;
        submits: boolean;
        href?: string | undefined;
        collectsValues?: boolean | undefined;
    }, {
        label: string;
        style: "primary" | "secondary" | "danger";
        key: string;
        submits: boolean;
        href?: string | undefined;
        collectsValues?: boolean | undefined;
    }>, "many">;
    status: z.ZodEnum<["open", "resolved", "expired", "cancelled"]>;
    expiresAt: z.ZodNullable<z.ZodString>;
    action: z.ZodEnum<["respond", "none"]>;
    waitingFor: z.ZodArray<z.ZodString, "many">;
    resolution: z.ZodNullable<z.ZodObject<{
        actionKey: z.ZodString;
        actionLabel: z.ZodString;
        byUserId: z.ZodNullable<z.ZodString>;
        byName: z.ZodNullable<z.ZodString>;
        at: z.ZodString;
        values: z.ZodRecord<z.ZodString, z.ZodUnion<[z.ZodString, z.ZodNumber, z.ZodBoolean, z.ZodArray<z.ZodString, "many">]>>;
        /**
         * Key → the person's own words for a choice. Absent on a card resolved
         * before choices existed.
         */
        ownAnswers: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
        /** Key → 'provided'. Never a value, never a reference. */
        secrets: z.ZodRecord<z.ZodString, z.ZodLiteral<"provided">>;
    }, "strict", z.ZodTypeAny, {
        values: Record<string, string | number | boolean | string[]>;
        at: string;
        actionKey: string;
        secrets: Record<string, "provided">;
        actionLabel: string;
        byUserId: string | null;
        byName: string | null;
        ownAnswers?: Record<string, string> | undefined;
    }, {
        values: Record<string, string | number | boolean | string[]>;
        at: string;
        actionKey: string;
        secrets: Record<string, "provided">;
        actionLabel: string;
        byUserId: string | null;
        byName: string | null;
        ownAnswers?: Record<string, string> | undefined;
    }>>;
    chatAnswer: z.ZodOptional<z.ZodNullable<z.ZodObject<{
        byName: z.ZodNullable<z.ZodString>;
        at: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        at: string;
        byName: string | null;
    }, {
        at: string;
        byName: string | null;
    }>>>;
    browserLogin: z.ZodNullable<z.ZodObject<{
        mode: z.ZodLiteral<"session">;
        service: z.ZodString;
        session: z.ZodEnum<["personal", "team"]>;
        sites: z.ZodOptional<z.ZodArray<z.ZodObject<{
            label: z.ZodString;
            host: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            label: string;
            host: string;
        }, {
            label: string;
            host: string;
        }>, "many">>;
        doorway: z.ZodOptional<z.ZodEnum<["here", "self"]>>;
        channelId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        state: z.ZodOptional<z.ZodEnum<["waiting", "open", "signed_in"]>>;
    }, "strict", z.ZodTypeAny, {
        service: string;
        mode: "session";
        session: "team" | "personal";
        channelId?: string | null | undefined;
        state?: "open" | "waiting" | "signed_in" | undefined;
        sites?: {
            label: string;
            host: string;
        }[] | undefined;
        doorway?: "self" | "here" | undefined;
    }, {
        service: string;
        mode: "session";
        session: "team" | "personal";
        channelId?: string | null | undefined;
        state?: "open" | "waiting" | "signed_in" | undefined;
        sites?: {
            label: string;
            host: string;
        }[] | undefined;
        doorway?: "self" | "here" | undefined;
    }>>;
}, "strict", z.ZodTypeAny, {
    status: "cancelled" | "expired" | "resolved" | "open";
    agentId: string;
    threadId: string;
    expiresAt: string | null;
    agentName: string | null;
    messageId: string;
    title: string;
    service: {
        label: string;
        key: string;
        iconUrl: string | null;
    } | null;
    actions: {
        label: string;
        style: "primary" | "secondary" | "danger";
        key: string;
        submits: boolean;
        href?: string | undefined;
        collectsValues?: boolean | undefined;
    }[];
    cardId: string;
    blocks: ({
        options: {
            value: string;
            label: string;
            description?: string | undefined;
        }[];
        type: "choice";
        label: string;
        key: string;
        mode: "single" | "multiple";
        allowOwnAnswer?: boolean | undefined;
    } | {
        type: "diagram";
        nodes: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }[];
        edges: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            kind: "sync" | "trigger" | "delegation" | "read" | "write";
            detail: string;
            from: string;
            to: string;
        }[];
    } | {
        type: "portrait";
        locked: boolean;
        styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
    } | {
        type: "text";
        markdown: string;
    } | {
        type: "fields";
        items: {
            value: string;
            label: string;
        }[];
    } | {
        type: "link";
        label: string;
        href: string;
    } | {
        type: "chips";
        items: string[];
        label?: string | undefined;
    } | {
        type: "details";
        summary: string;
        blocks: ({
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        })[];
    } | {
        type: "input";
        label: string;
        key: string;
        input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
        options?: {
            value: string;
            label: string;
        }[] | undefined;
        default?: string | number | boolean | undefined;
        showWhen?: {
            equals: string | boolean;
            field: string;
        } | undefined;
        maxLength?: number | undefined;
        required?: boolean | undefined;
        placeholder?: string | undefined;
    } | {
        type: "secret";
        label: string;
        key: string;
        destinationLabel: string;
        delivery?: "store" | "page" | undefined;
        help?: string | undefined;
    } | {
        type: "image";
        attachmentId: string;
        alt: string;
        caption?: string | undefined;
    })[];
    action: "none" | "respond";
    waitingFor: string[];
    resolution: {
        values: Record<string, string | number | boolean | string[]>;
        at: string;
        actionKey: string;
        secrets: Record<string, "provided">;
        actionLabel: string;
        byUserId: string | null;
        byName: string | null;
        ownAnswers?: Record<string, string> | undefined;
    } | null;
    browserLogin: {
        service: string;
        mode: "session";
        session: "team" | "personal";
        channelId?: string | null | undefined;
        state?: "open" | "waiting" | "signed_in" | undefined;
        sites?: {
            label: string;
            host: string;
        }[] | undefined;
        doorway?: "self" | "here" | undefined;
    } | null;
    message?: string | undefined;
    portrait?: {
        targetName: string;
        self: boolean;
        outcome?: "pending" | "failed" | "saved" | "default" | "superseded" | undefined;
    } | undefined;
    subtitle?: string | undefined;
    clientsQuestion?: boolean | undefined;
    clientsQuestionDelivery?: "sent" | "resuming" | "access_required" | "review_required" | "stopped" | undefined;
    mailCompose?: {
        accountId: string;
        source: "mailbox" | "gmail";
        threadId?: string | undefined;
        folder?: string | undefined;
        inReplyTo?: string | undefined;
        inReplyToUid?: number | undefined;
        uidValidity?: number | undefined;
    } | undefined;
    postingRunId?: string | undefined;
    chatAnswer?: {
        at: string;
        byName: string | null;
    } | null | undefined;
}, {
    status: "cancelled" | "expired" | "resolved" | "open";
    agentId: string;
    threadId: string;
    expiresAt: string | null;
    agentName: string | null;
    messageId: string;
    title: string;
    service: {
        label: string;
        key: string;
        iconUrl: string | null;
    } | null;
    actions: {
        label: string;
        style: "primary" | "secondary" | "danger";
        key: string;
        submits: boolean;
        href?: string | undefined;
        collectsValues?: boolean | undefined;
    }[];
    cardId: string;
    blocks: ({
        options: {
            value: string;
            label: string;
            description?: string | undefined;
        }[];
        type: "choice";
        label: string;
        key: string;
        mode: "single" | "multiple";
        allowOwnAnswer?: boolean | undefined;
    } | {
        type: "diagram";
        nodes: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            id: string;
            kind: "agent" | "system" | "trigger";
            detail: string;
            systemScope?: "internal" | "external" | undefined;
        }[];
        edges: {
            status: "ready" | "unverified" | "needs_setup";
            label: string;
            kind: "sync" | "trigger" | "delegation" | "read" | "write";
            detail: string;
            from: string;
            to: string;
        }[];
    } | {
        type: "portrait";
        locked: boolean;
        styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
    } | {
        type: "text";
        markdown: string;
    } | {
        type: "fields";
        items: {
            value: string;
            label: string;
        }[];
    } | {
        type: "link";
        label: string;
        href: string;
    } | {
        type: "chips";
        items: string[];
        label?: string | undefined;
    } | {
        type: "details";
        summary: string;
        blocks: ({
            type: "text";
            markdown: string;
        } | {
            type: "fields";
            items: {
                value: string;
                label: string;
            }[];
        } | {
            type: "link";
            label: string;
            href: string;
        } | {
            type: "chips";
            items: string[];
            label?: string | undefined;
        })[];
    } | {
        type: "input";
        label: string;
        key: string;
        input: "number" | "date" | "text" | "textarea" | "select" | "checkbox";
        options?: {
            value: string;
            label: string;
        }[] | undefined;
        default?: string | number | boolean | undefined;
        showWhen?: {
            equals: string | boolean;
            field: string;
        } | undefined;
        maxLength?: number | undefined;
        required?: boolean | undefined;
        placeholder?: string | undefined;
    } | {
        type: "secret";
        label: string;
        key: string;
        destinationLabel: string;
        delivery?: "store" | "page" | undefined;
        help?: string | undefined;
    } | {
        type: "image";
        attachmentId: string;
        alt: string;
        caption?: string | undefined;
    })[];
    action: "none" | "respond";
    waitingFor: string[];
    resolution: {
        values: Record<string, string | number | boolean | string[]>;
        at: string;
        actionKey: string;
        secrets: Record<string, "provided">;
        actionLabel: string;
        byUserId: string | null;
        byName: string | null;
        ownAnswers?: Record<string, string> | undefined;
    } | null;
    browserLogin: {
        service: string;
        mode: "session";
        session: "team" | "personal";
        channelId?: string | null | undefined;
        state?: "open" | "waiting" | "signed_in" | undefined;
        sites?: {
            label: string;
            host: string;
        }[] | undefined;
        doorway?: "self" | "here" | undefined;
    } | null;
    message?: string | undefined;
    portrait?: {
        targetName: string;
        self: boolean;
        outcome?: "pending" | "failed" | "saved" | "default" | "superseded" | undefined;
    } | undefined;
    subtitle?: string | undefined;
    clientsQuestion?: boolean | undefined;
    clientsQuestionDelivery?: "sent" | "resuming" | "access_required" | "review_required" | "stopped" | undefined;
    mailCompose?: {
        accountId: string;
        source: "mailbox" | "gmail";
        threadId?: string | undefined;
        folder?: string | undefined;
        inReplyTo?: string | undefined;
        inReplyToUid?: number | undefined;
        uidValidity?: number | undefined;
    } | undefined;
    postingRunId?: string | undefined;
    chatAnswer?: {
        at: string;
        byName: string | null;
    } | null | undefined;
}>;
export type AgentCardPresenter = z.infer<typeof AgentCardPresenterSchema>;
