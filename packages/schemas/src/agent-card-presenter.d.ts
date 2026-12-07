import { z } from 'zod';
import type { PresentedAgentCardBlockSchema, AgentCardStatusSchema, AgentCardResolutionSchema, AgentCardChatAnswerSchema } from './agent-card.js';
/**
 * What one viewer may see and do. `action` is the only "is this still
 * actionable?" flag the client trusts: it folds status, expiry, and whether
 * this particular viewer is a respondent into one server decision.
 */
export declare const BROWSER_SIGN_IN_MAX_SITES = 6;
/** A page the agent left open for the person to sign in on. */
export declare const BrowserSignInSiteSchema: z.ZodObject<{
    label: z.ZodString;
    /** Host of that page, read from the tab by the worker: "www.amazon.co.uk". */
    host: z.ZodString;
}, "strict", z.ZodTypeAny, {
    label: string;
    host: string;
}, {
    label: string;
    host: string;
}>;
export type BrowserSignInSite = z.infer<typeof BrowserSignInSiteSchema>;
/**
 * Where "Open computer" leads. `here`: this conversation is the private home
 * of the card's agent and this person, so they drive the agent's own tabs in
 * its Browser tool. `self`: their own browser, in their conversation with
 * themselves, on the session the card names.
 */
export declare const BrowserSignInDoorwaySchema: z.ZodEnum<["here", "self"]>;
export type BrowserSignInDoorway = z.infer<typeof BrowserSignInDoorwaySchema>;
/**
 * `waiting`: nobody has taken the controls on this session since the card.
 * `open`: this person has a live browser on it now. `signed_in`: they took
 * the controls since the card and no browser of theirs is open on it, so Done
 * will be accepted. Computed at read time; never stored.
 */
export declare const BrowserSignInStateSchema: z.ZodEnum<["waiting", "open", "signed_in"]>;
export type BrowserSignInState = z.infer<typeof BrowserSignInStateSchema>;
export declare const BrowserLoginCardPresenterSchema: z.ZodObject<{
    mode: z.ZodLiteral<"session">;
    service: z.ZodString;
    /** Which of the person's browsers the sign-in belongs in. */
    session: z.ZodEnum<["personal", "team"]>;
    /** The pages to sign in on. Absent from a server that predates them. */
    sites: z.ZodOptional<z.ZodArray<z.ZodObject<{
        label: z.ZodString;
        /** Host of that page, read from the tab by the worker: "www.amazon.co.uk". */
        host: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        label: string;
        host: string;
    }, {
        label: string;
        host: string;
    }>, "many">>;
    /** Absent means `self`. */
    doorway: z.ZodOptional<z.ZodEnum<["here", "self"]>>;
    /** The conversation `here` opens; null for `self`. */
    channelId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    /** Absent means `waiting`. */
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
}>;
/**
 * What an agent's sign-in card keeps (`AgentCard.browserLogin`): the saved
 * session the login belongs in, which the person signs in to through their
 * own direct browser. Done resumes the run once their login is there.
 */
export declare const BrowserSignInCardRecordSchema: z.ZodObject<{
    agentBrowserId: z.ZodString;
    mode: z.ZodLiteral<"session">;
    service: z.ZodString;
    session: z.ZodEnum<["personal", "team"]>;
    /** The agent's own tabs it left open for the person; absent on older cards. */
    sites: z.ZodOptional<z.ZodArray<z.ZodObject<{
        label: z.ZodString;
        /** Host of that page, read from the tab by the worker: "www.amazon.co.uk". */
        host: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        label: string;
        host: string;
    }, {
        label: string;
        host: string;
    }>, "many">>;
}, "strict", z.ZodTypeAny, {
    service: string;
    mode: "session";
    agentBrowserId: string;
    session: "team" | "personal";
    sites?: {
        label: string;
        host: string;
    }[] | undefined;
}, {
    service: string;
    mode: "session";
    agentBrowserId: string;
    session: "team" | "personal";
    sites?: {
        label: string;
        host: string;
    }[] | undefined;
}>;
export type BrowserSignInCardRecord = z.infer<typeof BrowserSignInCardRecordSchema>;
export type BrowserLoginCardPresenter = z.infer<typeof BrowserLoginCardPresenterSchema>;
export declare const createAgentCardPresenterSchema: (parts: {
    blocks: typeof PresentedAgentCardBlockSchema;
    status: typeof AgentCardStatusSchema;
    resolution: typeof AgentCardResolutionSchema;
    chatAnswer: typeof AgentCardChatAnswerSchema;
}) => z.ZodObject<{
    /** Derived from the server-owned Clients binding, never a model-authored template. */
    clientsQuestion: z.ZodOptional<z.ZodBoolean>;
    /** Current delivery facts from the exact server-owned customer question, only on its readable staff card. */
    clientsQuestionDelivery: z.ZodOptional<z.ZodEnum<["resuming", "sent", "access_required", "review_required", "stopped"]>>;
    /** Frozen server mail reference; editable form values never supply it. */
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
    /** The posting run, only when its thought log belongs to this conversation. */
    postingRunId: z.ZodOptional<z.ZodString>;
    threadId: z.ZodString;
    agentId: z.ZodString;
    agentName: z.ZodNullable<z.ZodString>;
    title: z.ZodString;
    subtitle: z.ZodOptional<z.ZodString>;
    /** The agent's own words, rendered above the header in the same bubble. */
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
        destinationLabel: z.ZodString;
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
    /** Display names of the people the agent asked; empty when anyone may press. */
    waitingFor: z.ZodArray<z.ZodString, "many">;
    resolution: z.ZodNullable<z.ZodObject<{
        actionKey: z.ZodString;
        actionLabel: z.ZodString;
        byUserId: z.ZodNullable<z.ZodString>;
        byName: z.ZodNullable<z.ZodString>;
        at: z.ZodString;
        values: z.ZodRecord<z.ZodString, z.ZodUnion<[z.ZodString, z.ZodNumber, z.ZodBoolean, z.ZodArray<z.ZodString, "many">]>>;
        ownAnswers: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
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
    /** Set when the card was answered in chat; absent or null otherwise. */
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
    /** Private login-grant facts, visible only to the card's respondent. */
    browserLogin: z.ZodNullable<z.ZodObject<{
        mode: z.ZodLiteral<"session">;
        service: z.ZodString;
        /** Which of the person's browsers the sign-in belongs in. */
        session: z.ZodEnum<["personal", "team"]>;
        /** The pages to sign in on. Absent from a server that predates them. */
        sites: z.ZodOptional<z.ZodArray<z.ZodObject<{
            label: z.ZodString;
            /** Host of that page, read from the tab by the worker: "www.amazon.co.uk". */
            host: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            label: string;
            host: string;
        }, {
            label: string;
            host: string;
        }>, "many">>;
        /** Absent means `self`. */
        doorway: z.ZodOptional<z.ZodEnum<["here", "self"]>>;
        /** The conversation `here` opens; null for `self`. */
        channelId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        /** Absent means `waiting`. */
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
