import { z } from 'zod'
import {
  BoardTaskRecordSchema, BoardTasksResponseSchema, TaskRecordSchema, type BoardTaskRecord, type TaskRecord,
} from './task-records.js'

/** Card navigation/placement only; full text, arbitrary fields, profiles and authority stay live. */
export const SavedTaskCardSchema = TaskRecordSchema.pick({
  id: true, organizationId: true, projectId: true, boardId: true, iterationId: true,
  parentTaskId: true, parentPosition: true, type: true, status: true, priority: true,
  dueDate: true, archivedAt: true, title: true, assigneeUserId: true, assigneeAgentId: true,
  ownerUserId: true, labels: true, commentCount: true, attachmentCount: true,
  createdAt: true, updatedAt: true,
})
export const SavedBoardCardSchema = SavedTaskCardSchema.merge(BoardTaskRecordSchema.pick({
  columnId: true, position: true,
}))
export const SavedBoardCardsSchema = z.object({
  tasks: SavedBoardCardSchema.array(), truncated: z.boolean(), epics: BoardTasksResponseSchema.shape.epics,
})

/** Absent live-only fields mean unresolved, never a fabricated null/permission. */
type SavedTaskDisplay = z.infer<typeof SavedTaskCardSchema> & {
  [Key in Exclude<keyof TaskRecord, keyof z.infer<typeof SavedTaskCardSchema>>]?: never
}
export type TaskCardDisplayRecord = TaskRecord | SavedTaskDisplay
export type BoardCardDisplayRecord = BoardTaskRecord | (SavedTaskDisplay & {
  columnId: BoardTaskRecord['columnId']; position: BoardTaskRecord['position']
})
