import { z } from 'zod';
/**
 * External board sources: the contracts the API, the worker and the admin all
 * read. Adapter-side shapes live in `@nessie/board-sources`; these are the
 * persisted and wire shapes.
 */
export declare const BoardSourceProviderSchema: z.ZodEnum<["jira", "linear", "trello", "github"]>;
export type BoardSourceProvider = z.infer<typeof BoardSourceProviderSchema>;
export declare const BoardSourceConnectionStatusSchema: z.ZodEnum<["active", "needs_reauthorization", "revoked"]>;
export type BoardSourceConnectionStatus = z.infer<typeof BoardSourceConnectionStatusSchema>;
export declare const BoardSourceAuthMethodSchema: z.ZodEnum<["oauth", "api_key"]>;
export type BoardSourceAuthMethod = z.infer<typeof BoardSourceAuthMethodSchema>;
/**
 * One field of a provider's pasted-credential form, as the adapter declares it.
 * `secret` values are write-only — they go up and are never sent back.
 */
export declare const CredentialFieldSchema: z.ZodObject<{
    key: any;
    label: any;
    kind: z.ZodEnum<["secret", "text", "email", "url"]>;
    help: z.ZodOptional<z.ZodString>;
    placeholder: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    key?: unknown;
    label?: unknown;
    kind?: unknown;
    help?: unknown;
    placeholder?: unknown;
}, {
    [x: string]: any;
    key?: unknown;
    label?: unknown;
    kind?: unknown;
    help?: unknown;
    placeholder?: unknown;
}>;
export declare const CredentialFormSchema: z.ZodObject<{
    createUrl: z.ZodString;
    createLabel: any;
    fields: z.ZodArray<z.ZodObject<{
        key: any;
        label: any;
        kind: z.ZodEnum<["secret", "text", "email", "url"]>;
        help: z.ZodOptional<z.ZodString>;
        placeholder: z.ZodOptional<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        key?: unknown;
        label?: unknown;
        kind?: unknown;
        help?: unknown;
        placeholder?: unknown;
    }, {
        [x: string]: any;
        key?: unknown;
        label?: unknown;
        kind?: unknown;
        help?: unknown;
        placeholder?: unknown;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    createUrl?: unknown;
    createLabel?: unknown;
    fields?: unknown;
}, {
    [x: string]: any;
    createUrl?: unknown;
    createLabel?: unknown;
    fields?: unknown;
}>;
export type CredentialForm = z.infer<typeof CredentialFormSchema>;
/** What `GET /api/board-sources/providers` answers: the ways in, per provider. */
export declare const BoardSourceProviderMethodsSchema: z.ZodObject<{
    provider: z.ZodEnum<["jira", "linear", "trello", "github"]>;
    methods: z.ZodArray<z.ZodEnum<["oauth", "api_key"]>, "many">;
    apiKeyForm: z.ZodNullable<z.ZodObject<{
        createUrl: z.ZodString;
        createLabel: any;
        fields: z.ZodArray<z.ZodObject<{
            key: any;
            label: any;
            kind: z.ZodEnum<["secret", "text", "email", "url"]>;
            help: z.ZodOptional<z.ZodString>;
            placeholder: z.ZodOptional<z.ZodString>;
        }, "strip", z.ZodTypeAny, {
            [x: string]: any;
            key?: unknown;
            label?: unknown;
            kind?: unknown;
            help?: unknown;
            placeholder?: unknown;
        }, {
            [x: string]: any;
            key?: unknown;
            label?: unknown;
            kind?: unknown;
            help?: unknown;
            placeholder?: unknown;
        }>, "many">;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        createUrl?: unknown;
        createLabel?: unknown;
        fields?: unknown;
    }, {
        [x: string]: any;
        createUrl?: unknown;
        createLabel?: unknown;
        fields?: unknown;
    }>>;
}, "strip", z.ZodTypeAny, {
    provider: "jira" | "linear" | "github" | "trello";
    methods: ("oauth" | "api_key")[];
    apiKeyForm: {
        [x: string]: any;
        createUrl?: unknown;
        createLabel?: unknown;
        fields?: unknown;
    } | null;
}, {
    provider: "jira" | "linear" | "github" | "trello";
    methods: ("oauth" | "api_key")[];
    apiKeyForm: {
        [x: string]: any;
        createUrl?: unknown;
        createLabel?: unknown;
        fields?: unknown;
    } | null;
}>;
export type BoardSourceProviderMethods = z.infer<typeof BoardSourceProviderMethodsSchema>;
/**
 * The pasted values, keyed by the form's own field keys. Deliberately a loose
 * record: which keys are required is the adapter's declaration, and duplicating
 * it here would be two schemas to keep in step.
 */
export declare const ConnectApiKeyBodySchema: z.ZodObject<{
    values: z.ZodRecord<z.ZodString, z.ZodString>;
}, "strip", z.ZodTypeAny, {
    values: Record<string, string>;
}, {
    values: Record<string, string>;
}>;
export type ConnectApiKeyBody = z.infer<typeof ConnectApiKeyBodySchema>;
export declare const BoardSourceWriteModeSchema: z.ZodEnum<["read_only", "read_write"]>;
export type BoardSourceWriteMode = z.infer<typeof BoardSourceWriteModeSchema>;
export declare const BoardSourceHealthSchema: z.ZodEnum<["active", "paused", "needs_reauthorization", "owner_inactive", "misconfigured", "error"]>;
export type BoardSourceHealth = z.infer<typeof BoardSourceHealthSchema>;
/**
 * Where an external state lands. `archived` is not a column category — it is
 * how a cancelled or deleted upstream item leaves the board — and `null` means
 * a person has not decided yet, which moves the source to `misconfigured`
 * rather than guessing.
 */
export declare const BoardSourceStateTargetSchema: z.ZodUnion<[z.ZodEnum<["todo", "in_progress", "review", "done"]>, z.ZodLiteral<"archived">, z.ZodNull]>;
export declare const BoardSourceStateMappingSchema: z.ZodObject<{
    externalStateId: any;
    externalStateName: any;
    category: z.ZodUnion<[z.ZodEnum<["todo", "in_progress", "review", "done"]>, z.ZodLiteral<"archived">, z.ZodNull]>;
    /**
     * The state a write-back into this category writes. Required rather than
     * defaulted: the mapping is edited and sent as a whole document, and a
     * `.default()` would make the schema's input and output types diverge for
     * every caller that parses a request body.
     */
    isDefaultForCategory: z.ZodBoolean;
    /** A removed provider state keeps its historical column but accepts no new moves. */
    retired: z.ZodOptional<z.ZodBoolean>;
}, "strict", z.ZodTypeAny, {
    [x: string]: any;
    externalStateId?: unknown;
    externalStateName?: unknown;
    category?: unknown;
    isDefaultForCategory?: unknown;
    retired?: unknown;
}, {
    [x: string]: any;
    externalStateId?: unknown;
    externalStateName?: unknown;
    category?: unknown;
    isDefaultForCategory?: unknown;
    retired?: unknown;
}>;
export type BoardSourceStateMapping = z.infer<typeof BoardSourceStateMappingSchema>;
/**
 * A category has one write-back destination at most. `archived` and `null`
 * are not destinations, so neither can name a default.
 */
export declare const BoardSourceStateMappingsSchema: z.ZodEffects<z.ZodArray<z.ZodObject<{
    externalStateId: any;
    externalStateName: any;
    category: z.ZodUnion<[z.ZodEnum<["todo", "in_progress", "review", "done"]>, z.ZodLiteral<"archived">, z.ZodNull]>;
    /**
     * The state a write-back into this category writes. Required rather than
     * defaulted: the mapping is edited and sent as a whole document, and a
     * `.default()` would make the schema's input and output types diverge for
     * every caller that parses a request body.
     */
    isDefaultForCategory: z.ZodBoolean;
    /** A removed provider state keeps its historical column but accepts no new moves. */
    retired: z.ZodOptional<z.ZodBoolean>;
}, "strict", z.ZodTypeAny, {
    [x: string]: any;
    externalStateId?: unknown;
    externalStateName?: unknown;
    category?: unknown;
    isDefaultForCategory?: unknown;
    retired?: unknown;
}, {
    [x: string]: any;
    externalStateId?: unknown;
    externalStateName?: unknown;
    category?: unknown;
    isDefaultForCategory?: unknown;
    retired?: unknown;
}>, "many">, {
    [x: string]: any;
    externalStateId?: unknown;
    externalStateName?: unknown;
    category?: unknown;
    isDefaultForCategory?: unknown;
    retired?: unknown;
}[], {
    [x: string]: any;
    externalStateId?: unknown;
    externalStateName?: unknown;
    category?: unknown;
    isDefaultForCategory?: unknown;
    retired?: unknown;
}[]>;
/** A native task field an external field may target, or one custom definition. */
export declare const BoardSourceFieldTargetSchema: z.ZodUnion<[z.ZodLiteral<"native:priority">, z.ZodLiteral<"native:dueDate">, z.ZodLiteral<"native:storyPoints">, z.ZodLiteral<"native:title">, z.ZodLiteral<"native:detail">, z.ZodLiteral<"native:labels">, z.ZodString]>;
export declare const BoardSourceFieldMappingSchema: z.ZodObject<{
    externalKey: any;
    externalLabel: any;
    target: z.ZodUnion<[z.ZodLiteral<"native:priority">, z.ZodLiteral<"native:dueDate">, z.ZodLiteral<"native:storyPoints">, z.ZodLiteral<"native:title">, z.ZodLiteral<"native:detail">, z.ZodLiteral<"native:labels">, z.ZodString]>;
    /** External option id → Nessie option id, for select-shaped fields. */
    valueMap: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
}, "strict", z.ZodTypeAny, {
    [x: string]: any;
    externalKey?: unknown;
    externalLabel?: unknown;
    target?: unknown;
    valueMap?: unknown;
}, {
    [x: string]: any;
    externalKey?: unknown;
    externalLabel?: unknown;
    target?: unknown;
    valueMap?: unknown;
}>;
export type BoardSourceFieldMapping = z.infer<typeof BoardSourceFieldMappingSchema>;
export declare const BoardSourceIdentityLinkRecordSchema: z.ZodObject<{
    id: z.ZodString;
    externalUserId: any;
    externalDisplayName: z.ZodNullable<z.ZodString>;
    userId: any;
    agentId: any;
    matchedBy: z.ZodEnum<["email", "manual"]>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    id?: unknown;
    externalUserId?: unknown;
    externalDisplayName?: unknown;
    userId?: unknown;
    agentId?: unknown;
    matchedBy?: unknown;
}, {
    [x: string]: any;
    id?: unknown;
    externalUserId?: unknown;
    externalDisplayName?: unknown;
    userId?: unknown;
    agentId?: unknown;
    matchedBy?: unknown;
}>;
export type BoardSourceIdentityLinkRecord = z.infer<typeof BoardSourceIdentityLinkRecordSchema>;
export declare const BoardSourceConnectionRecordSchema: z.ZodObject<{
    id: z.ZodString;
    provider: z.ZodEnum<["jira", "linear", "trello", "github"]>;
    status: z.ZodEnum<["active", "needs_reauthorization", "revoked"]>;
    authMethod: z.ZodEnum<["oauth", "api_key"]>;
    externalAccountId: z.ZodString;
    externalTenantId: z.ZodString;
    ownerUserId: any;
    ownerDisplayName: z.ZodNullable<z.ZodString>;
    /** Whether the caller is the person whose authority this connection carries. */
    isOwnedByViewer: z.ZodBoolean;
    lastVerifiedAt: any;
    createdAt: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    id?: unknown;
    provider?: unknown;
    status?: unknown;
    authMethod?: unknown;
    externalAccountId?: unknown;
    externalTenantId?: unknown;
    ownerUserId?: unknown;
    ownerDisplayName?: unknown;
    isOwnedByViewer?: unknown;
    lastVerifiedAt?: unknown;
    createdAt?: unknown;
}, {
    [x: string]: any;
    id?: unknown;
    provider?: unknown;
    status?: unknown;
    authMethod?: unknown;
    externalAccountId?: unknown;
    externalTenantId?: unknown;
    ownerUserId?: unknown;
    ownerDisplayName?: unknown;
    isOwnedByViewer?: unknown;
    lastVerifiedAt?: unknown;
    createdAt?: unknown;
}>;
export type BoardSourceConnectionRecord = z.infer<typeof BoardSourceConnectionRecordSchema>;
export declare const BoardSourceRecordSchema: z.ZodObject<{
    boardId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    id: z.ZodString;
    projectId: any;
    connectionId: z.ZodString;
    provider: z.ZodEnum<["jira", "linear", "trello", "github"]>;
    name: any;
    container: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    containerKey: z.ZodString;
    writeMode: z.ZodEnum<["read_only", "read_write"]>;
    syncWindowDays: z.ZodNumber;
    healthState: z.ZodEnum<["active", "paused", "needs_reauthorization", "owner_inactive", "misconfigured", "error"]>;
    healthReason: z.ZodNullable<z.ZodString>;
    healthDetail: z.ZodNullable<z.ZodString>;
    lastSyncCompletedAt: any;
    /**
     * When the run now in flight began. On the record rather than derived,
     * because "Sync now" has to be able to say it is doing something: a claimed
     * source shows a start with no completion after it, and that is the only
     * honest signal that a sweep picked the job up.
     */
    lastSyncStartedAt: any;
    lastErrorCode: z.ZodNullable<z.ZodString>;
    /**
     * Whether the provider is pushing changes at this deployment, rather than the
     * board waiting for the next poll. It answers the question a person actually
     * has in front of a stale-looking board — "will this update on its own?" —
     * and it is a real difference: seconds against `pollingIntervalMinutes`.
     */
    webhookActive: z.ZodBoolean;
    /** How long the board can lag when nothing is pushed. Null: no poll declared. */
    pollingIntervalMinutes: z.ZodNullable<z.ZodNumber>;
    /** Whose delegated authority the sync runs under. */
    connectionOwnerUserId: any;
    connectionOwnerDisplayName: z.ZodNullable<z.ZodString>;
    itemCount: z.ZodNumber;
    stateMapping: z.ZodEffects<z.ZodArray<z.ZodObject<{
        externalStateId: any;
        externalStateName: any;
        category: z.ZodUnion<[z.ZodEnum<["todo", "in_progress", "review", "done"]>, z.ZodLiteral<"archived">, z.ZodNull]>;
        /**
         * The state a write-back into this category writes. Required rather than
         * defaulted: the mapping is edited and sent as a whole document, and a
         * `.default()` would make the schema's input and output types diverge for
         * every caller that parses a request body.
         */
        isDefaultForCategory: z.ZodBoolean;
        /** A removed provider state keeps its historical column but accepts no new moves. */
        retired: z.ZodOptional<z.ZodBoolean>;
    }, "strict", z.ZodTypeAny, {
        [x: string]: any;
        externalStateId?: unknown;
        externalStateName?: unknown;
        category?: unknown;
        isDefaultForCategory?: unknown;
        retired?: unknown;
    }, {
        [x: string]: any;
        externalStateId?: unknown;
        externalStateName?: unknown;
        category?: unknown;
        isDefaultForCategory?: unknown;
        retired?: unknown;
    }>, "many">, {
        [x: string]: any;
        externalStateId?: unknown;
        externalStateName?: unknown;
        category?: unknown;
        isDefaultForCategory?: unknown;
        retired?: unknown;
    }[], {
        [x: string]: any;
        externalStateId?: unknown;
        externalStateName?: unknown;
        category?: unknown;
        isDefaultForCategory?: unknown;
        retired?: unknown;
    }[]>;
    linearBoardConfig: z.ZodOptional<z.ZodNullable<z.ZodEffects<z.ZodObject<{
        aggregateBoardId: z.ZodString;
        fallback: z.ZodObject<{
            projectId: z.ZodString;
            boardId: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            projectId: string;
            boardId: string;
        }, {
            projectId: string;
            boardId: string;
        }>;
        projectIds: any;
        projectRoutes: z.ZodArray<z.ZodObject<{
            projectId: z.ZodString;
            boardId: z.ZodString;
        } & {
            externalProjectId: any;
            externalProjectName: z.ZodString;
            archived: z.ZodBoolean;
        }, "strict", z.ZodTypeAny, {
            [x: string]: any;
            projectId?: unknown;
            boardId?: unknown;
            externalProjectId?: unknown;
            externalProjectName?: unknown;
            archived?: unknown;
        }, {
            [x: string]: any;
            projectId?: unknown;
            boardId?: unknown;
            externalProjectId?: unknown;
            externalProjectName?: unknown;
            archived?: unknown;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        [x: string]: any;
        aggregateBoardId?: unknown;
        fallback?: unknown;
        projectIds?: unknown;
        projectRoutes?: unknown;
    }, {
        [x: string]: any;
        aggregateBoardId?: unknown;
        fallback?: unknown;
        projectIds?: unknown;
        projectRoutes?: unknown;
    }>, {
        [x: string]: any;
        aggregateBoardId?: unknown;
        fallback?: unknown;
        projectIds?: unknown;
        projectRoutes?: unknown;
    }, {
        [x: string]: any;
        aggregateBoardId?: unknown;
        fallback?: unknown;
        projectIds?: unknown;
        projectRoutes?: unknown;
    }>>>;
    managedBoards: z.ZodOptional<z.ZodBoolean>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    boardId?: unknown;
    id?: unknown;
    projectId?: unknown;
    connectionId?: unknown;
    provider?: unknown;
    name?: unknown;
    container?: unknown;
    containerKey?: unknown;
    writeMode?: unknown;
    syncWindowDays?: unknown;
    healthState?: unknown;
    healthReason?: unknown;
    healthDetail?: unknown;
    lastSyncCompletedAt?: unknown;
    lastSyncStartedAt?: unknown;
    lastErrorCode?: unknown;
    webhookActive?: unknown;
    pollingIntervalMinutes?: unknown;
    connectionOwnerUserId?: unknown;
    connectionOwnerDisplayName?: unknown;
    itemCount?: unknown;
    stateMapping?: unknown;
    linearBoardConfig?: unknown;
    managedBoards?: unknown;
}, {
    [x: string]: any;
    boardId?: unknown;
    id?: unknown;
    projectId?: unknown;
    connectionId?: unknown;
    provider?: unknown;
    name?: unknown;
    container?: unknown;
    containerKey?: unknown;
    writeMode?: unknown;
    syncWindowDays?: unknown;
    healthState?: unknown;
    healthReason?: unknown;
    healthDetail?: unknown;
    lastSyncCompletedAt?: unknown;
    lastSyncStartedAt?: unknown;
    lastErrorCode?: unknown;
    webhookActive?: unknown;
    pollingIntervalMinutes?: unknown;
    connectionOwnerUserId?: unknown;
    connectionOwnerDisplayName?: unknown;
    itemCount?: unknown;
    stateMapping?: unknown;
    linearBoardConfig?: unknown;
    managedBoards?: unknown;
}>;
export type BoardSourceRecord = z.infer<typeof BoardSourceRecordSchema>;
export declare const BoardSourceDetailRecordSchema: z.ZodObject<{
    boardId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    id: z.ZodString;
    projectId: any;
    connectionId: z.ZodString;
    provider: z.ZodEnum<["jira", "linear", "trello", "github"]>;
    name: any;
    container: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    containerKey: z.ZodString;
    writeMode: z.ZodEnum<["read_only", "read_write"]>;
    syncWindowDays: z.ZodNumber;
    healthState: z.ZodEnum<["active", "paused", "needs_reauthorization", "owner_inactive", "misconfigured", "error"]>;
    healthReason: z.ZodNullable<z.ZodString>;
    healthDetail: z.ZodNullable<z.ZodString>;
    lastSyncCompletedAt: any;
    /**
     * When the run now in flight began. On the record rather than derived,
     * because "Sync now" has to be able to say it is doing something: a claimed
     * source shows a start with no completion after it, and that is the only
     * honest signal that a sweep picked the job up.
     */
    lastSyncStartedAt: any;
    lastErrorCode: z.ZodNullable<z.ZodString>;
    /**
     * Whether the provider is pushing changes at this deployment, rather than the
     * board waiting for the next poll. It answers the question a person actually
     * has in front of a stale-looking board — "will this update on its own?" —
     * and it is a real difference: seconds against `pollingIntervalMinutes`.
     */
    webhookActive: z.ZodBoolean;
    /** How long the board can lag when nothing is pushed. Null: no poll declared. */
    pollingIntervalMinutes: z.ZodNullable<z.ZodNumber>;
    /** Whose delegated authority the sync runs under. */
    connectionOwnerUserId: any;
    connectionOwnerDisplayName: z.ZodNullable<z.ZodString>;
    itemCount: z.ZodNumber;
    stateMapping: z.ZodEffects<z.ZodArray<z.ZodObject<{
        externalStateId: any;
        externalStateName: any;
        category: z.ZodUnion<[z.ZodEnum<["todo", "in_progress", "review", "done"]>, z.ZodLiteral<"archived">, z.ZodNull]>;
        /**
         * The state a write-back into this category writes. Required rather than
         * defaulted: the mapping is edited and sent as a whole document, and a
         * `.default()` would make the schema's input and output types diverge for
         * every caller that parses a request body.
         */
        isDefaultForCategory: z.ZodBoolean;
        /** A removed provider state keeps its historical column but accepts no new moves. */
        retired: z.ZodOptional<z.ZodBoolean>;
    }, "strict", z.ZodTypeAny, {
        [x: string]: any;
        externalStateId?: unknown;
        externalStateName?: unknown;
        category?: unknown;
        isDefaultForCategory?: unknown;
        retired?: unknown;
    }, {
        [x: string]: any;
        externalStateId?: unknown;
        externalStateName?: unknown;
        category?: unknown;
        isDefaultForCategory?: unknown;
        retired?: unknown;
    }>, "many">, {
        [x: string]: any;
        externalStateId?: unknown;
        externalStateName?: unknown;
        category?: unknown;
        isDefaultForCategory?: unknown;
        retired?: unknown;
    }[], {
        [x: string]: any;
        externalStateId?: unknown;
        externalStateName?: unknown;
        category?: unknown;
        isDefaultForCategory?: unknown;
        retired?: unknown;
    }[]>;
    linearBoardConfig: z.ZodOptional<z.ZodNullable<z.ZodEffects<z.ZodObject<{
        aggregateBoardId: z.ZodString;
        fallback: z.ZodObject<{
            projectId: z.ZodString;
            boardId: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            projectId: string;
            boardId: string;
        }, {
            projectId: string;
            boardId: string;
        }>;
        projectIds: any;
        projectRoutes: z.ZodArray<z.ZodObject<{
            projectId: z.ZodString;
            boardId: z.ZodString;
        } & {
            externalProjectId: any;
            externalProjectName: z.ZodString;
            archived: z.ZodBoolean;
        }, "strict", z.ZodTypeAny, {
            [x: string]: any;
            projectId?: unknown;
            boardId?: unknown;
            externalProjectId?: unknown;
            externalProjectName?: unknown;
            archived?: unknown;
        }, {
            [x: string]: any;
            projectId?: unknown;
            boardId?: unknown;
            externalProjectId?: unknown;
            externalProjectName?: unknown;
            archived?: unknown;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        [x: string]: any;
        aggregateBoardId?: unknown;
        fallback?: unknown;
        projectIds?: unknown;
        projectRoutes?: unknown;
    }, {
        [x: string]: any;
        aggregateBoardId?: unknown;
        fallback?: unknown;
        projectIds?: unknown;
        projectRoutes?: unknown;
    }>, {
        [x: string]: any;
        aggregateBoardId?: unknown;
        fallback?: unknown;
        projectIds?: unknown;
        projectRoutes?: unknown;
    }, {
        [x: string]: any;
        aggregateBoardId?: unknown;
        fallback?: unknown;
        projectIds?: unknown;
        projectRoutes?: unknown;
    }>>>;
    managedBoards: z.ZodOptional<z.ZodBoolean>;
} & {
    linearProjects: z.ZodOptional<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
        archived: z.ZodBoolean;
        state: z.ZodOptional<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        id: string;
        name: string;
        archived: boolean;
        state?: string | undefined;
    }, {
        id: string;
        name: string;
        archived: boolean;
        state?: string | undefined;
    }>, "many">>;
    discoveryAvailable: z.ZodOptional<z.ZodBoolean>;
    fieldMappings: z.ZodArray<z.ZodObject<{
        externalKey: any;
        externalLabel: any;
        target: z.ZodUnion<[z.ZodLiteral<"native:priority">, z.ZodLiteral<"native:dueDate">, z.ZodLiteral<"native:storyPoints">, z.ZodLiteral<"native:title">, z.ZodLiteral<"native:detail">, z.ZodLiteral<"native:labels">, z.ZodString]>;
        /** External option id → Nessie option id, for select-shaped fields. */
        valueMap: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    }, "strict", z.ZodTypeAny, {
        [x: string]: any;
        externalKey?: unknown;
        externalLabel?: unknown;
        target?: unknown;
        valueMap?: unknown;
    }, {
        [x: string]: any;
        externalKey?: unknown;
        externalLabel?: unknown;
        target?: unknown;
        valueMap?: unknown;
    }>, "many">;
    identityLinks: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        externalUserId: any;
        externalDisplayName: z.ZodNullable<z.ZodString>;
        userId: any;
        agentId: any;
        matchedBy: z.ZodEnum<["email", "manual"]>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        externalUserId?: unknown;
        externalDisplayName?: unknown;
        userId?: unknown;
        agentId?: unknown;
        matchedBy?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        externalUserId?: unknown;
        externalDisplayName?: unknown;
        userId?: unknown;
        agentId?: unknown;
        matchedBy?: unknown;
    }>, "many">;
    /** The container as last described, so the mapping tables have rows to show. */
    states: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        id: string;
        name: string;
    }, {
        id: string;
        name: string;
    }>, "many">;
    fields: z.ZodArray<z.ZodObject<{
        key: z.ZodString;
        label: z.ZodString;
        type: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        type: string;
        label: string;
        key: string;
    }, {
        type: string;
        label: string;
        key: string;
    }>, "many">;
    members: z.ZodArray<z.ZodObject<{
        externalUserId: z.ZodString;
        displayName: z.ZodString;
        email: z.ZodOptional<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        displayName: string;
        externalUserId: string;
        email?: string | undefined;
    }, {
        displayName: string;
        externalUserId: string;
        email?: string | undefined;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    boardId?: unknown;
    id?: unknown;
    projectId?: unknown;
    connectionId?: unknown;
    provider?: unknown;
    name?: unknown;
    container?: unknown;
    containerKey?: unknown;
    writeMode?: unknown;
    syncWindowDays?: unknown;
    healthState?: unknown;
    healthReason?: unknown;
    healthDetail?: unknown;
    lastSyncCompletedAt?: unknown;
    lastSyncStartedAt?: unknown;
    lastErrorCode?: unknown;
    webhookActive?: unknown;
    pollingIntervalMinutes?: unknown;
    connectionOwnerUserId?: unknown;
    connectionOwnerDisplayName?: unknown;
    itemCount?: unknown;
    stateMapping?: unknown;
    linearBoardConfig?: unknown;
    managedBoards?: unknown;
    linearProjects?: unknown;
    discoveryAvailable?: unknown;
    fieldMappings?: unknown;
    identityLinks?: unknown;
    states?: unknown;
    fields?: unknown;
    members?: unknown;
}, {
    [x: string]: any;
    boardId?: unknown;
    id?: unknown;
    projectId?: unknown;
    connectionId?: unknown;
    provider?: unknown;
    name?: unknown;
    container?: unknown;
    containerKey?: unknown;
    writeMode?: unknown;
    syncWindowDays?: unknown;
    healthState?: unknown;
    healthReason?: unknown;
    healthDetail?: unknown;
    lastSyncCompletedAt?: unknown;
    lastSyncStartedAt?: unknown;
    lastErrorCode?: unknown;
    webhookActive?: unknown;
    pollingIntervalMinutes?: unknown;
    connectionOwnerUserId?: unknown;
    connectionOwnerDisplayName?: unknown;
    itemCount?: unknown;
    stateMapping?: unknown;
    linearBoardConfig?: unknown;
    managedBoards?: unknown;
    linearProjects?: unknown;
    discoveryAvailable?: unknown;
    fieldMappings?: unknown;
    identityLinks?: unknown;
    states?: unknown;
    fields?: unknown;
    members?: unknown;
}>;
export type BoardSourceDetailRecord = z.infer<typeof BoardSourceDetailRecordSchema>;
export declare const TaskExternalLinkRecordSchema: z.ZodObject<{
    sourceId: z.ZodString;
    provider: z.ZodEnum<["jira", "linear", "trello", "github"]>;
    externalKey: z.ZodString;
    externalUrl: z.ZodString;
    remoteStateName: z.ZodNullable<z.ZodString>;
    /**
     * The provider's own id and name for an assignee no identity link resolves.
     * Both are provider data about the provider's own user and never a Nessie
     * person (`BoardSourceIdentityLink` is the only bridge). The id travels
     * beside the name because a name is not an identity: two Linear members can
     * share a display name, and a filter or a search that keyed on the name
     * alone would silently merge them.
     */
    remoteAssigneeExternalId: z.ZodNullable<z.ZodString>;
    remoteAssigneeDisplay: z.ZodNullable<z.ZodString>;
    lastInboundAt: any;
    writeMode: z.ZodEnum<["read_only", "read_write"]>;
    validStateIds: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    sourceId?: unknown;
    provider?: unknown;
    externalKey?: unknown;
    externalUrl?: unknown;
    remoteStateName?: unknown;
    remoteAssigneeExternalId?: unknown;
    remoteAssigneeDisplay?: unknown;
    lastInboundAt?: unknown;
    writeMode?: unknown;
    validStateIds?: unknown;
}, {
    [x: string]: any;
    sourceId?: unknown;
    provider?: unknown;
    externalKey?: unknown;
    externalUrl?: unknown;
    remoteStateName?: unknown;
    remoteAssigneeExternalId?: unknown;
    remoteAssigneeDisplay?: unknown;
    lastInboundAt?: unknown;
    writeMode?: unknown;
    validStateIds?: unknown;
}>;
export type TaskExternalLinkRecord = z.infer<typeof TaskExternalLinkRecordSchema>;
export declare const CreateBoardSourceBodySchema: z.ZodObject<{
    boardId: z.ZodOptional<z.ZodString>;
    connectionId: z.ZodString;
    container: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    name: any;
}, "strict", z.ZodTypeAny, {
    [x: string]: any;
    boardId?: unknown;
    connectionId?: unknown;
    container?: unknown;
    name?: unknown;
}, {
    [x: string]: any;
    boardId?: unknown;
    connectionId?: unknown;
    container?: unknown;
    name?: unknown;
}>;
export declare const UpdateBoardSourceBodySchema: z.ZodObject<{
    name: any;
    writeMode: z.ZodOptional<z.ZodEnum<["read_only", "read_write"]>>;
    syncWindowDays: z.ZodOptional<z.ZodNumber>;
    connectionId: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    [x: string]: any;
    name?: unknown;
    writeMode?: unknown;
    syncWindowDays?: unknown;
    connectionId?: unknown;
}, {
    [x: string]: any;
    name?: unknown;
    writeMode?: unknown;
    syncWindowDays?: unknown;
    connectionId?: unknown;
}>;
/** The whole mapping document, replaced at once — a partial merge of three
 *  interdependent tables is a merge nobody can reason about. */
export declare const PutBoardSourceMappingsBodySchema: z.ZodObject<{
    stateMapping: z.ZodEffects<z.ZodArray<z.ZodObject<{
        externalStateId: any;
        externalStateName: any;
        category: z.ZodUnion<[z.ZodEnum<["todo", "in_progress", "review", "done"]>, z.ZodLiteral<"archived">, z.ZodNull]>;
        /**
         * The state a write-back into this category writes. Required rather than
         * defaulted: the mapping is edited and sent as a whole document, and a
         * `.default()` would make the schema's input and output types diverge for
         * every caller that parses a request body.
         */
        isDefaultForCategory: z.ZodBoolean;
        /** A removed provider state keeps its historical column but accepts no new moves. */
        retired: z.ZodOptional<z.ZodBoolean>;
    }, "strict", z.ZodTypeAny, {
        [x: string]: any;
        externalStateId?: unknown;
        externalStateName?: unknown;
        category?: unknown;
        isDefaultForCategory?: unknown;
        retired?: unknown;
    }, {
        [x: string]: any;
        externalStateId?: unknown;
        externalStateName?: unknown;
        category?: unknown;
        isDefaultForCategory?: unknown;
        retired?: unknown;
    }>, "many">, {
        [x: string]: any;
        externalStateId?: unknown;
        externalStateName?: unknown;
        category?: unknown;
        isDefaultForCategory?: unknown;
        retired?: unknown;
    }[], {
        [x: string]: any;
        externalStateId?: unknown;
        externalStateName?: unknown;
        category?: unknown;
        isDefaultForCategory?: unknown;
        retired?: unknown;
    }[]>;
    fieldMappings: z.ZodArray<z.ZodObject<{
        externalKey: any;
        externalLabel: any;
        target: z.ZodUnion<[z.ZodLiteral<"native:priority">, z.ZodLiteral<"native:dueDate">, z.ZodLiteral<"native:storyPoints">, z.ZodLiteral<"native:title">, z.ZodLiteral<"native:detail">, z.ZodLiteral<"native:labels">, z.ZodString]>;
        /** External option id → Nessie option id, for select-shaped fields. */
        valueMap: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    }, "strict", z.ZodTypeAny, {
        [x: string]: any;
        externalKey?: unknown;
        externalLabel?: unknown;
        target?: unknown;
        valueMap?: unknown;
    }, {
        [x: string]: any;
        externalKey?: unknown;
        externalLabel?: unknown;
        target?: unknown;
        valueMap?: unknown;
    }>, "many">;
    identityLinks: z.ZodArray<z.ZodObject<{
        externalUserId: any;
        externalDisplayName: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        userId: any;
        agentId: any;
    }, "strict", z.ZodTypeAny, {
        [x: string]: any;
        externalUserId?: unknown;
        externalDisplayName?: unknown;
        userId?: unknown;
        agentId?: unknown;
    }, {
        [x: string]: any;
        externalUserId?: unknown;
        externalDisplayName?: unknown;
        userId?: unknown;
        agentId?: unknown;
    }>, "many">;
}, "strict", z.ZodTypeAny, {
    stateMapping: {
        [x: string]: any;
        externalStateId?: unknown;
        externalStateName?: unknown;
        category?: unknown;
        isDefaultForCategory?: unknown;
        retired?: unknown;
    }[];
    fieldMappings: {
        [x: string]: any;
        externalKey?: unknown;
        externalLabel?: unknown;
        target?: unknown;
        valueMap?: unknown;
    }[];
    identityLinks: {
        [x: string]: any;
        externalUserId?: unknown;
        externalDisplayName?: unknown;
        userId?: unknown;
        agentId?: unknown;
    }[];
}, {
    stateMapping: {
        [x: string]: any;
        externalStateId?: unknown;
        externalStateName?: unknown;
        category?: unknown;
        isDefaultForCategory?: unknown;
        retired?: unknown;
    }[];
    fieldMappings: {
        [x: string]: any;
        externalKey?: unknown;
        externalLabel?: unknown;
        target?: unknown;
        valueMap?: unknown;
    }[];
    identityLinks: {
        [x: string]: any;
        externalUserId?: unknown;
        externalDisplayName?: unknown;
        userId?: unknown;
        agentId?: unknown;
    }[];
}>;
export declare const BOARD_SOURCE_SYNC_INITIAL_TOPIC = "board-source.sync.initial";
export declare const BOARD_SOURCE_SYNC_INCREMENTAL_TOPIC = "board-source.sync.incremental";
export declare const BOARD_SOURCE_SYNC_SWEEP_TOPIC = "board-source.sync.sweep";
export declare const BOARD_SOURCE_WEBHOOK_PROCESS_TOPIC = "board-source.webhook.process";
export declare const BOARD_SOURCE_WEBHOOKS_RENEW_TOPIC = "board-source.webhooks.renew";
export declare const BOARD_SOURCE_HEALTH_ALERT_TOPIC = "board-source.health-alert";
export declare const BoardSourceSyncJobPayloadSchema: z.ZodObject<{
    sourceId: z.ZodString;
    authorityEpochId: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    sourceId: string;
    authorityEpochId?: string | undefined;
}, {
    sourceId: string;
    authorityEpochId?: string | undefined;
}>;
export declare const BoardSourceSweepJobPayloadSchema: z.ZodObject<{
    bucket: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    bucket?: string | undefined;
}, {
    bucket?: string | undefined;
}>;
export declare const BoardSourceWebhookJobPayloadSchema: z.ZodObject<{
    sourceEpochs: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    provider: z.ZodEnum<["jira", "linear", "trello", "github"]>;
    headers: z.ZodRecord<z.ZodString, z.ZodString>;
    rawBody: z.ZodString;
    token: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    provider: "jira" | "linear" | "github" | "trello";
    headers: Record<string, string>;
    rawBody: string;
    token?: string | undefined;
    sourceEpochs?: Record<string, string> | undefined;
}, {
    provider: "jira" | "linear" | "github" | "trello";
    headers: Record<string, string>;
    rawBody: string;
    token?: string | undefined;
    sourceEpochs?: Record<string, string> | undefined;
}>;
export declare const BoardSourceWebhooksRenewJobPayloadSchema: z.ZodObject<{
    sourceEpochs: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    withinMs: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    withinMs: number;
    sourceEpochs?: Record<string, string> | undefined;
}, {
    withinMs: number;
    sourceEpochs?: Record<string, string> | undefined;
}>;
export declare const BoardSourceHealthAlertJobPayloadSchema: z.ZodObject<{
    sourceId: z.ZodString;
    revision: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    revision: number;
    sourceId: string;
}, {
    revision: number;
    sourceId: string;
}>;
/** How long a board source may run before the sweep reclaims it. */
export declare const BOARD_SOURCE_CLAIM_TIMEOUT_MS: number;
/** Backoff ceiling; after this a failing source is `error` with its code. */
export declare const BOARD_SOURCE_BACKOFF_CEILING_MS: number;
