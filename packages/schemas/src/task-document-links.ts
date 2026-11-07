import { z } from 'zod'
import { KnowledgePageKindSchema } from '@nessie/executor-protocol/knowledge'

export const TaskDocumentLinkParamsSchema = z.object({ taskId: z.string().uuid() })
export const AddTaskDocumentLinkSchema = z.object({ pageId: z.string().uuid() })
export const RemoveTaskDocumentLinkParamsSchema = TaskDocumentLinkParamsSchema.extend({ pageId: z.string().uuid() })

export const TaskLinkedDocumentSchema = z.object({
  pageId: z.string().uuid(),
  // Withheld metadata is never cached on the link itself.
  page: z.object({
    id: z.string().uuid(), spaceId: z.string().uuid(), projectId: z.string().uuid(),
    title: z.string(), kind: KnowledgePageKindSchema,
  }).nullable(),
})
export type TaskLinkedDocument = z.infer<typeof TaskLinkedDocumentSchema>

export const AddTaskDocumentLinkResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('linked') }),
  z.object({ status: z.literal('copy_required'),
    destination: z.object({
      spaceId: z.string().uuid(), parentPageId: z.string().uuid().nullable(), taskId: z.string().uuid(),
    }),
  }),
])
export type AddTaskDocumentLinkResult = z.infer<typeof AddTaskDocumentLinkResultSchema>
