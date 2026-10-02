import { z } from 'zod'

/** A gesture names a sibling, never an index in a filtered or partial board read. */
export const GroupTaskBodySchema = z.object({
  parentTaskId: z.string().uuid().nullable(),
  beforeTaskId: z.string().uuid().nullable().optional(),
}).strict()
export type GroupTaskBody = z.infer<typeof GroupTaskBodySchema>

export const GroupTaskResultSchema = z.object({
  taskId: z.string().uuid(),
  parentTaskId: z.string().uuid().nullable(),
  previousParentTaskId: z.string().uuid().nullable(),
  projectId: z.string().uuid(),
  promotedTaskId: z.string().uuid().nullable(),
})
export type GroupTaskResult = z.infer<typeof GroupTaskResultSchema>

/** The canonical child order: explicit positions first, stable ids break ties. */
export const compareEpicChildren = (
  left: { id: string; parentPosition?: number | null },
  right: { id: string; parentPosition?: number | null },
): number => {
  const a = left.parentPosition ?? Infinity
  const b = right.parentPosition ?? Infinity
  return a === b ? left.id.localeCompare(right.id) : a - b
}
