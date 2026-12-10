import { z } from 'zod'
import { KnowledgePageKindSchema } from '@nessie/executor-protocol/knowledge'
import { TaskStatusSchema } from './lifecycle.js'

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

/** The ticket end of a link, as a document's reader may see it. */
export const DocumentLinkedTicketSchema = z.object({
  taskId: z.string().uuid(),
  projectId: z.string().uuid(),
  title: z.string().nullable(),
  status: TaskStatusSchema,
})
export type DocumentLinkedTicket = z.infer<typeof DocumentLinkedTicketSchema>

/**
 * Either end of a ticket–document link. A ticket is read for its documents
 * and a document for its tickets, through the one link owner
 * (`@nessie/team-admin` task-document-links), so each direction answers with
 * the other end's kind and nothing more.
 */
export const TaskDocumentLinkEndSchema = z.union([TaskLinkedPageSchema, DocumentLinkedTicketSchema])
export type TaskDocumentLinkEnd = z.infer<typeof TaskDocumentLinkEndSchema>

export const DOCUMENT_LINKED_TICKETS_PAGE_SIZE = 20
export const DOCUMENT_LINKED_TICKETS_MAX_PAGE_SIZE = 50

/** A position in the newest-first list: the link time and ticket id of the last row shown. */
export const DocumentLinkedTicketsCursorSchema = z.string().regex(
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
)

export const DocumentLinkedTicketsParamsSchema = z.object({ pageId: z.string().uuid() })
export const DocumentLinkedTicketsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(DOCUMENT_LINKED_TICKETS_MAX_PAGE_SIZE)
    .default(DOCUMENT_LINKED_TICKETS_PAGE_SIZE),
  after: DocumentLinkedTicketsCursorSchema.optional(),
})
export type DocumentLinkedTicketsQuery = z.infer<typeof DocumentLinkedTicketsQuerySchema>

/**
 * One page of the tickets that link a document. A ticket the reader may not
 * open is left out before ordering and the page limit, and never counted, so
 * `more` is true only when another readable ticket exists.
 */
export const DocumentLinkedTicketsSchema = z.object({
  tickets: z.array(DocumentLinkedTicketSchema),
  more: z.boolean(),
  next: DocumentLinkedTicketsCursorSchema.nullable(),
})
export type DocumentLinkedTickets = z.infer<typeof DocumentLinkedTicketsSchema>

export const AddTaskDocumentLinkResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('linked') }),
  z.object({ status: z.literal('copy_required'),
    destination: z.object({
      spaceId: z.string().uuid(), parentPageId: z.string().uuid().nullable(), taskId: z.string().uuid(),
    }),
  }),
])
export type AddTaskDocumentLinkResult = z.infer<typeof AddTaskDocumentLinkResultSchema>
