import { z } from 'zod';
/**
 * The lifecycle vocabulary a board column maps onto, and the two maps between
 * it and `TaskStatus`.
 *
 * These lived in two places that had to agree and did not: the client's
 * `admin/src/components/kanban/kanban-config.ts` (`statusToCategory`) and the
 * server's `packages/team-admin/src/project-task-move.ts`
 * (`CATEGORY_TO_STATUS`). With boards resolving placement server-side
 * (`resolveBoardPlacement`) and the admin only grouping the result, both
 * import this module instead.
 */
export declare const ColumnCategorySchema: z.ZodEnum<["todo", "in_progress", "review", "done"]>;
export type ColumnCategory = z.infer<typeof ColumnCategorySchema>;
export declare const COLUMN_CATEGORIES: readonly ColumnCategory[];
/**
 * `failed` and `cancelled` never get a column — they live behind the board's
 * Archived toggle, together with anything carrying `archivedAt`.
 */
export declare const ARCHIVED_STATUSES: readonly ["failed", "cancelled"];
export type ArchivedStatus = (typeof ARCHIVED_STATUSES)[number];
export declare const isArchivedStatus: (status: string) => boolean;
/**
 * Which category a status renders in, or `null` when the work belongs in
 * Archived rather than on any column.
 */
export declare const statusToCategory: (status: string) => ColumnCategory | null;
/**
 * The status a move into a column of this category asks for. The transition is
 * still validated against `VALID_TRANSITIONS` before it is written.
 */
export declare const CATEGORY_TO_STATUS: {
    readonly todo: "inbox";
    readonly in_progress: "in_progress";
    readonly review: "review";
    readonly done: "done";
};
export declare const categoryToStatus: (category: ColumnCategory) => string;
