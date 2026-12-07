import { z } from 'zod';
/**
 * Ticket types: what a ticket is on its board — Bug, Feature, Epic, or
 * whatever the board calls its own (docs/standards/ticket-types-and-epics.md).
 * A type belongs to one board, exactly as a label does: unique there by
 * normalised name (`normalizeLabelName`), and a ticket's type is its home
 * board's. The same name on two boards is two types.
 *
 * `role` is the only part the platform acts on: an `epic` ticket may hold
 * other tickets. It is fixed when the type is made — the update body has no
 * `role` key, so a change is refused as an unknown key, the precedent of a
 * custom field's `type`.
 */
export declare const TASK_TYPE_ROLES: readonly ["standard", "epic"];
export declare const TaskTypeRoleSchema: z.ZodEnum<["standard", "epic"]>;
export type TaskTypeRole = z.infer<typeof TaskTypeRoleSchema>;
/** A seeded type's stable identity, translated for each viewer until renamed. */
export declare const TASK_TYPE_SYSTEM_KEYS: readonly ["bug", "feature", "epic"];
export declare const TaskTypeSystemKeySchema: z.ZodEnum<["bug", "feature", "epic"]>;
export type TaskTypeSystemKey = z.infer<typeof TaskTypeSystemKeySchema>;
/**
 * The closed set of marks a type may wear. They are meanings, not drawings:
 * the admin maps each one to a drawing in its icon library, in one exhaustive
 * table, so a meaning survives a change of drawing and this package never
 * names a drawing.
 */
export declare const TASK_TYPE_ICONS: readonly ["bug", "feature", "epic", "task", "story", "chore", "improvement", "question", "risk", "research", "design", "release"];
export declare const TaskTypeIconSchema: z.ZodEnum<["bug", "feature", "epic", "task", "story", "chore", "improvement", "question", "risk", "research", "design", "release"]>;
export type TaskTypeIcon = z.infer<typeof TaskTypeIconSchema>;
export declare const TASK_TYPE_NAME_MAX_CHARS = 40;
/** A name a person or an agent gives a type. */
export declare const TaskTypeNameSchema: any;
/**
 * What a ticket record carries. The name is read back without the input
 * ceiling: a type that followed a ticket from another board may carry that
 * board's name as a suffix (`rehomeTaskType`), and a read must never refuse
 * a row the writer made.
 */
export declare const TaskTypeSummarySchema: z.ZodObject<{
    id: z.ZodString;
    name: z.ZodString;
    /** Set while a seeded type keeps its built-in name; the admin translates it. */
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
export type TaskTypeSummary = z.infer<typeof TaskTypeSummarySchema>;
/** The settings read: a board's types in order, each with how many tickets carry it. */
export declare const TaskTypeRecordSchema: z.ZodObject<{
    id: z.ZodString;
    name: z.ZodString;
    /** Set while a seeded type keeps its built-in name; the admin translates it. */
    systemNameKey: z.ZodNullable<z.ZodEnum<["bug", "feature", "epic"]>>;
    role: z.ZodEnum<["standard", "epic"]>;
    color: z.ZodString;
    icon: z.ZodEnum<["bug", "feature", "epic", "task", "story", "chore", "improvement", "question", "risk", "research", "design", "release"]>;
} & {
    /** The board the type belongs to; its name is unique on that board. */
    boardId: z.ZodString;
    position: z.ZodNumber;
    taskCount: z.ZodNumber;
    /**
     * The settings read, of an epic type: how many of its epics hold tickets.
     * Only another epic type can replace it for those (H6), so the delete
     * dialog offers nothing else while any do.
     */
    epicsHoldingTickets: z.ZodOptional<z.ZodNumber>;
}, "strip", z.ZodTypeAny, {
    id: string;
    name: string;
    role: "standard" | "epic";
    boardId: string;
    color: string;
    taskCount: number;
    systemNameKey: "epic" | "bug" | "feature" | null;
    icon: "task" | "epic" | "bug" | "feature" | "story" | "chore" | "improvement" | "question" | "risk" | "research" | "design" | "release";
    position: number;
    epicsHoldingTickets?: number | undefined;
}, {
    id: string;
    name: string;
    role: "standard" | "epic";
    boardId: string;
    color: string;
    taskCount: number;
    systemNameKey: "epic" | "bug" | "feature" | null;
    icon: "task" | "epic" | "bug" | "feature" | "story" | "chore" | "improvement" | "question" | "risk" | "research" | "design" | "release";
    position: number;
    epicsHoldingTickets?: number | undefined;
}>;
export type TaskTypeRecord = z.infer<typeof TaskTypeRecordSchema>;
/**
 * A new type. `role` is what it is — a standard ticket, or an epic that can
 * hold other tickets — and it is chosen here, once: absent is `standard`, and
 * no update can change it.
 */
export declare const CreateTaskTypeBodySchema: z.ZodObject<{
    name: any;
    role: z.ZodOptional<z.ZodEnum<["standard", "epic"]>>;
    color: z.ZodOptional<z.ZodString>;
    icon: z.ZodEnum<["bug", "feature", "epic", "task", "story", "chore", "improvement", "question", "risk", "research", "design", "release"]>;
}, "strict", z.ZodTypeAny, {
    [x: string]: any;
    name?: unknown;
    role?: unknown;
    color?: unknown;
    icon?: unknown;
}, {
    [x: string]: any;
    name?: unknown;
    role?: unknown;
    color?: unknown;
    icon?: unknown;
}>;
export type CreateTaskTypeBody = z.infer<typeof CreateTaskTypeBodySchema>;
/** Rename, recolour, re-mark or reorder. No `role`: it never changes. */
export declare const UpdateTaskTypeBodySchema: z.ZodObject<{
    name: any;
    color: z.ZodOptional<z.ZodString>;
    icon: z.ZodOptional<z.ZodEnum<["bug", "feature", "epic", "task", "story", "chore", "improvement", "question", "risk", "research", "design", "release"]>>;
    position: z.ZodOptional<z.ZodNumber>;
}, "strict", z.ZodTypeAny, {
    [x: string]: any;
    name?: unknown;
    color?: unknown;
    icon?: unknown;
    position?: unknown;
}, {
    [x: string]: any;
    name?: unknown;
    color?: unknown;
    icon?: unknown;
    position?: unknown;
}>;
export type UpdateTaskTypeBody = z.infer<typeof UpdateTaskTypeBodySchema>;
/**
 * Deleting a type re-points its tickets first, to another type of the same
 * board or to none. The choice is required, never defaulted: `null` is a
 * decision, an absent key is not.
 */
export declare const DeleteTaskTypeBodySchema: z.ZodObject<{
    replacementTypeId: z.ZodNullable<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    replacementTypeId: string | null;
}, {
    replacementTypeId: string | null;
}>;
export type DeleteTaskTypeBody = z.infer<typeof DeleteTaskTypeBodySchema>;
/**
 * Every refusal a type write can answer, worded by the client beside the
 * field it names — never shown as a code.
 */
export declare const TASK_TYPE_ERROR_CODES: readonly ["TYPE_NAME_TAKEN", "TYPE_NOT_FOUND", "TYPE_NOT_ON_BOARD", "TYPE_REPLACEMENT_INVALID"];
export type TaskTypeErrorCode = (typeof TASK_TYPE_ERROR_CODES)[number];
