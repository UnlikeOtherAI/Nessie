import { z } from 'zod';
/**
 * The task record the admin renders directly (board cards, the task detail
 * pane, the tasks list). Lives here — not `api/src/contracts/tasks-board.ts`
 * — because the admin has no import path into `api/src`; the API contract
 * file re-exports this schema so route handlers keep one import surface
 * (docs/architecture.md, "shared runtime schemas").
 */
export declare const TaskPrioritySchema: z.ZodEnum<["low", "medium", "high", "urgent"]>;
export type TaskPriority = z.infer<typeof TaskPrioritySchema>;
export declare const TaskRecordSchema: z.ZodObject<{
    id: any;
    organizationId: any;
    projectId: any;
    /** The board this task lives on; null ⇒ the project's default board. */
    boardId: z.ZodNullable<z.ZodString>;
    iterationId: z.ZodNullable<z.ZodString>;
    storyPoints: z.ZodNullable<z.ZodNumber>;
    fieldValues: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    externalLink: z.ZodNullable<z.ZodObject<{
        sourceId: z.ZodString;
        provider: z.ZodEnum<["jira", "linear", "trello", "github"]>;
        externalKey: z.ZodString;
        externalUrl: z.ZodString;
        remoteStateName: z.ZodNullable<z.ZodString>;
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
    }>>;
    agentId: any;
    /**
     * The epic this ticket is in. Projected only when it names an epic-role
     * ticket of this ticket's own board that the viewer may read; anything else
     * reads as null, so an id never confirms a ticket exists.
     */
    parentTaskId: any;
    /** Durable order inside the epic; omitted by older cached records. Unordered children follow ordered ones. */
    parentPosition: z.ZodOptional<z.ZodNullable<z.ZodNumber>>;
    /**
     * What the ticket is on its home board; null is "No type". Defaults to null
     * so a record without it still parses: an admin reading an older API
     * replica mid-deploy, or a board snapshot the read cache persisted from the
     * previous build and re-parses on restore.
     */
    type: z.ZodDefault<z.ZodNullable<z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
        systemNameKey: z.ZodNullable<z.ZodEnum<["bug", "feature", "epic"]>>;
        role: z.ZodEnum<["standard", "epic"]>;
        color: z.ZodString;
        icon: z.ZodEnum<["bug", "feature", "epic", "task", "story", "chore", "improvement", "question", "risk", "research", "design", "release"]>;
    }, "strip", z.ZodTypeAny, {
        id: string;
        name: string;
        role: "standard" | "epic";
        color: string;
        systemNameKey: "epic" | "bug" | "feature" | null;
        icon: "task" | "epic" | "bug" | "feature" | "story" | "chore" | "improvement" | "question" | "risk" | "research" | "design" | "release";
    }, {
        id: string;
        name: string;
        role: "standard" | "epic";
        color: string;
        systemNameKey: "epic" | "bug" | "feature" | null;
        icon: "task" | "epic" | "bug" | "feature" | "story" | "chore" | "improvement" | "question" | "risk" | "research" | "design" | "release";
    }>>>;
    runId: any;
    status: z.ZodEnum<["inbox", "assigned", "in_progress", "review", "done", "failed", "cancelled", "awaiting_approval"]>;
    priority: z.ZodEnum<["low", "medium", "high", "urgent"]>;
    dueDate: any;
    clientReference: z.ZodDefault<z.ZodNullable<z.ZodObject<{
        provider: z.ZodEnum<["deepcrm", "hubspot"]>;
        teamId: z.ZodString;
        objectId: z.ZodString;
        recordId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        provider: "deepcrm" | "hubspot";
        teamId: string;
        objectId: string;
        recordId: string;
    }, {
        provider: "deepcrm" | "hubspot";
        teamId: string;
        objectId: string;
        recordId: string;
    }>>>;
    remindAt: any;
    archivedAt: any;
    title: z.ZodNullable<z.ZodString>;
    purpose: z.ZodNullable<z.ZodString>;
    detail: z.ZodNullable<z.ZodString>;
    assigneeUserId: any;
    assigneeAgentId: any;
    assigneeName: z.ZodNullable<z.ZodString>;
    /** The public assignee is the owner of a private worker, rather than the worker's identity. */
    assigneeDelegated: z.ZodOptional<z.ZodBoolean>;
    ownerUserId: any;
    ownerName: z.ZodNullable<z.ZodString>;
    createdByUserId: any;
    /** The ticket's labels, in name order. */
    labels: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        name: any;
        color: z.ZodString;
        external: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
        color?: unknown;
        external?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
        color?: unknown;
        external?: unknown;
    }>, "many">;
    /** Comments not deleted. */
    commentCount: z.ZodNumber;
    /** Files linked to the ticket (`Attachment.taskId`), comment files included. */
    attachmentCount: z.ZodNumber;
    /**
     * Whether the viewer this record was mapped for may change the ticket —
     * decided server-side from the same rule the task routes gate on, so a
     * client never guesses from a role.
     */
    viewerCanEdit: z.ZodBoolean;
    /** Present on viewer-scoped lists that support revision-checked priority edits. */
    viewerCanSetPriority: z.ZodOptional<z.ZodBoolean>;
    createdAt: any;
    updatedAt: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    id?: unknown;
    organizationId?: unknown;
    projectId?: unknown;
    boardId?: unknown;
    iterationId?: unknown;
    storyPoints?: unknown;
    fieldValues?: unknown;
    externalLink?: unknown;
    agentId?: unknown;
    parentTaskId?: unknown;
    parentPosition?: unknown;
    type?: unknown;
    runId?: unknown;
    status?: unknown;
    priority?: unknown;
    dueDate?: unknown;
    clientReference?: unknown;
    remindAt?: unknown;
    archivedAt?: unknown;
    title?: unknown;
    purpose?: unknown;
    detail?: unknown;
    assigneeUserId?: unknown;
    assigneeAgentId?: unknown;
    assigneeName?: unknown;
    assigneeDelegated?: unknown;
    ownerUserId?: unknown;
    ownerName?: unknown;
    createdByUserId?: unknown;
    labels?: unknown;
    commentCount?: unknown;
    attachmentCount?: unknown;
    viewerCanEdit?: unknown;
    viewerCanSetPriority?: unknown;
    createdAt?: unknown;
    updatedAt?: unknown;
}, {
    [x: string]: any;
    id?: unknown;
    organizationId?: unknown;
    projectId?: unknown;
    boardId?: unknown;
    iterationId?: unknown;
    storyPoints?: unknown;
    fieldValues?: unknown;
    externalLink?: unknown;
    agentId?: unknown;
    parentTaskId?: unknown;
    parentPosition?: unknown;
    type?: unknown;
    runId?: unknown;
    status?: unknown;
    priority?: unknown;
    dueDate?: unknown;
    clientReference?: unknown;
    remindAt?: unknown;
    archivedAt?: unknown;
    title?: unknown;
    purpose?: unknown;
    detail?: unknown;
    assigneeUserId?: unknown;
    assigneeAgentId?: unknown;
    assigneeName?: unknown;
    assigneeDelegated?: unknown;
    ownerUserId?: unknown;
    ownerName?: unknown;
    createdByUserId?: unknown;
    labels?: unknown;
    commentCount?: unknown;
    attachmentCount?: unknown;
    viewerCanEdit?: unknown;
    viewerCanSetPriority?: unknown;
    createdAt?: unknown;
    updatedAt?: unknown;
}>;
export type TaskRecord = z.infer<typeof TaskRecordSchema>;
/** A board read's server-resolved placement, shared with browser snapshot validation. */
export declare const BoardTaskRecordSchema: z.ZodObject<{
    id: any;
    organizationId: any;
    projectId: any;
    /** The board this task lives on; null ⇒ the project's default board. */
    boardId: z.ZodNullable<z.ZodString>;
    iterationId: z.ZodNullable<z.ZodString>;
    storyPoints: z.ZodNullable<z.ZodNumber>;
    fieldValues: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    externalLink: z.ZodNullable<z.ZodObject<{
        sourceId: z.ZodString;
        provider: z.ZodEnum<["jira", "linear", "trello", "github"]>;
        externalKey: z.ZodString;
        externalUrl: z.ZodString;
        remoteStateName: z.ZodNullable<z.ZodString>;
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
    }>>;
    agentId: any;
    /**
     * The epic this ticket is in. Projected only when it names an epic-role
     * ticket of this ticket's own board that the viewer may read; anything else
     * reads as null, so an id never confirms a ticket exists.
     */
    parentTaskId: any;
    /** Durable order inside the epic; omitted by older cached records. Unordered children follow ordered ones. */
    parentPosition: z.ZodOptional<z.ZodNullable<z.ZodNumber>>;
    /**
     * What the ticket is on its home board; null is "No type". Defaults to null
     * so a record without it still parses: an admin reading an older API
     * replica mid-deploy, or a board snapshot the read cache persisted from the
     * previous build and re-parses on restore.
     */
    type: z.ZodDefault<z.ZodNullable<z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
        systemNameKey: z.ZodNullable<z.ZodEnum<["bug", "feature", "epic"]>>;
        role: z.ZodEnum<["standard", "epic"]>;
        color: z.ZodString;
        icon: z.ZodEnum<["bug", "feature", "epic", "task", "story", "chore", "improvement", "question", "risk", "research", "design", "release"]>;
    }, "strip", z.ZodTypeAny, {
        id: string;
        name: string;
        role: "standard" | "epic";
        color: string;
        systemNameKey: "epic" | "bug" | "feature" | null;
        icon: "task" | "epic" | "bug" | "feature" | "story" | "chore" | "improvement" | "question" | "risk" | "research" | "design" | "release";
    }, {
        id: string;
        name: string;
        role: "standard" | "epic";
        color: string;
        systemNameKey: "epic" | "bug" | "feature" | null;
        icon: "task" | "epic" | "bug" | "feature" | "story" | "chore" | "improvement" | "question" | "risk" | "research" | "design" | "release";
    }>>>;
    runId: any;
    status: z.ZodEnum<["inbox", "assigned", "in_progress", "review", "done", "failed", "cancelled", "awaiting_approval"]>;
    priority: z.ZodEnum<["low", "medium", "high", "urgent"]>;
    dueDate: any;
    clientReference: z.ZodDefault<z.ZodNullable<z.ZodObject<{
        provider: z.ZodEnum<["deepcrm", "hubspot"]>;
        teamId: z.ZodString;
        objectId: z.ZodString;
        recordId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        provider: "deepcrm" | "hubspot";
        teamId: string;
        objectId: string;
        recordId: string;
    }, {
        provider: "deepcrm" | "hubspot";
        teamId: string;
        objectId: string;
        recordId: string;
    }>>>;
    remindAt: any;
    archivedAt: any;
    title: z.ZodNullable<z.ZodString>;
    purpose: z.ZodNullable<z.ZodString>;
    detail: z.ZodNullable<z.ZodString>;
    assigneeUserId: any;
    assigneeAgentId: any;
    assigneeName: z.ZodNullable<z.ZodString>;
    /** The public assignee is the owner of a private worker, rather than the worker's identity. */
    assigneeDelegated: z.ZodOptional<z.ZodBoolean>;
    ownerUserId: any;
    ownerName: z.ZodNullable<z.ZodString>;
    createdByUserId: any;
    /** The ticket's labels, in name order. */
    labels: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        name: any;
        color: z.ZodString;
        external: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
        color?: unknown;
        external?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
        color?: unknown;
        external?: unknown;
    }>, "many">;
    /** Comments not deleted. */
    commentCount: z.ZodNumber;
    /** Files linked to the ticket (`Attachment.taskId`), comment files included. */
    attachmentCount: z.ZodNumber;
    /**
     * Whether the viewer this record was mapped for may change the ticket —
     * decided server-side from the same rule the task routes gate on, so a
     * client never guesses from a role.
     */
    viewerCanEdit: z.ZodBoolean;
    /** Present on viewer-scoped lists that support revision-checked priority edits. */
    viewerCanSetPriority: z.ZodOptional<z.ZodBoolean>;
    createdAt: any;
    updatedAt: any;
} & {
    columnId: z.ZodNullable<z.ZodString>;
    position: z.ZodNullable<z.ZodNumber>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    id?: unknown;
    organizationId?: unknown;
    projectId?: unknown;
    boardId?: unknown;
    iterationId?: unknown;
    storyPoints?: unknown;
    fieldValues?: unknown;
    externalLink?: unknown;
    agentId?: unknown;
    parentTaskId?: unknown;
    parentPosition?: unknown;
    type?: unknown;
    runId?: unknown;
    status?: unknown;
    priority?: unknown;
    dueDate?: unknown;
    clientReference?: unknown;
    remindAt?: unknown;
    archivedAt?: unknown;
    title?: unknown;
    purpose?: unknown;
    detail?: unknown;
    assigneeUserId?: unknown;
    assigneeAgentId?: unknown;
    assigneeName?: unknown;
    assigneeDelegated?: unknown;
    ownerUserId?: unknown;
    ownerName?: unknown;
    createdByUserId?: unknown;
    labels?: unknown;
    commentCount?: unknown;
    attachmentCount?: unknown;
    viewerCanEdit?: unknown;
    viewerCanSetPriority?: unknown;
    createdAt?: unknown;
    updatedAt?: unknown;
    columnId?: unknown;
    position?: unknown;
}, {
    [x: string]: any;
    id?: unknown;
    organizationId?: unknown;
    projectId?: unknown;
    boardId?: unknown;
    iterationId?: unknown;
    storyPoints?: unknown;
    fieldValues?: unknown;
    externalLink?: unknown;
    agentId?: unknown;
    parentTaskId?: unknown;
    parentPosition?: unknown;
    type?: unknown;
    runId?: unknown;
    status?: unknown;
    priority?: unknown;
    dueDate?: unknown;
    clientReference?: unknown;
    remindAt?: unknown;
    archivedAt?: unknown;
    title?: unknown;
    purpose?: unknown;
    detail?: unknown;
    assigneeUserId?: unknown;
    assigneeAgentId?: unknown;
    assigneeName?: unknown;
    assigneeDelegated?: unknown;
    ownerUserId?: unknown;
    ownerName?: unknown;
    createdByUserId?: unknown;
    labels?: unknown;
    commentCount?: unknown;
    attachmentCount?: unknown;
    viewerCanEdit?: unknown;
    viewerCanSetPriority?: unknown;
    createdAt?: unknown;
    updatedAt?: unknown;
    columnId?: unknown;
    position?: unknown;
}>;
export type BoardTaskRecord = z.infer<typeof BoardTaskRecordSchema>;
/**
 * How far along an epic is, counted over the tickets the viewer may read:
 * `total` leaves out cancelled ones, `done` counts status `done`. An archived
 * done ticket still counts as done — Archive done must not make an epic look
 * less finished than it is.
 */
export declare const EpicProgressSchema: z.ZodObject<{
    total: z.ZodNumber;
    done: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    done: number;
    total: number;
}, {
    done: number;
    total: number;
}>;
export type EpicProgress = z.infer<typeof EpicProgressSchema>;
/**
 * An epic as a reader of its board, or of one of its tickets, sees it: what a
 * child's card names, what the List view draws above the epic's tickets even
 * when the board read itself left the epic out (a scrum board's sprint, the
 * read cap), and how far along it is. Only ever a readable epic-role ticket of
 * the board it is read for (`listEpicSummaries`).
 */
export declare const EpicSummarySchema: z.ZodObject<{
    id: any;
    /** What to call it: its title, else its excerpt; null when it has neither. */
    title: z.ZodNullable<z.ZodString>;
    type: z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
        systemNameKey: z.ZodNullable<z.ZodEnum<["bug", "feature", "epic"]>>;
        role: z.ZodEnum<["standard", "epic"]>;
        color: z.ZodString;
        icon: z.ZodEnum<["bug", "feature", "epic", "task", "story", "chore", "improvement", "question", "risk", "research", "design", "release"]>;
    }, "strip", z.ZodTypeAny, {
        id: string;
        name: string;
        role: "standard" | "epic";
        color: string;
        systemNameKey: "epic" | "bug" | "feature" | null;
        icon: "task" | "epic" | "bug" | "feature" | "story" | "chore" | "improvement" | "question" | "risk" | "research" | "design" | "release";
    }, {
        id: string;
        name: string;
        role: "standard" | "epic";
        color: string;
        systemNameKey: "epic" | "bug" | "feature" | null;
        icon: "task" | "epic" | "bug" | "feature" | "story" | "chore" | "improvement" | "question" | "risk" | "research" | "design" | "release";
    }>;
    status: z.ZodEnum<["inbox", "assigned", "in_progress", "review", "done", "failed", "cancelled", "awaiting_approval"]>;
    archivedAt: any;
    /** Its column on the board it was read for; null when archived or in none. */
    columnId: z.ZodNullable<z.ZodString>;
    progress: z.ZodObject<{
        total: z.ZodNumber;
        done: z.ZodNumber;
    }, "strip", z.ZodTypeAny, {
        done: number;
        total: number;
    }, {
        done: number;
        total: number;
    }>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    id?: unknown;
    title?: unknown;
    type?: unknown;
    status?: unknown;
    archivedAt?: unknown;
    columnId?: unknown;
    progress?: unknown;
}, {
    [x: string]: any;
    id?: unknown;
    title?: unknown;
    type?: unknown;
    status?: unknown;
    archivedAt?: unknown;
    columnId?: unknown;
    progress?: unknown;
}>;
export type EpicSummary = z.infer<typeof EpicSummarySchema>;
export declare const BoardTasksResponseSchema: z.ZodObject<{
    tasks: z.ZodArray<z.ZodObject<{
        id: any;
        organizationId: any;
        projectId: any;
        /** The board this task lives on; null ⇒ the project's default board. */
        boardId: z.ZodNullable<z.ZodString>;
        iterationId: z.ZodNullable<z.ZodString>;
        storyPoints: z.ZodNullable<z.ZodNumber>;
        fieldValues: z.ZodRecord<z.ZodString, z.ZodUnknown>;
        externalLink: z.ZodNullable<z.ZodObject<{
            sourceId: z.ZodString;
            provider: z.ZodEnum<["jira", "linear", "trello", "github"]>;
            externalKey: z.ZodString;
            externalUrl: z.ZodString;
            remoteStateName: z.ZodNullable<z.ZodString>;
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
        }>>;
        agentId: any;
        /**
         * The epic this ticket is in. Projected only when it names an epic-role
         * ticket of this ticket's own board that the viewer may read; anything else
         * reads as null, so an id never confirms a ticket exists.
         */
        parentTaskId: any;
        /** Durable order inside the epic; omitted by older cached records. Unordered children follow ordered ones. */
        parentPosition: z.ZodOptional<z.ZodNullable<z.ZodNumber>>;
        /**
         * What the ticket is on its home board; null is "No type". Defaults to null
         * so a record without it still parses: an admin reading an older API
         * replica mid-deploy, or a board snapshot the read cache persisted from the
         * previous build and re-parses on restore.
         */
        type: z.ZodDefault<z.ZodNullable<z.ZodObject<{
            id: z.ZodString;
            name: z.ZodString;
            systemNameKey: z.ZodNullable<z.ZodEnum<["bug", "feature", "epic"]>>;
            role: z.ZodEnum<["standard", "epic"]>;
            color: z.ZodString;
            icon: z.ZodEnum<["bug", "feature", "epic", "task", "story", "chore", "improvement", "question", "risk", "research", "design", "release"]>;
        }, "strip", z.ZodTypeAny, {
            id: string;
            name: string;
            role: "standard" | "epic";
            color: string;
            systemNameKey: "epic" | "bug" | "feature" | null;
            icon: "task" | "epic" | "bug" | "feature" | "story" | "chore" | "improvement" | "question" | "risk" | "research" | "design" | "release";
        }, {
            id: string;
            name: string;
            role: "standard" | "epic";
            color: string;
            systemNameKey: "epic" | "bug" | "feature" | null;
            icon: "task" | "epic" | "bug" | "feature" | "story" | "chore" | "improvement" | "question" | "risk" | "research" | "design" | "release";
        }>>>;
        runId: any;
        status: z.ZodEnum<["inbox", "assigned", "in_progress", "review", "done", "failed", "cancelled", "awaiting_approval"]>;
        priority: z.ZodEnum<["low", "medium", "high", "urgent"]>;
        dueDate: any;
        clientReference: z.ZodDefault<z.ZodNullable<z.ZodObject<{
            provider: z.ZodEnum<["deepcrm", "hubspot"]>;
            teamId: z.ZodString;
            objectId: z.ZodString;
            recordId: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            provider: "deepcrm" | "hubspot";
            teamId: string;
            objectId: string;
            recordId: string;
        }, {
            provider: "deepcrm" | "hubspot";
            teamId: string;
            objectId: string;
            recordId: string;
        }>>>;
        remindAt: any;
        archivedAt: any;
        title: z.ZodNullable<z.ZodString>;
        purpose: z.ZodNullable<z.ZodString>;
        detail: z.ZodNullable<z.ZodString>;
        assigneeUserId: any;
        assigneeAgentId: any;
        assigneeName: z.ZodNullable<z.ZodString>;
        /** The public assignee is the owner of a private worker, rather than the worker's identity. */
        assigneeDelegated: z.ZodOptional<z.ZodBoolean>;
        ownerUserId: any;
        ownerName: z.ZodNullable<z.ZodString>;
        createdByUserId: any;
        /** The ticket's labels, in name order. */
        labels: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            name: any;
            color: z.ZodString;
            external: z.ZodBoolean;
        }, "strip", z.ZodTypeAny, {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
            color?: unknown;
            external?: unknown;
        }, {
            [x: string]: any;
            id?: unknown;
            name?: unknown;
            color?: unknown;
            external?: unknown;
        }>, "many">;
        /** Comments not deleted. */
        commentCount: z.ZodNumber;
        /** Files linked to the ticket (`Attachment.taskId`), comment files included. */
        attachmentCount: z.ZodNumber;
        /**
         * Whether the viewer this record was mapped for may change the ticket —
         * decided server-side from the same rule the task routes gate on, so a
         * client never guesses from a role.
         */
        viewerCanEdit: z.ZodBoolean;
        /** Present on viewer-scoped lists that support revision-checked priority edits. */
        viewerCanSetPriority: z.ZodOptional<z.ZodBoolean>;
        createdAt: any;
        updatedAt: any;
    } & {
        columnId: z.ZodNullable<z.ZodString>;
        position: z.ZodNullable<z.ZodNumber>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        organizationId?: unknown;
        projectId?: unknown;
        boardId?: unknown;
        iterationId?: unknown;
        storyPoints?: unknown;
        fieldValues?: unknown;
        externalLink?: unknown;
        agentId?: unknown;
        parentTaskId?: unknown;
        parentPosition?: unknown;
        type?: unknown;
        runId?: unknown;
        status?: unknown;
        priority?: unknown;
        dueDate?: unknown;
        clientReference?: unknown;
        remindAt?: unknown;
        archivedAt?: unknown;
        title?: unknown;
        purpose?: unknown;
        detail?: unknown;
        assigneeUserId?: unknown;
        assigneeAgentId?: unknown;
        assigneeName?: unknown;
        assigneeDelegated?: unknown;
        ownerUserId?: unknown;
        ownerName?: unknown;
        createdByUserId?: unknown;
        labels?: unknown;
        commentCount?: unknown;
        attachmentCount?: unknown;
        viewerCanEdit?: unknown;
        viewerCanSetPriority?: unknown;
        createdAt?: unknown;
        updatedAt?: unknown;
        columnId?: unknown;
        position?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        organizationId?: unknown;
        projectId?: unknown;
        boardId?: unknown;
        iterationId?: unknown;
        storyPoints?: unknown;
        fieldValues?: unknown;
        externalLink?: unknown;
        agentId?: unknown;
        parentTaskId?: unknown;
        parentPosition?: unknown;
        type?: unknown;
        runId?: unknown;
        status?: unknown;
        priority?: unknown;
        dueDate?: unknown;
        clientReference?: unknown;
        remindAt?: unknown;
        archivedAt?: unknown;
        title?: unknown;
        purpose?: unknown;
        detail?: unknown;
        assigneeUserId?: unknown;
        assigneeAgentId?: unknown;
        assigneeName?: unknown;
        assigneeDelegated?: unknown;
        ownerUserId?: unknown;
        ownerName?: unknown;
        createdByUserId?: unknown;
        labels?: unknown;
        commentCount?: unknown;
        attachmentCount?: unknown;
        viewerCanEdit?: unknown;
        viewerCanSetPriority?: unknown;
        createdAt?: unknown;
        updatedAt?: unknown;
        columnId?: unknown;
        position?: unknown;
    }>, "many">;
    /** True when only the most recently updated cards fit the read limit. */
    truncated: z.ZodBoolean;
    /**
     * Every epic that is among `tasks` or is the epic of one of them, as the
     * viewer may read it. A card's `parentTaskId` names one of these or is null.
     * Defaults to empty so a read from an older replica, or a board snapshot the
     * read cache persisted from the previous build, still parses — as a board
     * with no epics.
     */
    epics: z.ZodDefault<z.ZodArray<z.ZodObject<{
        id: any;
        /** What to call it: its title, else its excerpt; null when it has neither. */
        title: z.ZodNullable<z.ZodString>;
        type: z.ZodObject<{
            id: z.ZodString;
            name: z.ZodString;
            systemNameKey: z.ZodNullable<z.ZodEnum<["bug", "feature", "epic"]>>;
            role: z.ZodEnum<["standard", "epic"]>;
            color: z.ZodString;
            icon: z.ZodEnum<["bug", "feature", "epic", "task", "story", "chore", "improvement", "question", "risk", "research", "design", "release"]>;
        }, "strip", z.ZodTypeAny, {
            id: string;
            name: string;
            role: "standard" | "epic";
            color: string;
            systemNameKey: "epic" | "bug" | "feature" | null;
            icon: "task" | "epic" | "bug" | "feature" | "story" | "chore" | "improvement" | "question" | "risk" | "research" | "design" | "release";
        }, {
            id: string;
            name: string;
            role: "standard" | "epic";
            color: string;
            systemNameKey: "epic" | "bug" | "feature" | null;
            icon: "task" | "epic" | "bug" | "feature" | "story" | "chore" | "improvement" | "question" | "risk" | "research" | "design" | "release";
        }>;
        status: z.ZodEnum<["inbox", "assigned", "in_progress", "review", "done", "failed", "cancelled", "awaiting_approval"]>;
        archivedAt: any;
        /** Its column on the board it was read for; null when archived or in none. */
        columnId: z.ZodNullable<z.ZodString>;
        progress: z.ZodObject<{
            total: z.ZodNumber;
            done: z.ZodNumber;
        }, "strip", z.ZodTypeAny, {
            done: number;
            total: number;
        }, {
            done: number;
            total: number;
        }>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        title?: unknown;
        type?: unknown;
        status?: unknown;
        archivedAt?: unknown;
        columnId?: unknown;
        progress?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        title?: unknown;
        type?: unknown;
        status?: unknown;
        archivedAt?: unknown;
        columnId?: unknown;
        progress?: unknown;
    }>, "many">>;
}, "strip", z.ZodTypeAny, {
    tasks: {
        [x: string]: any;
        id?: unknown;
        organizationId?: unknown;
        projectId?: unknown;
        boardId?: unknown;
        iterationId?: unknown;
        storyPoints?: unknown;
        fieldValues?: unknown;
        externalLink?: unknown;
        agentId?: unknown;
        parentTaskId?: unknown;
        parentPosition?: unknown;
        type?: unknown;
        runId?: unknown;
        status?: unknown;
        priority?: unknown;
        dueDate?: unknown;
        clientReference?: unknown;
        remindAt?: unknown;
        archivedAt?: unknown;
        title?: unknown;
        purpose?: unknown;
        detail?: unknown;
        assigneeUserId?: unknown;
        assigneeAgentId?: unknown;
        assigneeName?: unknown;
        assigneeDelegated?: unknown;
        ownerUserId?: unknown;
        ownerName?: unknown;
        createdByUserId?: unknown;
        labels?: unknown;
        commentCount?: unknown;
        attachmentCount?: unknown;
        viewerCanEdit?: unknown;
        viewerCanSetPriority?: unknown;
        createdAt?: unknown;
        updatedAt?: unknown;
        columnId?: unknown;
        position?: unknown;
    }[];
    truncated: boolean;
    epics: {
        [x: string]: any;
        id?: unknown;
        title?: unknown;
        type?: unknown;
        status?: unknown;
        archivedAt?: unknown;
        columnId?: unknown;
        progress?: unknown;
    }[];
}, {
    tasks: {
        [x: string]: any;
        id?: unknown;
        organizationId?: unknown;
        projectId?: unknown;
        boardId?: unknown;
        iterationId?: unknown;
        storyPoints?: unknown;
        fieldValues?: unknown;
        externalLink?: unknown;
        agentId?: unknown;
        parentTaskId?: unknown;
        parentPosition?: unknown;
        type?: unknown;
        runId?: unknown;
        status?: unknown;
        priority?: unknown;
        dueDate?: unknown;
        clientReference?: unknown;
        remindAt?: unknown;
        archivedAt?: unknown;
        title?: unknown;
        purpose?: unknown;
        detail?: unknown;
        assigneeUserId?: unknown;
        assigneeAgentId?: unknown;
        assigneeName?: unknown;
        assigneeDelegated?: unknown;
        ownerUserId?: unknown;
        ownerName?: unknown;
        createdByUserId?: unknown;
        labels?: unknown;
        commentCount?: unknown;
        attachmentCount?: unknown;
        viewerCanEdit?: unknown;
        viewerCanSetPriority?: unknown;
        createdAt?: unknown;
        updatedAt?: unknown;
        columnId?: unknown;
        position?: unknown;
    }[];
    truncated: boolean;
    epics?: {
        [x: string]: any;
        id?: unknown;
        title?: unknown;
        type?: unknown;
        status?: unknown;
        archivedAt?: unknown;
        columnId?: unknown;
        progress?: unknown;
    }[] | undefined;
}>;
export type BoardTasksResponse = z.infer<typeof BoardTasksResponseSchema>;
/**
 * An entitled task plus the board placement the server resolved for it.
 *
 * A task's `boardId` is only an ownership pointer: `null` means the project's
 * default board, and a pin can be stale after a lifecycle change. Deep links
 * therefore use this projection instead of trying to reproduce
 * `resolveBoardPlacement` in the client.
 */
/** On a ticket: the Clients conversation it came from, and whether this reader may open it. */
export declare const TaskClientConversationSchema: z.ZodObject<{
    conversationId: z.ZodString;
    readable: z.ZodBoolean;
}, "strict", z.ZodTypeAny, {
    conversationId: string;
    readable: boolean;
}, {
    conversationId: string;
    readable: boolean;
}>;
export type TaskClientConversation = z.infer<typeof TaskClientConversationSchema>;
export declare const TaskDetailRecordSchema: z.ZodObject<{
    id: any;
    organizationId: any;
    projectId: any;
    /** The board this task lives on; null ⇒ the project's default board. */
    boardId: z.ZodNullable<z.ZodString>;
    iterationId: z.ZodNullable<z.ZodString>;
    storyPoints: z.ZodNullable<z.ZodNumber>;
    fieldValues: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    externalLink: z.ZodNullable<z.ZodObject<{
        sourceId: z.ZodString;
        provider: z.ZodEnum<["jira", "linear", "trello", "github"]>;
        externalKey: z.ZodString;
        externalUrl: z.ZodString;
        remoteStateName: z.ZodNullable<z.ZodString>;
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
    }>>;
    agentId: any;
    /**
     * The epic this ticket is in. Projected only when it names an epic-role
     * ticket of this ticket's own board that the viewer may read; anything else
     * reads as null, so an id never confirms a ticket exists.
     */
    parentTaskId: any;
    /** Durable order inside the epic; omitted by older cached records. Unordered children follow ordered ones. */
    parentPosition: z.ZodOptional<z.ZodNullable<z.ZodNumber>>;
    /**
     * What the ticket is on its home board; null is "No type". Defaults to null
     * so a record without it still parses: an admin reading an older API
     * replica mid-deploy, or a board snapshot the read cache persisted from the
     * previous build and re-parses on restore.
     */
    type: z.ZodDefault<z.ZodNullable<z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
        systemNameKey: z.ZodNullable<z.ZodEnum<["bug", "feature", "epic"]>>;
        role: z.ZodEnum<["standard", "epic"]>;
        color: z.ZodString;
        icon: z.ZodEnum<["bug", "feature", "epic", "task", "story", "chore", "improvement", "question", "risk", "research", "design", "release"]>;
    }, "strip", z.ZodTypeAny, {
        id: string;
        name: string;
        role: "standard" | "epic";
        color: string;
        systemNameKey: "epic" | "bug" | "feature" | null;
        icon: "task" | "epic" | "bug" | "feature" | "story" | "chore" | "improvement" | "question" | "risk" | "research" | "design" | "release";
    }, {
        id: string;
        name: string;
        role: "standard" | "epic";
        color: string;
        systemNameKey: "epic" | "bug" | "feature" | null;
        icon: "task" | "epic" | "bug" | "feature" | "story" | "chore" | "improvement" | "question" | "risk" | "research" | "design" | "release";
    }>>>;
    runId: any;
    status: z.ZodEnum<["inbox", "assigned", "in_progress", "review", "done", "failed", "cancelled", "awaiting_approval"]>;
    priority: z.ZodEnum<["low", "medium", "high", "urgent"]>;
    dueDate: any;
    clientReference: z.ZodDefault<z.ZodNullable<z.ZodObject<{
        provider: z.ZodEnum<["deepcrm", "hubspot"]>;
        teamId: z.ZodString;
        objectId: z.ZodString;
        recordId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        provider: "deepcrm" | "hubspot";
        teamId: string;
        objectId: string;
        recordId: string;
    }, {
        provider: "deepcrm" | "hubspot";
        teamId: string;
        objectId: string;
        recordId: string;
    }>>>;
    remindAt: any;
    archivedAt: any;
    title: z.ZodNullable<z.ZodString>;
    purpose: z.ZodNullable<z.ZodString>;
    detail: z.ZodNullable<z.ZodString>;
    assigneeUserId: any;
    assigneeAgentId: any;
    assigneeName: z.ZodNullable<z.ZodString>;
    /** The public assignee is the owner of a private worker, rather than the worker's identity. */
    assigneeDelegated: z.ZodOptional<z.ZodBoolean>;
    ownerUserId: any;
    ownerName: z.ZodNullable<z.ZodString>;
    createdByUserId: any;
    /** The ticket's labels, in name order. */
    labels: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        name: any;
        color: z.ZodString;
        external: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
        color?: unknown;
        external?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
        color?: unknown;
        external?: unknown;
    }>, "many">;
    /** Comments not deleted. */
    commentCount: z.ZodNumber;
    /** Files linked to the ticket (`Attachment.taskId`), comment files included. */
    attachmentCount: z.ZodNumber;
    /**
     * Whether the viewer this record was mapped for may change the ticket —
     * decided server-side from the same rule the task routes gate on, so a
     * client never guesses from a role.
     */
    viewerCanEdit: z.ZodBoolean;
    /** Present on viewer-scoped lists that support revision-checked priority edits. */
    viewerCanSetPriority: z.ZodOptional<z.ZodBoolean>;
    createdAt: any;
    updatedAt: any;
} & {
    boardPlacement: z.ZodNullable<z.ZodObject<{
        boardId: z.ZodString;
        columnId: z.ZodNullable<z.ZodString>;
        position: z.ZodNullable<z.ZodNumber>;
    }, "strip", z.ZodTypeAny, {
        boardId: string;
        position: number | null;
        columnId: string | null;
    }, {
        boardId: string;
        position: number | null;
        columnId: string | null;
    }>>;
    /**
     * The epic this ticket is in, when the viewer may read it — otherwise null,
     * the same answer as "in no epic", so an id never confirms a ticket exists.
     * Null defaults keep an older replica's detail parsing mid-deploy.
     */
    parent: z.ZodDefault<z.ZodNullable<z.ZodObject<{
        id: any;
        /** What to call it: its title, else its excerpt; null when it has neither. */
        title: z.ZodNullable<z.ZodString>;
        type: z.ZodObject<{
            id: z.ZodString;
            name: z.ZodString;
            systemNameKey: z.ZodNullable<z.ZodEnum<["bug", "feature", "epic"]>>;
            role: z.ZodEnum<["standard", "epic"]>;
            color: z.ZodString;
            icon: z.ZodEnum<["bug", "feature", "epic", "task", "story", "chore", "improvement", "question", "risk", "research", "design", "release"]>;
        }, "strip", z.ZodTypeAny, {
            id: string;
            name: string;
            role: "standard" | "epic";
            color: string;
            systemNameKey: "epic" | "bug" | "feature" | null;
            icon: "task" | "epic" | "bug" | "feature" | "story" | "chore" | "improvement" | "question" | "risk" | "research" | "design" | "release";
        }, {
            id: string;
            name: string;
            role: "standard" | "epic";
            color: string;
            systemNameKey: "epic" | "bug" | "feature" | null;
            icon: "task" | "epic" | "bug" | "feature" | "story" | "chore" | "improvement" | "question" | "risk" | "research" | "design" | "release";
        }>;
        status: z.ZodEnum<["inbox", "assigned", "in_progress", "review", "done", "failed", "cancelled", "awaiting_approval"]>;
        archivedAt: any;
        /** Its column on the board it was read for; null when archived or in none. */
        columnId: z.ZodNullable<z.ZodString>;
        progress: z.ZodObject<{
            total: z.ZodNumber;
            done: z.ZodNumber;
        }, "strip", z.ZodTypeAny, {
            done: number;
            total: number;
        }, {
            done: number;
            total: number;
        }>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        title?: unknown;
        type?: unknown;
        status?: unknown;
        archivedAt?: unknown;
        columnId?: unknown;
        progress?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        title?: unknown;
        type?: unknown;
        status?: unknown;
        archivedAt?: unknown;
        columnId?: unknown;
        progress?: unknown;
    }>>>;
    /** For an epic: how far along its tickets are, as the viewer may read them. */
    progress: z.ZodDefault<z.ZodNullable<z.ZodObject<{
        total: z.ZodNumber;
        done: z.ZodNumber;
    }, "strip", z.ZodTypeAny, {
        done: number;
        total: number;
    }, {
        done: number;
        total: number;
    }>>>;
    /** The Clients conversation it was created from, and whether this viewer may open it. */
    clientConversation: z.ZodDefault<z.ZodNullable<z.ZodObject<{
        conversationId: z.ZodString;
        readable: z.ZodBoolean;
    }, "strict", z.ZodTypeAny, {
        conversationId: string;
        readable: boolean;
    }, {
        conversationId: string;
        readable: boolean;
    }>>>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    id?: unknown;
    organizationId?: unknown;
    projectId?: unknown;
    boardId?: unknown;
    iterationId?: unknown;
    storyPoints?: unknown;
    fieldValues?: unknown;
    externalLink?: unknown;
    agentId?: unknown;
    parentTaskId?: unknown;
    parentPosition?: unknown;
    type?: unknown;
    runId?: unknown;
    status?: unknown;
    priority?: unknown;
    dueDate?: unknown;
    clientReference?: unknown;
    remindAt?: unknown;
    archivedAt?: unknown;
    title?: unknown;
    purpose?: unknown;
    detail?: unknown;
    assigneeUserId?: unknown;
    assigneeAgentId?: unknown;
    assigneeName?: unknown;
    assigneeDelegated?: unknown;
    ownerUserId?: unknown;
    ownerName?: unknown;
    createdByUserId?: unknown;
    labels?: unknown;
    commentCount?: unknown;
    attachmentCount?: unknown;
    viewerCanEdit?: unknown;
    viewerCanSetPriority?: unknown;
    createdAt?: unknown;
    updatedAt?: unknown;
    boardPlacement?: unknown;
    parent?: unknown;
    progress?: unknown;
    clientConversation?: unknown;
}, {
    [x: string]: any;
    id?: unknown;
    organizationId?: unknown;
    projectId?: unknown;
    boardId?: unknown;
    iterationId?: unknown;
    storyPoints?: unknown;
    fieldValues?: unknown;
    externalLink?: unknown;
    agentId?: unknown;
    parentTaskId?: unknown;
    parentPosition?: unknown;
    type?: unknown;
    runId?: unknown;
    status?: unknown;
    priority?: unknown;
    dueDate?: unknown;
    clientReference?: unknown;
    remindAt?: unknown;
    archivedAt?: unknown;
    title?: unknown;
    purpose?: unknown;
    detail?: unknown;
    assigneeUserId?: unknown;
    assigneeAgentId?: unknown;
    assigneeName?: unknown;
    assigneeDelegated?: unknown;
    ownerUserId?: unknown;
    ownerName?: unknown;
    createdByUserId?: unknown;
    labels?: unknown;
    commentCount?: unknown;
    attachmentCount?: unknown;
    viewerCanEdit?: unknown;
    viewerCanSetPriority?: unknown;
    createdAt?: unknown;
    updatedAt?: unknown;
    boardPlacement?: unknown;
    parent?: unknown;
    progress?: unknown;
    clientConversation?: unknown;
}>;
export type TaskDetailRecord = z.infer<typeof TaskDetailRecordSchema>;
