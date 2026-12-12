import { z } from 'zod'

import { TaskAttachmentIdsSchema } from './task-attachments.js'
import { TaskFieldValuesPatchSchema } from './task-fields.js'
import { TaskLabelIdsSchema } from './task-labels.js'
import { TaskPrioritySchema, type TaskPriority } from './task-records.js'

/**
 * Updating a ticket: the one input schema of the verb across `PATCH /api/v1/tasks/:taskId`,
 * the Personal Assistant's `ticket_update`, and the paired `nessie_task_update`.
 *
 * Mirrors `task-create.ts`: every door parses `UpdateTicketFieldsInputSchema` and offers
 * its shape from `updateTicketFieldsFor`, with explicit surface differences and wire
 * aliases (`parentTicketId` / `parentTaskId`).
 */
export const updateTicketFields = {
  /** The ticket's title, trimmed; blank is refused. */
  title: z.string().trim().min(1).optional(),
  purpose: z.string().nullable().optional(),
  /** The description, in Markdown. */
  detail: z.string().nullable().optional(),
  priority: TaskPrioritySchema.optional(),
  /** ISO date or timestamp, or `null` to clear the due date. */
  dueDate: z.coerce.date().nullable().optional(),
  /** Timestamp to archive, or `null` to unarchive. */
  archivedAt: z.coerce.date().nullable().optional(),
  /** Size in whole story points (0+), or `null` to clear. */
  storyPoints: z.number().int().min(0).nullable().optional(),
  /** Partial merge of custom field values keyed by field UUID; `null` clears a key. */
  fieldValues: TaskFieldValuesPatchSchema.optional(),
  /** Replace-set of the ticket's labels on its home board; absent leaves labels alone. */
  labelIds: TaskLabelIdsSchema.optional(),
  /** Caller's own uploads to link to the ticket (e.g. edited inline images). */
  attachmentIds: TaskAttachmentIdsSchema.optional(),
  /** A type of the ticket's home board; `null` clears it. */
  typeId: z.string().uuid().nullable().optional(),
  /** An open epic of the ticket's home board; `null` takes the ticket out of its epic. */
  parentTaskId: z.string().uuid().nullable().optional(),
} satisfies z.ZodRawShape

export type UpdateTicketField = keyof typeof updateTicketFields

export const UPDATE_TICKET_ALIASES = {
  parentTaskId: ['parentTicketId'],
} as const satisfies Partial<Record<UpdateTicketField, readonly string[]>>

export type UpdateTicketAlias = (typeof UPDATE_TICKET_ALIASES)[keyof typeof UPDATE_TICKET_ALIASES][number]
export type UpdateTicketWireField = UpdateTicketField | UpdateTicketAlias

export const updateTicketWireFields = {
  ...updateTicketFields,
  parentTicketId: updateTicketFields.parentTaskId,
} satisfies Record<UpdateTicketWireField, z.ZodTypeAny>

export type UpdateTicketFieldsInput = {
  title?: string
  purpose?: string | null
  detail?: string | null
  priority?: TaskPriority
  dueDate?: Date | null
  archivedAt?: Date | null
  storyPoints?: number | null
  fieldValues?: Record<string, unknown>
  labelIds?: readonly string[]
  attachmentIds?: readonly string[]
  typeId?: string | null
  parentTaskId?: string | null
}

const normalizeUpdateTicketAliases = <T extends Record<string, unknown>>(schema: z.ZodType<T>) =>
  schema
    .superRefine((value, context) => {
      const parentTaskId = value.parentTaskId
      const parentTicketId = value.parentTicketId
      if (parentTaskId !== undefined && parentTicketId !== undefined && parentTaskId !== parentTicketId) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['parentTicketId'],
          message: 'parentTicketId and parentTaskId name the same epic. Send one, or the same value for both.',
        })
      }
    })
    .transform((value): UpdateTicketFieldsInput => {
      const { parentTicketId, ...rest } = value
      const normalized: UpdateTicketFieldsInput = { ...(rest as UpdateTicketFieldsInput) }
      if (normalized.parentTaskId === undefined && parentTicketId !== undefined) {
        normalized.parentTaskId = parentTicketId as string | null
      }
      return normalized
    })

/**
 * Normalises wire aliases (`parentTicketId` → `parentTaskId`) and rejects
 * conflicting values when both are supplied.
 */
export const UpdateTicketFieldsInputSchema = normalizeUpdateTicketAliases(z.object(updateTicketWireFields))

export type UpdateTicketSurface = 'route' | 'builtin' | 'mcp'

type UpdateSurfaceDifference = {
  notOffered?: readonly UpdateTicketWireField[]
}

/**
 * Where a door intentionally omits fields offered on the HTTP PATCH route.
 * Both `builtin` and `mcp` have dedicated tools for archiving / adding attachments.
 */
export const UPDATE_TICKET_SURFACE_DIFFERENCES = {
  route: {},
  builtin: {
    notOffered: ['archivedAt', 'attachmentIds'],
  },
  mcp: {
    notOffered: ['archivedAt', 'attachmentIds'],
  },
} as const satisfies Record<UpdateTicketSurface, UpdateSurfaceDifference>

export const updateTicketTargetIdField = z.string().uuid()

/** Build the wire Zod shape offered by one surface, with its own descriptions. */
export const updateTicketFieldsFor = (
  surface: UpdateTicketSurface,
  descriptions: Partial<Record<UpdateTicketWireField, string>> = {},
): Record<string, z.ZodTypeAny> => {
  const difference: UpdateSurfaceDifference = UPDATE_TICKET_SURFACE_DIFFERENCES[surface]
  const notOffered = difference.notOffered ?? []
  const described = Object.keys(descriptions) as UpdateTicketWireField[]
  const invalid = described.find((name) => notOffered.includes(name))
  if (invalid) throw new Error(`${surface} does not offer ${invalid}, so it cannot describe it.`)
  return Object.fromEntries(Object.entries(updateTicketWireFields)
    .filter(([name]) => !notOffered.includes(name as UpdateTicketWireField))
    .map(([name, type]) => {
      const description = descriptions[name as UpdateTicketWireField]
      return [name, description === undefined ? type : type.describe(description)]
    }))
}

/**
 * Strict execution parser for one surface: rejects fields omitted from that
 * surface's wire contract (such as `archivedAt` / `attachmentIds` on `builtin`
 * and `mcp`) and applies shared alias conflict rejection + normalisation.
 */
export const updateTicketInputSchemaFor = (surface: UpdateTicketSurface) =>
  normalizeUpdateTicketAliases(z.object(updateTicketFieldsFor(surface)).strict())
