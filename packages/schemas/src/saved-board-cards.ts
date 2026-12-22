import { z } from 'zod'
import {
  BoardTaskRecordSchema, EpicSummarySchema, TaskRecordSchema,
  type BoardTaskRecord, type EpicSummary, type TaskRecord,
} from './task-records.js'

/** Card navigation/placement only; full text, arbitrary fields, profiles and authority stay live. */
export const SavedTaskCardSchema = TaskRecordSchema.pick({
  id: true, number: true, key: true, organizationId: true, projectId: true, boardId: true, iterationId: true,
  parentTaskId: true, parentPosition: true, type: true, status: true, priority: true,
  dueDate: true, archivedAt: true, title: true, assigneeUserId: true, assigneeAgentId: true,
  ownerUserId: true, labels: true, commentCount: true, attachmentCount: true,
  evalProgress: true, liveVerificationState: true, createdAt: true, updatedAt: true,
})
export const SavedBoardCardSchema = SavedTaskCardSchema.merge(BoardTaskRecordSchema.pick({
  columnId: true, position: true,
}))
// The API's epic display title may be a body excerpt. Keep hierarchy/progress,
// deriving a saved title only from the actual product title of a loaded card.
const SavedEpicMetadataSchema = EpicSummarySchema.pick({
  id: true, type: true, status: true, archivedAt: true, columnId: true, progress: true,
})
export const SavedBoardCardsSchema = z.object({
  tasks: SavedBoardCardSchema.array(), truncated: z.boolean(), epics: SavedEpicMetadataSchema.array().default([]),
}).transform(({ tasks, epics, truncated }) => ({
  tasks, truncated, epics: epics.map((epic) => {
    const card = tasks.find((task) => task.id === epic.id)
    return card ? { ...epic, title: card.title } : { ...epic, title: undefined }
  }),
}))
export type BoardEpicDisplayRecord = EpicSummary | z.infer<typeof SavedBoardCardsSchema>['epics'][number]

/** Absent live-only fields mean unresolved, never a fabricated null/permission. */
type SavedTaskDisplay = z.infer<typeof SavedTaskCardSchema> & {
  [Key in Exclude<keyof TaskRecord, keyof z.infer<typeof SavedTaskCardSchema>>]?: never
}
export type TaskCardDisplayRecord = TaskRecord | SavedTaskDisplay
export type BoardCardDisplayRecord = BoardTaskRecord | (SavedTaskDisplay & {
  columnId: BoardTaskRecord['columnId']; position: BoardTaskRecord['position']; openDependencyCount?: never
})
