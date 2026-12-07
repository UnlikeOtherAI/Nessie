import { z } from 'zod';
export declare const KNOWLEDGE_EMBED_TOPIC = "knowledge.embed";
export declare const KnowledgeInferenceOriginSchema: z.ZodObject<{
    userId: z.ZodString;
    teamId: z.ZodString;
    agentId: z.ZodString;
    runId: z.ZodString;
    actorId: any;
    actorType: z.ZodEnum<["user", "agent", "service", "system"]>;
    requestId: any;
    correlationId: any;
    systemComponent: any;
    /**
     * The session identity of the person whose save produced this version,
     * captured while that session existed. A job has no session, and a signing
     * deployment refuses any Ledger call without one, exactly as a scheduled
     * trigger's fire does. Optional because a persisted origin (backfill, a save
     * with no live request) has none; those embeds are skipped under signing
     * rather than signed as somebody else.
     */
    uoaIdentity: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    userId?: unknown;
    teamId?: unknown;
    agentId?: unknown;
    runId?: unknown;
    actorId?: unknown;
    actorType?: unknown;
    requestId?: unknown;
    correlationId?: unknown;
    systemComponent?: unknown;
    uoaIdentity?: unknown;
}, {
    [x: string]: any;
    userId?: unknown;
    teamId?: unknown;
    agentId?: unknown;
    runId?: unknown;
    actorId?: unknown;
    actorType?: unknown;
    requestId?: unknown;
    correlationId?: unknown;
    systemComponent?: unknown;
    uoaIdentity?: unknown;
}>;
export type KnowledgeInferenceOrigin = z.infer<typeof KnowledgeInferenceOriginSchema>;
export declare const KnowledgeEmbedJobPayloadSchema: z.ZodObject<{
    organizationId: z.ZodString;
    pageId: z.ZodString;
    versionId: z.ZodString;
    origin: z.ZodObject<{
        userId: z.ZodString;
        teamId: z.ZodString;
        agentId: z.ZodString;
        runId: z.ZodString;
        actorId: any;
        actorType: z.ZodEnum<["user", "agent", "service", "system"]>;
        requestId: any;
        correlationId: any;
        systemComponent: any;
        /**
         * The session identity of the person whose save produced this version,
         * captured while that session existed. A job has no session, and a signing
         * deployment refuses any Ledger call without one, exactly as a scheduled
         * trigger's fire does. Optional because a persisted origin (backfill, a save
         * with no live request) has none; those embeds are skipped under signing
         * rather than signed as somebody else.
         */
        uoaIdentity: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        userId?: unknown;
        teamId?: unknown;
        agentId?: unknown;
        runId?: unknown;
        actorId?: unknown;
        actorType?: unknown;
        requestId?: unknown;
        correlationId?: unknown;
        systemComponent?: unknown;
        uoaIdentity?: unknown;
    }, {
        [x: string]: any;
        userId?: unknown;
        teamId?: unknown;
        agentId?: unknown;
        runId?: unknown;
        actorId?: unknown;
        actorType?: unknown;
        requestId?: unknown;
        correlationId?: unknown;
        systemComponent?: unknown;
        uoaIdentity?: unknown;
    }>;
}, "strip", z.ZodTypeAny, {
    organizationId: string;
    pageId: string;
    versionId: string;
    origin: {
        [x: string]: any;
        userId?: unknown;
        teamId?: unknown;
        agentId?: unknown;
        runId?: unknown;
        actorId?: unknown;
        actorType?: unknown;
        requestId?: unknown;
        correlationId?: unknown;
        systemComponent?: unknown;
        uoaIdentity?: unknown;
    };
}, {
    organizationId: string;
    pageId: string;
    versionId: string;
    origin: {
        [x: string]: any;
        userId?: unknown;
        teamId?: unknown;
        agentId?: unknown;
        runId?: unknown;
        actorId?: unknown;
        actorType?: unknown;
        requestId?: unknown;
        correlationId?: unknown;
        systemComponent?: unknown;
        uoaIdentity?: unknown;
    };
}>;
export type KnowledgeEmbedJobPayload = z.infer<typeof KnowledgeEmbedJobPayloadSchema>;
export declare const MESSAGE_EMBED_TOPIC = "message.embed";
/**
 * Who a message's embed is done for, captured where a session exists: the
 * person's own send, or the run that replied to them. A sweep or backfill claim
 * has no session and carries no origin.
 */
export declare const MessageEmbedOriginSchema: z.ZodObject<{
    userId: z.ZodString;
    uoaIdentity: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    userId?: unknown;
    uoaIdentity?: unknown;
}, {
    [x: string]: any;
    userId?: unknown;
    uoaIdentity?: unknown;
}>;
export type MessageEmbedOrigin = z.infer<typeof MessageEmbedOriginSchema>;
export declare const MessageEmbedJobPayloadSchema: z.ZodObject<{
    contentHash: z.ZodString;
    embeddingModel: any;
    messageId: z.ZodString;
    organizationId: z.ZodString;
    origin: z.ZodOptional<z.ZodObject<{
        userId: z.ZodString;
        uoaIdentity: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        userId?: unknown;
        uoaIdentity?: unknown;
    }, {
        [x: string]: any;
        userId?: unknown;
        uoaIdentity?: unknown;
    }>>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    contentHash?: unknown;
    embeddingModel?: unknown;
    messageId?: unknown;
    organizationId?: unknown;
    origin?: unknown;
}, {
    [x: string]: any;
    contentHash?: unknown;
    embeddingModel?: unknown;
    messageId?: unknown;
    organizationId?: unknown;
    origin?: unknown;
}>;
export type MessageEmbedJobPayload = z.infer<typeof MessageEmbedJobPayloadSchema>;
export declare const TASK_EMBED_TOPIC = "task.embed";
export declare const TaskEmbedOriginSchema: z.ZodObject<{
    userId: z.ZodString;
    uoaIdentity: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    userId?: unknown;
    uoaIdentity?: unknown;
}, {
    [x: string]: any;
    userId?: unknown;
    uoaIdentity?: unknown;
}>;
export type TaskEmbedOrigin = z.infer<typeof TaskEmbedOriginSchema>;
export declare const TaskEmbedJobPayloadSchema: z.ZodObject<{
    contentHash: z.ZodString;
    embeddingModel: any;
    organizationId: z.ZodString;
    origin: z.ZodOptional<z.ZodObject<{
        userId: z.ZodString;
        uoaIdentity: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        userId?: unknown;
        uoaIdentity?: unknown;
    }, {
        [x: string]: any;
        userId?: unknown;
        uoaIdentity?: unknown;
    }>>;
    taskId: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    contentHash?: unknown;
    embeddingModel?: unknown;
    organizationId?: unknown;
    origin?: unknown;
    taskId?: unknown;
}, {
    [x: string]: any;
    contentHash?: unknown;
    embeddingModel?: unknown;
    organizationId?: unknown;
    origin?: unknown;
    taskId?: unknown;
}>;
export type TaskEmbedJobPayload = z.infer<typeof TaskEmbedJobPayloadSchema>;
export declare const KNOWLEDGE_EXTRACT_TOPIC = "knowledge.extract";
export declare const KnowledgeExtractJobPayloadSchema: z.ZodObject<{
    organizationId: z.ZodString;
    pageId: z.ZodString;
    versionId: z.ZodString;
    attachmentId: z.ZodString;
    origin: z.ZodObject<{
        userId: z.ZodString;
        teamId: z.ZodString;
        agentId: z.ZodString;
        runId: z.ZodString;
        actorId: any;
        actorType: z.ZodEnum<["user", "agent", "service", "system"]>;
        requestId: any;
        correlationId: any;
        systemComponent: any;
        /**
         * The session identity of the person whose save produced this version,
         * captured while that session existed. A job has no session, and a signing
         * deployment refuses any Ledger call without one, exactly as a scheduled
         * trigger's fire does. Optional because a persisted origin (backfill, a save
         * with no live request) has none; those embeds are skipped under signing
         * rather than signed as somebody else.
         */
        uoaIdentity: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        userId?: unknown;
        teamId?: unknown;
        agentId?: unknown;
        runId?: unknown;
        actorId?: unknown;
        actorType?: unknown;
        requestId?: unknown;
        correlationId?: unknown;
        systemComponent?: unknown;
        uoaIdentity?: unknown;
    }, {
        [x: string]: any;
        userId?: unknown;
        teamId?: unknown;
        agentId?: unknown;
        runId?: unknown;
        actorId?: unknown;
        actorType?: unknown;
        requestId?: unknown;
        correlationId?: unknown;
        systemComponent?: unknown;
        uoaIdentity?: unknown;
    }>;
}, "strip", z.ZodTypeAny, {
    organizationId: string;
    pageId: string;
    versionId: string;
    origin: {
        [x: string]: any;
        userId?: unknown;
        teamId?: unknown;
        agentId?: unknown;
        runId?: unknown;
        actorId?: unknown;
        actorType?: unknown;
        requestId?: unknown;
        correlationId?: unknown;
        systemComponent?: unknown;
        uoaIdentity?: unknown;
    };
    attachmentId: string;
}, {
    organizationId: string;
    pageId: string;
    versionId: string;
    origin: {
        [x: string]: any;
        userId?: unknown;
        teamId?: unknown;
        agentId?: unknown;
        runId?: unknown;
        actorId?: unknown;
        actorType?: unknown;
        requestId?: unknown;
        correlationId?: unknown;
        systemComponent?: unknown;
        uoaIdentity?: unknown;
    };
    attachmentId: string;
}>;
export type KnowledgeExtractJobPayload = z.infer<typeof KnowledgeExtractJobPayloadSchema>;
export declare const ATTACHMENT_THUMBNAIL_TOPIC = "attachment.thumbnail";
export declare const AttachmentThumbnailJobPayloadSchema: z.ZodObject<{
    organizationId: z.ZodString;
    attachmentId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    organizationId: string;
    attachmentId: string;
}, {
    organizationId: string;
    attachmentId: string;
}>;
export type AttachmentThumbnailJobPayload = z.infer<typeof AttachmentThumbnailJobPayloadSchema>;
