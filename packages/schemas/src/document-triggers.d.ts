import { z } from 'zod';
/** Which knowledge pages a document trigger can watch. A spreadsheet never: its saves are live cell edits. */
export declare const DocumentTriggerKindSchema: z.ZodEnum<["document", "file"]>;
export type DocumentTriggerKind = z.infer<typeof DocumentTriggerKindSchema>;
/**
 * `save`: every saved version (a save is deliberate — the product has no live
 * collaborative text editing). `publish`: only a newly published version.
 */
export declare const DocumentTriggerFireOnSchema: z.ZodEnum<["save", "publish"]>;
export type DocumentTriggerFireOn = z.infer<typeof DocumentTriggerFireOnSchema>;
/** The quiet window, in seconds: saves inside it wake the agent once. */
export declare const DOCUMENT_TRIGGER_QUIET_SECONDS: {
    readonly default: 180;
    readonly min: 10;
    readonly max: 3600;
};
/**
 * How many times one page may wake one trigger's agent in any 24 hours. A
 * review thread has no work record and so no wake limit of its own; this is
 * its ceiling, whatever loop or burst of saves might otherwise wake it.
 */
export declare const DOCUMENT_TRIGGER_PAGE_WAKES_PER_DAY = 20;
export declare const DocumentTriggerKindsSchema: z.ZodDefault<z.ZodArray<z.ZodEnum<["document", "file"]>, "many">>;
export declare const DocumentTriggerFireOnFieldSchema: z.ZodDefault<z.ZodEnum<["save", "publish"]>>;
export declare const DocumentTriggerQuietSecondsSchema: z.ZodDefault<z.ZodNumber>;
export declare const DocumentTriggerIncludeAgentEditsSchema: z.ZodDefault<z.ZodBoolean>;
export declare const DocumentTriggerLabelsSchema: z.ZodArray<z.ZodString, "many">;
export declare const DocumentTriggerInstructionsSchema: z.ZodObject<{
    general: z.ZodString;
}, "strict", z.ZodTypeAny, {
    general: string;
}, {
    general: string;
}>;
export type DocumentTriggerInstructions = z.infer<typeof DocumentTriggerInstructionsSchema>;
/**
 * The stored `document_changed` config: the space by id, and each narrowing
 * as given (null when absent). Instructions are optional here, as a ticket
 * trigger's are, so that a hand-edited instruction costs that field alone;
 * every create and edit requires them.
 */
export declare const DocumentChangedStoredConfigSchema: z.ZodObject<{
    spaceId: z.ZodString;
    folderPageId: z.ZodDefault<z.ZodNullable<z.ZodString>>;
    pageIds: z.ZodDefault<z.ZodNullable<z.ZodArray<z.ZodString, "many">>>;
    labels: z.ZodDefault<z.ZodNullable<z.ZodArray<z.ZodString, "many">>>;
    kinds: z.ZodDefault<z.ZodArray<z.ZodEnum<["document", "file"]>, "many">>;
    fireOn: z.ZodDefault<z.ZodEnum<["save", "publish"]>>;
    quietSeconds: z.ZodDefault<z.ZodNumber>;
    includeAgentEdits: z.ZodDefault<z.ZodBoolean>;
    instructions: z.ZodOptional<z.ZodObject<{
        general: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        general: string;
    }, {
        general: string;
    }>>;
}, "passthrough", z.ZodTypeAny, z.objectOutputType<{
    spaceId: z.ZodString;
    folderPageId: z.ZodDefault<z.ZodNullable<z.ZodString>>;
    pageIds: z.ZodDefault<z.ZodNullable<z.ZodArray<z.ZodString, "many">>>;
    labels: z.ZodDefault<z.ZodNullable<z.ZodArray<z.ZodString, "many">>>;
    kinds: z.ZodDefault<z.ZodArray<z.ZodEnum<["document", "file"]>, "many">>;
    fireOn: z.ZodDefault<z.ZodEnum<["save", "publish"]>>;
    quietSeconds: z.ZodDefault<z.ZodNumber>;
    includeAgentEdits: z.ZodDefault<z.ZodBoolean>;
    instructions: z.ZodOptional<z.ZodObject<{
        general: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        general: string;
    }, {
        general: string;
    }>>;
}, z.ZodTypeAny, "passthrough">, z.objectInputType<{
    spaceId: z.ZodString;
    folderPageId: z.ZodDefault<z.ZodNullable<z.ZodString>>;
    pageIds: z.ZodDefault<z.ZodNullable<z.ZodArray<z.ZodString, "many">>>;
    labels: z.ZodDefault<z.ZodNullable<z.ZodArray<z.ZodString, "many">>>;
    kinds: z.ZodDefault<z.ZodArray<z.ZodEnum<["document", "file"]>, "many">>;
    fireOn: z.ZodDefault<z.ZodEnum<["save", "publish"]>>;
    quietSeconds: z.ZodDefault<z.ZodNumber>;
    includeAgentEdits: z.ZodDefault<z.ZodBoolean>;
    instructions: z.ZodOptional<z.ZodObject<{
        general: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        general: string;
    }, {
        general: string;
    }>>;
}, z.ZodTypeAny, "passthrough">>;
export type DocumentChangedStoredConfig = z.infer<typeof DocumentChangedStoredConfigSchema>;
/**
 * The page's own facts a trigger's scope is decided on. `ancestorIds` are the
 * page's folders, nearest first — a folder trigger watches its whole subtree.
 */
export type DocumentTriggerScopeFacts = {
    spaceId: string;
    kind: string;
    pageId: string;
    ancestorIds: readonly string[];
    labels: readonly string[];
};
/** Whether a page is one this trigger watches: the space, the kind, and every narrowing it names. */
export declare const documentTriggerWatchesPage: (config: Pick<DocumentChangedStoredConfig, "spaceId" | "folderPageId" | "pageIds" | "labels" | "kinds">, page: DocumentTriggerScopeFacts) => boolean;
/**
 * The queue job's idempotency key while a quiet window is open. The first save
 * of a window enqueues the job delayed by `quietSeconds`; every later save in
 * the window hits this key and adds nothing. The handler releases the key
 * before it reads the page, so a save after that opens the next window.
 */
export declare const documentTriggerPendingKey: (triggerId: string, pageId: string, revision?: string) => string;
/** Every delivery of this trigger for this page starts with this; the newest one is the marker. */
export declare const documentTriggerDeliveryKeyPrefix: (triggerId: string, pageId: string) => string;
/** One delivery per (trigger, page, version it brought the agent up to). */
export declare const documentTriggerDeliveryKey: (triggerId: string, pageId: string, toVersionId: string) => string;
/**
 * Why a quiet window woke nobody. Each writes a skipped delivery, so a person
 * asking "I edited it and nothing happened" has an answer on the Triggers page.
 */
export declare const DocumentTriggerSkipReasonSchema: z.ZodEnum<["agent_edits_only", "out_of_scope", "page_gone", "access_lost", "page_not_readable", "wake_limit", "config_invalid", "no_longer_applies"]>;
export type DocumentTriggerSkipReason = z.infer<typeof DocumentTriggerSkipReasonSchema>;
export declare const DOCUMENT_TRIGGER_SKIP_SENTENCES: {
    readonly agent_edits_only: string;
    readonly out_of_scope: "The document left what this trigger watches before its quiet window ended, so nobody was woken.";
    readonly page_gone: "The document was deleted before its quiet window ended, so nobody was woken.";
    readonly access_lost: string;
    readonly page_not_readable: string;
    readonly wake_limit: string;
    readonly config_invalid: "This trigger's configuration no longer parses, so it matches nothing.";
    readonly no_longer_applies: "By the time this was retried, it no longer woke anyone.";
};
/** Where a document change went: the ticket's live work, the page's own thread, or nowhere (with a reason). */
export declare const DocumentTriggerOutcomeSchema: z.ZodEnum<["ticket_work", "page_thread", "skipped"]>;
export type DocumentTriggerOutcome = z.infer<typeof DocumentTriggerOutcomeSchema>;
/** Who saved the versions a wake covers, by kind: never their words, never the document. */
export declare const DocumentTriggerAuthorKindSchema: z.ZodEnum<["person", "agent"]>;
export type DocumentTriggerAuthorKind = z.infer<typeof DocumentTriggerAuthorKindSchema>;
/**
 * `agent_trigger_deliveries.payload` of a document dispatch: metadata only.
 * No document text, no title — the delivery log is read on the Triggers page,
 * whose readers need not be able to read the document. `toVersionId` is the
 * marker the next window starts from.
 */
export declare const DocumentTriggerDeliveryPayloadSchema: z.ZodEffects<z.ZodObject<{
    pageId: z.ZodString;
    spaceId: z.ZodString;
    projectId: z.ZodString;
    taskId: z.ZodNullable<z.ZodString>;
    kind: z.ZodEnum<["document", "file"]>;
    fireOn: z.ZodEnum<["save", "publish"]>;
    fromVersionId: z.ZodNullable<z.ZodString>;
    fromVersionNumber: z.ZodNullable<z.ZodNumber>;
    toVersionId: z.ZodString;
    toVersionNumber: z.ZodNumber;
    /** Versions saved after the marker, up to and including `toVersionId`. */
    versionsCoalesced: z.ZodNumber;
    /** Who saved the versions that woke the agent, by kind. Empty on a skip. */
    authorKinds: z.ZodArray<z.ZodEnum<["person", "agent"]>, "many">;
    /** The size of the version the agent is brought up to, in characters of stored text. */
    bodyChars: z.ZodNumber;
    outcome: z.ZodEnum<["ticket_work", "page_thread", "skipped"]>;
    skipReason: z.ZodOptional<z.ZodEnum<["agent_edits_only", "out_of_scope", "page_gone", "access_lost", "page_not_readable", "wake_limit", "config_invalid", "no_longer_applies"]>>;
    /** `ticket_work`: the ticket's live work record that was woken. */
    workId: z.ZodOptional<z.ZodString>;
    /** The thread the agent was woken in. */
    threadId: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    outcome: "ticket_work" | "page_thread" | "skipped";
    kind: "document" | "file";
    pageId: string;
    taskId: string | null;
    projectId: string;
    spaceId: string;
    fireOn: "save" | "publish";
    fromVersionId: string | null;
    fromVersionNumber: number | null;
    toVersionId: string;
    toVersionNumber: number;
    versionsCoalesced: number;
    authorKinds: ("agent" | "person")[];
    bodyChars: number;
    threadId?: string | undefined;
    workId?: string | undefined;
    skipReason?: "agent_edits_only" | "out_of_scope" | "page_gone" | "access_lost" | "page_not_readable" | "wake_limit" | "config_invalid" | "no_longer_applies" | undefined;
}, {
    outcome: "ticket_work" | "page_thread" | "skipped";
    kind: "document" | "file";
    pageId: string;
    taskId: string | null;
    projectId: string;
    spaceId: string;
    fireOn: "save" | "publish";
    fromVersionId: string | null;
    fromVersionNumber: number | null;
    toVersionId: string;
    toVersionNumber: number;
    versionsCoalesced: number;
    authorKinds: ("agent" | "person")[];
    bodyChars: number;
    threadId?: string | undefined;
    workId?: string | undefined;
    skipReason?: "agent_edits_only" | "out_of_scope" | "page_gone" | "access_lost" | "page_not_readable" | "wake_limit" | "config_invalid" | "no_longer_applies" | undefined;
}>, {
    outcome: "ticket_work" | "page_thread" | "skipped";
    kind: "document" | "file";
    pageId: string;
    taskId: string | null;
    projectId: string;
    spaceId: string;
    fireOn: "save" | "publish";
    fromVersionId: string | null;
    fromVersionNumber: number | null;
    toVersionId: string;
    toVersionNumber: number;
    versionsCoalesced: number;
    authorKinds: ("agent" | "person")[];
    bodyChars: number;
    threadId?: string | undefined;
    workId?: string | undefined;
    skipReason?: "agent_edits_only" | "out_of_scope" | "page_gone" | "access_lost" | "page_not_readable" | "wake_limit" | "config_invalid" | "no_longer_applies" | undefined;
}, {
    outcome: "ticket_work" | "page_thread" | "skipped";
    kind: "document" | "file";
    pageId: string;
    taskId: string | null;
    projectId: string;
    spaceId: string;
    fireOn: "save" | "publish";
    fromVersionId: string | null;
    fromVersionNumber: number | null;
    toVersionId: string;
    toVersionNumber: number;
    versionsCoalesced: number;
    authorKinds: ("agent" | "person")[];
    bodyChars: number;
    threadId?: string | undefined;
    workId?: string | undefined;
    skipReason?: "agent_edits_only" | "out_of_scope" | "page_gone" | "access_lost" | "page_not_readable" | "wake_limit" | "config_invalid" | "no_longer_applies" | undefined;
}>;
export type DocumentTriggerDeliveryPayload = z.infer<typeof DocumentTriggerDeliveryPayloadSchema>;
/**
 * `Thread.metadata` of a document's own review thread: one per (trigger,
 * page), in the trigger's target channel, where a change that belongs to no
 * live ticket work is reviewed. Never the channel's General thread.
 */
export declare const DocumentTriggerThreadMetadataSchema: z.ZodObject<{
    pageId: z.ZodString;
    triggerId: z.ZodString;
}, "strict", z.ZodTypeAny, {
    triggerId: string;
    pageId: string;
}, {
    triggerId: string;
    pageId: string;
}>;
export type DocumentTriggerThreadMetadata = z.infer<typeof DocumentTriggerThreadMetadataSchema>;
/**
 * A conversation that is a document's review thread, named on the
 * conversation record from the thread's own metadata, so the conversation
 * list folds review threads under Documents as it folds work threads under
 * Tickets. The page's id only: the thread's own title already says as much
 * of the page as its channel may hear.
 */
export declare const DocumentReviewThreadRefSchema: z.ZodObject<{
    pageId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    pageId: string;
}, {
    pageId: string;
}>;
export type DocumentReviewThreadRef = z.infer<typeof DocumentReviewThreadRefSchema>;
/** `{ pageId, triggerId }` on `Thread.metadata`, as `ensureDocumentReviewThread` writes it. */
export declare const documentReviewThreadRefOf: (metadata: unknown) => DocumentReviewThreadRef | null;
/**
 * Whether the agent a change was sent to has reviewed it: `reviewed` once a
 * run that took the change in — the one the delivery started, or one in the
 * same thread started after it was delivered — completed; `sent` until then.
 */
export declare const DocumentReviewStateSchema: z.ZodEnum<["sent", "reviewed"]>;
export type DocumentReviewState = z.infer<typeof DocumentReviewStateSchema>;
/**
 * One row badge in the Finder and the project's Docs tab: the newest wake a
 * document trigger delivered for a page to an agent the viewer may see —
 * *"Sent to CTO for review · v5"*, then *"Reviewed by CTO · v5"* — and the
 * thread it happened in, only for a viewer who may open that thread.
 */
export declare const DocumentReviewRecordSchema: z.ZodObject<{
    pageId: z.ZodString;
    triggerId: z.ZodString;
    agent: z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        id: string;
        name: string;
    }, {
        id: string;
        name: string;
    }>;
    versionNumber: z.ZodNumber;
    state: z.ZodEnum<["sent", "reviewed"]>;
    /** When the change was delivered to the agent. */
    sentAt: z.ZodString;
    /** Where the review happened, only for a viewer who may open that thread. */
    thread: z.ZodNullable<z.ZodObject<{
        id: z.ZodString;
        channelId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        id: string;
        channelId: string;
    }, {
        id: string;
        channelId: string;
    }>>;
}, "strict", z.ZodTypeAny, {
    agent: {
        id: string;
        name: string;
    };
    state: "sent" | "reviewed";
    triggerId: string;
    pageId: string;
    thread: {
        id: string;
        channelId: string;
    } | null;
    versionNumber: number;
    sentAt: string;
}, {
    agent: {
        id: string;
        name: string;
    };
    state: "sent" | "reviewed";
    triggerId: string;
    pageId: string;
    thread: {
        id: string;
        channelId: string;
    } | null;
    versionNumber: number;
    sentAt: string;
}>;
export type DocumentReviewRecord = z.infer<typeof DocumentReviewRecordSchema>;
/**
 * `GET /api/knowledge-base/spaces/:spaceId/document-triggers`: the badges for
 * the pages the viewer asked about and can read, and whether the viewer may
 * set up a trigger (the Triggers routes' own owner gate), which decides
 * whether "Tell an agent when this changes…" is offered.
 */
export declare const SpaceDocumentTriggersRecordSchema: z.ZodObject<{
    viewerCanCreateTriggers: z.ZodBoolean;
    projectId: z.ZodString;
    reviews: z.ZodArray<z.ZodObject<{
        pageId: z.ZodString;
        triggerId: z.ZodString;
        agent: z.ZodObject<{
            id: z.ZodString;
            name: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            id: string;
            name: string;
        }, {
            id: string;
            name: string;
        }>;
        versionNumber: z.ZodNumber;
        state: z.ZodEnum<["sent", "reviewed"]>;
        /** When the change was delivered to the agent. */
        sentAt: z.ZodString;
        /** Where the review happened, only for a viewer who may open that thread. */
        thread: z.ZodNullable<z.ZodObject<{
            id: z.ZodString;
            channelId: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            id: string;
            channelId: string;
        }, {
            id: string;
            channelId: string;
        }>>;
    }, "strict", z.ZodTypeAny, {
        agent: {
            id: string;
            name: string;
        };
        state: "sent" | "reviewed";
        triggerId: string;
        pageId: string;
        thread: {
            id: string;
            channelId: string;
        } | null;
        versionNumber: number;
        sentAt: string;
    }, {
        agent: {
            id: string;
            name: string;
        };
        state: "sent" | "reviewed";
        triggerId: string;
        pageId: string;
        thread: {
            id: string;
            channelId: string;
        } | null;
        versionNumber: number;
        sentAt: string;
    }>, "many">;
}, "strict", z.ZodTypeAny, {
    projectId: string;
    viewerCanCreateTriggers: boolean;
    reviews: {
        agent: {
            id: string;
            name: string;
        };
        state: "sent" | "reviewed";
        triggerId: string;
        pageId: string;
        thread: {
            id: string;
            channelId: string;
        } | null;
        versionNumber: number;
        sentAt: string;
    }[];
}, {
    projectId: string;
    viewerCanCreateTriggers: boolean;
    reviews: {
        agent: {
            id: string;
            name: string;
        };
        state: "sent" | "reviewed";
        triggerId: string;
        pageId: string;
        thread: {
            id: string;
            channelId: string;
        } | null;
        versionNumber: number;
        sentAt: string;
    }[];
}>;
export type SpaceDocumentTriggersRecord = z.infer<typeof SpaceDocumentTriggersRecordSchema>;
