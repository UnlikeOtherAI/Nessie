import { z } from 'zod'
import { PaginationParamsSchema } from '@nessie/executor-protocol/api'

/** Stable CRM pointers only. Customer values stay with the selected CRM. */
export const ClientTaskReferenceSchema = z.object({
  provider: z.enum(['deepcrm', 'hubspot']), teamId: z.string().uuid(),
  objectId: z.string().min(1).max(200), recordId: z.string().min(1).max(200),
}).strict()
export type ClientTaskReference = z.infer<typeof ClientTaskReferenceSchema>

export const ClientTaskCreateSchema = z.object({
  title: z.string().trim().min(1).max(500), detail: z.string().max(10000).optional(),
  clientReference: ClientTaskReferenceSchema,
  dueDate: z.string().datetime({ offset: true }),
  remindAt: z.string().datetime({ offset: true }).nullable().optional(),
  assigneeUserId: z.string().uuid(),
}).strict()
export const ClientTaskChangeSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('reschedule'), dueDate: z.string().datetime({ offset: true }),
    remindAt: z.string().datetime({ offset: true }).nullable().optional(),
    reason: z.string().trim().max(2000).optional() }).strict(),
  z.object({ action: z.literal('complete'), reason: z.string().trim().max(2000).optional() }).strict(),
  z.object({ action: z.literal('cancel'), reason: z.string().trim().max(2000).optional() }).strict(),
])
export const ClientTaskQuerySchema = z.object({
  assignee: z.union([z.literal('me'), z.literal('all'), z.string().uuid()]).default('me'),
  state: z.enum(['open', 'overdue', 'history']).default('open'),
  provider: z.enum(['deepcrm', 'hubspot']).optional(),
  objectId: z.string().min(1).max(200).optional(), recordId: z.string().min(1).max(200).optional(),
}).merge(PaginationParamsSchema).strict()
export const ClientTaskSearchSchema = z.object({ query: z.string().trim().min(1).max(200),
  kind: z.enum(['business', 'person', 'location', 'record']).default('business'),
  objectId: z.string().min(1).max(200).optional(),
  cursor: PaginationParamsSchema.shape.cursor }).strict()
export const ClientTasksAgentActionSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('client_task_search'), search: ClientTaskSearchSchema }).strict(),
  z.object({ operation: z.literal('client_task_read'), taskId: z.string().uuid() }).strict(),
  z.object({ operation: z.literal('client_task_people') }).strict(),
  z.object({ operation: z.literal('client_tasks_list'), query: ClientTaskQuerySchema }).strict(),
  z.object({ operation: z.literal('client_task_create'), task: ClientTaskCreateSchema,
    requestId: z.string().uuid() }).strict(),
  z.object({ operation: z.literal('client_task_change'), taskId: z.string().uuid(),
    change: ClientTaskChangeSchema }).strict(),
])
export const CLIENT_TASK_REMINDER_TOPIC = 'client-task.reminder'
export const ClientTaskReminderJobSchema = z.object({ taskId: z.string().uuid(),
  generation: z.number().int().positive() }).strict()
