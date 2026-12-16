import { z } from 'zod'

import { TriageState } from './internal-events/clients-support-triage.js'
import { TaskPrioritySchema } from './task-records.js'

/*
 * Creating a ticket from a Clients conversation
 * (docs/standards/clients-conversation-tickets.md): a model-drafted ticket the
 * person reviews in the ordinary ticket dialog, then a create that links the
 * ticket to the conversation it came from.
 */

export const CommsTicketDraftInputSchema = z.object({
  projectId: z.string().uuid(),
  /** Absent ⇒ the project's default board. */
  boardId: z.string().uuid().optional(),
  /** Set when the person started from one message: the report is around it. */
  anchorMessageId: z.string().uuid().optional(),
  /** The person's own hint for this draft. */
  instruction: z.string().trim().max(500).optional(),
}).strict()
export type CommsTicketDraftInput = z.infer<typeof CommsTicketDraftInputSchema>

export const CommsTicketMessageSpanSchema = z.object({
  fromMessageId: z.string().uuid(),
  toMessageId: z.string().uuid(),
}).strict()
export type CommsTicketMessageSpan = z.infer<typeof CommsTicketMessageSpanSchema>

export const CommsTicketDraftFileSchema = z.object({
  attachmentId: z.string().uuid(),
  messageId: z.string().uuid(),
  name: z.string(),
  contentType: z.string().nullable(),
  /** The draft named this file as showing what the client reported. */
  suggested: z.boolean(),
}).strict()
export type CommsTicketDraftFile = z.infer<typeof CommsTicketDraftFileSchema>

export const CommsTicketDraftSchema = z.object({
  draft: z.object({
    title: z.string().max(200),
    purpose: z.string().max(400),
    detail: z.string().max(12_000),
    /** A non-epic type of the target board, or none. */
    typeId: z.string().uuid().nullable(),
    priority: TaskPrioritySchema,
    /** BCP 47 tag of the language the draft was written in. */
    language: z.string().max(35),
  }).strict(),
  span: CommsTicketMessageSpanSchema.nullable(),
  files: z.array(CommsTicketDraftFileSchema),
  examplesUsed: z.number().int().min(0),
  truncated: z.boolean(),
}).strict()
export type CommsTicketDraft = z.infer<typeof CommsTicketDraftSchema>

export const CreateCommsConversationTicketSchema = z.object({
  /** The new ticket's id; a retry with the same id finishes the same ticket. */
  requestId: z.string().uuid(),
  projectId: z.string().uuid(),
  boardId: z.string().uuid().optional(),
  title: z.string().trim().min(1).max(500),
  purpose: z.string().optional(),
  detail: z.string().optional(),
  priority: TaskPrioritySchema.optional(),
  typeId: z.string().uuid().optional(),
  parentTaskId: z.string().uuid().optional(),
  assigneeUserId: z.string().uuid().optional(),
  labelIds: z.array(z.string().uuid()).max(50).optional(),
  dueDate: z.coerce.date().nullable().optional(),
  /** The person's own uploads (description images) to link. */
  attachmentIds: z.array(z.string().uuid()).max(50).optional(),
  /** Files of this conversation to copy into the ticket. */
  conversationAttachmentIds: z.array(z.string().uuid()).max(10).optional(),
  span: CommsTicketMessageSpanSchema.optional(),
}).strict()
export type CreateCommsConversationTicket = z.infer<typeof CreateCommsConversationTicketSchema>
/** What a client sends: dates as ISO strings, before the server coerces them. */
export type CreateCommsConversationTicketInput = z.input<typeof CreateCommsConversationTicketSchema>

export const CommsConversationTicketSchema = z.object({
  taskId: z.string().uuid(),
  projectId: z.string().uuid().nullable(),
  title: z.string(),
  status: z.string(),
  triage: TriageState.optional(),
}).strict()

export const CommsConversationTicketsSchema = z.object({
  tickets: z.array(CommsConversationTicketSchema),
  /** Tickets from this conversation the reader cannot open. */
  hidden: z.number().int().min(0),
}).strict()
export type CommsConversationTickets = z.infer<typeof CommsConversationTicketsSchema>
