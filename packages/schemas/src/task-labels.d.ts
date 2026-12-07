import { z } from 'zod';
/**
 * Ticket labels: board-scoped, coloured, optionally owned by a board source
 * (docs/plans/2026-09-21-ticket-comments-attachments-labels/board-labels-and-attachment-removal.md §8).
 * A ticket's labels are the labels of its home board; a ticket moved to another
 * board keeps them by name.
 *
 * Colour is data on the row, not a theme token — the same carve-out the
 * organisation theme took — so it is a strict lower-case `#rrggbb`.
 */
export declare const LabelColorSchema: z.ZodString;
export type LabelColor = z.infer<typeof LabelColorSchema>;
/** The colours the picker offers. The first is the default for a new label. */
export declare const LABEL_PALETTE: readonly ["#6b7280", "#ef4444", "#f97316", "#f59e0b", "#eab308", "#22c55e", "#14b8a6", "#3b82f6", "#6366f1", "#8b5cf6", "#ec4899", "#a16207"];
export declare const DEFAULT_LABEL_COLOR: LabelColor;
export declare const TASK_LABEL_NAME_MAX_CHARS = 60;
export declare const TaskLabelNameSchema: any;
export declare const TaskLabelSummarySchema: z.ZodObject<{
    id: z.ZodString;
    name: any;
    color: z.ZodString;
    /** True when a board source owns it; the dialog and the tools say so. */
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
}>;
export type TaskLabelSummary = z.infer<typeof TaskLabelSummarySchema>;
/**
 * The summary a `TaskRecord` and a card carry is unchanged: a pill never asks
 * which board its label is on — it is the task's board.
 */
export declare const TaskLabelRecordSchema: z.ZodObject<{
    id: z.ZodString;
    name: any;
    color: z.ZodString;
    /** True when a board source owns it; the dialog and the tools say so. */
    external: z.ZodBoolean;
} & {
    projectId: any;
    /** The board the label belongs to; its name is unique on that board. */
    boardId: z.ZodString;
    source: z.ZodNullable<z.ZodObject<{
        sourceId: z.ZodString;
        provider: z.ZodEnum<["jira", "linear", "trello", "github"]>;
        externalId: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        provider: "jira" | "linear" | "github" | "trello";
        sourceId: string;
        externalId: string;
    }, {
        provider: "jira" | "linear" | "github" | "trello";
        sourceId: string;
        externalId: string;
    }>>;
    /** Present on the settings read only. */
    taskCount: z.ZodOptional<z.ZodNumber>;
    createdAt: any;
    updatedAt: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    id?: unknown;
    name?: unknown;
    color?: unknown;
    external?: unknown;
    projectId?: unknown;
    boardId?: unknown;
    source?: unknown;
    taskCount?: unknown;
    createdAt?: unknown;
    updatedAt?: unknown;
}, {
    [x: string]: any;
    id?: unknown;
    name?: unknown;
    color?: unknown;
    external?: unknown;
    projectId?: unknown;
    boardId?: unknown;
    source?: unknown;
    taskCount?: unknown;
    createdAt?: unknown;
    updatedAt?: unknown;
}>;
export type TaskLabelRecord = z.infer<typeof TaskLabelRecordSchema>;
export declare const CreateTaskLabelBodySchema: z.ZodObject<{
    name: any;
    color: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    [x: string]: any;
    name?: unknown;
    color?: unknown;
}, {
    [x: string]: any;
    name?: unknown;
    color?: unknown;
}>;
export type CreateTaskLabelBody = z.infer<typeof CreateTaskLabelBodySchema>;
export declare const UpdateTaskLabelBodySchema: z.ZodObject<{
    name: any;
    color: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    [x: string]: any;
    name?: unknown;
    color?: unknown;
}, {
    [x: string]: any;
    name?: unknown;
    color?: unknown;
}>;
export type UpdateTaskLabelBody = z.infer<typeof UpdateTaskLabelBodySchema>;
export declare const TASK_LABELS_PER_TASK_MAX = 50;
/** Replace-set semantics on a task; order is irrelevant, duplicates refused. */
export declare const TaskLabelIdsSchema: z.ZodEffects<z.ZodArray<z.ZodString, "many">, string[], string[]>;
/** The uniqueness key: "Bug" and " bug " are one label on a board. */
export declare const normalizeLabelName: (name: string) => string;
