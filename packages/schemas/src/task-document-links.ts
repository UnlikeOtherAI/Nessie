import { z } from 'zod'
import { KnowledgePageKindSchema } from '@nessie/executor-protocol/knowledge'

export const TaskDocumentLinkParamsSchema = z.object({ taskId: z.string().uuid() })
export const AddTaskDocumentLinkSchema = z.object({ pageId: z.string().uuid() })
export const RemoveTaskDocumentLinkParamsSchema = TaskDocumentLinkParamsSchema.extend({ pageId: z.string().uuid() })

/** The document end of a link, as a ticket's reader may see it. */
export const TaskLinkedPageSchema = z.object({
  id: z.string().uuid(), spaceId: z.string().uuid(), projectId: z.string().uuid(),
  title: z.string(), kind: KnowledgePageKindSchema,
})
export type TaskLinkedPage = z.infer<typeof TaskLinkedPageSchema>

export const TaskLinkedDocumentSchema = z.object({
  pageId: z.string().uuid(),
  // Withheld metadata is never cached on the link itself.
  page: TaskLinkedPageSchema.nullable(),
})
export type TaskLinkedDocument = z.infer<typeof TaskLinkedDocumentSchema>

/** A position in the newest-first list: the link time and ticket id of the last row shown. */
export const DocumentLinkedTicketsCursorSchema = z.string().regex(
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
)

export const AddTaskDocumentLinkResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('linked') }),
  z.object({ status: z.literal('copy_required'),
    destination: z.object({
      spaceId: z.string().uuid(), parentPageId: z.string().uuid().nullable(), taskId: z.string().uuid(),
    }),
  }),
])
export type AddTaskDocumentLinkResult = z.infer<typeof AddTaskDocumentLinkResultSchema>
