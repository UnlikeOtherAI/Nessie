import { z } from 'zod'

import { TaskIdSchema } from '@nessie/executor-protocol/ids'
import { TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

const Title = z.string().trim().min(1).max(500)
const Key = z.string().min(1).max(200)
export const TaskChecklistStepInputSchema = z.object({
  title: Title,
  instructions: z.string().max(10_000).default(''),
})
export const TaskChecklistStepRecordSchema = z.object({
  id: z.string().uuid(), key: Key, title: Title, instructions: z.string(),
  completedAt: TimestampSchema.nullable(), result: z.string().nullable(),
})
export const TaskChecklistRecordSchema = z.object({
  id: z.string().uuid(), taskId: TaskIdSchema, title: Title,
  steps: TaskChecklistStepRecordSchema.array(),
})
export const CreateTaskChecklistBodySchema = z.object({
  title: Title, steps: TaskChecklistStepInputSchema.array().max(200).default([]),
})
export const EditTaskChecklistBodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('rename'), title: Title }),
  z.object({ action: z.literal('add'), ...TaskChecklistStepInputSchema.shape }),
  z.object({
    action: z.literal('update'), stepKey: Key,
    title: Title.optional(), instructions: z.string().max(10_000).optional(),
    completed: z.boolean().optional(), result: z.string().max(10_000).nullable().optional(),
  }),
  z.object({ action: z.literal('reorder'), stepKeys: Key.array().max(200) }),
  z.object({ action: z.literal('remove'), stepKey: Key }),
  z.object({ action: z.literal('delete') }),
])
export type TaskChecklistRecord = z.infer<typeof TaskChecklistRecordSchema>
export type CreateTaskChecklistBody = z.infer<typeof CreateTaskChecklistBodySchema>
export type EditTaskChecklistBody = z.infer<typeof EditTaskChecklistBodySchema>
