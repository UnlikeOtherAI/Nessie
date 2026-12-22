import { z } from 'zod'

import { TaskAttachmentIdsSchema } from './task-attachments.js'
import { DependsOnTaskIdsSchema } from './task-dependencies.js'
import { TaskLabelIdsSchema } from './task-labels.js'
import { TaskPrioritySchema, type TaskPriority } from './task-records.js'

/**
 * Creating a ticket: the one input schema of the verb.
 *
 * Three doors take these arguments — `POST /api/v1/tasks`, the Personal
 * Assistant's `ticket_create` and the paired `nessie_task_create` — and each
 * spelled them out by hand (the builtin twice: the schema a model reads and the
 * one its handler parses). The four drifted. A field a schema had not spelled
 * was dropped without a word, so points, an epic or an assignee sent to the
 * wrong door made a ticket without them and said nothing; a cleared due date
 * reached the builtin as 1970; a blank title was stored by two doors and
 * refused by the third.
 *
 * Every door now parses `CreateTicketInputSchema` and offers a shape made from
 * it by `createTicketFieldsFor`. What stays per door is the wording of each
 * field and the differences in `CREATE_TICKET_SURFACE_DIFFERENCES`. The owning
 * command is `createProjectTask` in `@nessie/team-admin`, whose arguments are
 * this schema's output, so a field cannot parse here and be missing there.
 *
 * Not arguments of the verb on any door: custom field values and the column a
 * ticket starts in. Both are set once the ticket exists, through
 * `PATCH /api/v1/tasks/:taskId` and `POST /api/v1/tasks/:taskId/move`.
 */
export const createTicketFields = {
  /** The ticket's title, trimmed; blank is refused. */
  title: z.string().trim().min(1),
  purpose: z.string().optional(),
  /** The description, in Markdown. */
  detail: z.string().optional(),
  /** Absent is a ticket in no project, recorded in the caller's selected team. */
  projectId: z.string().uuid().optional(),
  /** The board the ticket lands on; absent is the project's default board. */
  boardId: z.string().uuid().optional(),
  /** An open epic of the board the ticket lands on; absent is in no epic. */
  parentTaskId: z.string().uuid().optional(),
  /** Tickets of the caller's team this one waits for. */
  dependsOnTaskIds: DependsOnTaskIdsSchema.optional(),
  /** A type of the board the ticket lands on; absent is no type. */
  typeId: z.string().uuid().optional(),
  /** The ticket's labels, each a label of the board it lands on. */
  labelIds: TaskLabelIdsSchema.optional(),
  priority: TaskPrioritySchema.optional(),
  /**
   * Any string JavaScript reads as a date. The command is given the instant.
   *
   * Null is no due date, read here and not in a caller: the ticket dialog
   * always sends the field, and a door whose transport parses the offered
   * shape first would otherwise reach `new Date(null)`, the epoch.
   */
  dueDate: z.preprocess((value) => (value === null ? undefined : value), z.coerce.date().optional()),
  assigneeUserId: z.string().uuid().optional(),
  assigneeAgentId: z.string().uuid().optional(),
  ownerUserId: z.string().uuid().optional(),
  /** A sprint of the project the ticket is in. An epic is in none. */
  iterationId: z.string().uuid().optional(),
  storyPoints: z.number().int().min(0).optional(),
  /** The caller's own uploads that nothing else holds yet, linked as the ticket is created. Others are skipped. */
  attachmentIds: TaskAttachmentIdsSchema.optional(),
} satisfies z.ZodRawShape

export type CreateTicketField = keyof typeof createTicketFields

/**
 * The intentional wire differences: for each field, the other names a caller
 * may send it under. Every door parses every name and offers each with the
 * field's own type. A name that is not a field or listed here is not an
 * argument.
 *
 * The Personal Assistant's ticket tools call a ticket a ticket (`ticketId`,
 * `parentTicketId`); the route and MCP name the column, `parentTaskId`.
 */
export const CREATE_TICKET_ALIASES = {
  parentTaskId: ['parentTicketId'],
} as const satisfies Partial<Record<CreateTicketField, readonly string[]>>

export type CreateTicketAlias = (typeof CREATE_TICKET_ALIASES)[keyof typeof CREATE_TICKET_ALIASES][number]
/** Every name an argument arrives under: a field's own, or one of its aliases. */
export type CreateTicketWireField = CreateTicketField | CreateTicketAlias

/** The wire shape every door offers before `CREATE_TICKET_SURFACE_DIFFERENCES` is applied. */
export const createTicketWireFields = {
  ...createTicketFields,
  parentTicketId: createTicketFields.parentTaskId,
} satisfies Record<CreateTicketWireField, z.ZodTypeAny>

/** What the command is given: one name per field, and a due date as an instant. */
export type CreateTicketInput = {
  title: string
  purpose?: string
  detail?: string
  projectId?: string
  boardId?: string
  parentTaskId?: string
  dependsOnTaskIds?: readonly string[]
  typeId?: string
  labelIds?: readonly string[]
  priority?: TaskPriority
  /** Null, or absent: no due date. */
  dueDate?: Date | null
  assigneeUserId?: string
  assigneeAgentId?: string
  ownerUserId?: string
  iterationId?: string
  storyPoints?: number
  attachmentIds?: readonly string[]
}

/**
 * What every door parses: the wire shape, resolved to the command's arguments.
 * An alias becomes its field; two names for one field that disagree are
 * refused. Throws a `ZodError` for anything that is not an argument.
 */
export const CreateTicketInputSchema = z.object(createTicketWireFields)
  .superRefine((value, context) => {
    const { parentTaskId, parentTicketId } = value
    if (parentTaskId !== undefined && parentTicketId !== undefined && parentTaskId !== parentTicketId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['parentTicketId'],
        message: 'parentTicketId and parentTaskId name the same epic. Send one, or the same value for both.',
      })
    }
  })
  .transform((value): CreateTicketInput => {
    const { parentTicketId, ...input } = value
    return {
      ...input,
      dueDate: value.dueDate ?? null,
      ...(input.parentTaskId === undefined && parentTicketId !== undefined ? { parentTaskId: parentTicketId } : {}),
    }
  })

export type CreateTicketSurface = 'route' | 'builtin' | 'mcp'

type SurfaceDifference = {
  /** Fields this door makes required. */
  required?: readonly CreateTicketWireField[]
  /** Fields this door does not offer; its schema still parses one that arrives. */
  notOffered?: readonly CreateTicketWireField[]
}

/**
 * Where a door genuinely differs from the one schema, each with its reason. A
 * door named nowhere here offers the whole wire shape. The parity test fails on
 * a field that is on one door only until it is declared here.
 */
export const CREATE_TICKET_SURFACE_DIFFERENCES = {
  route: {},
  builtin: {},
  mcp: {
    // A program has no conversation to take a project from, so it names one.
    required: ['projectId'],
    // MCP has no upload: nessie_task_attachment_add puts a file on a ticket
    // that already exists, so an id named here could only be one already
    // linked elsewhere.
    notOffered: ['attachmentIds'],
  },
} as const satisfies Record<CreateTicketSurface, SurfaceDifference>

/**
 * The fields a door offers its caller: the wire shape with that door's declared
 * differences. The MCP SDK turns it into the tool's JSON Schema; the builtin's
 * definition converts it.
 *
 * `descriptions` are the door's own words, by wire name. A description for a
 * name that is not an argument does not compile, and one for a field the door
 * does not offer throws when the door's schema is built.
 */
export const createTicketFieldsFor = (
  surface: CreateTicketSurface,
  descriptions: Partial<Record<CreateTicketWireField, string>> = {},
): Record<string, z.ZodTypeAny> => {
  const difference: SurfaceDifference = CREATE_TICKET_SURFACE_DIFFERENCES[surface]
  const notOffered = difference.notOffered ?? []
  const required = difference.required ?? []
  const described = Object.keys(descriptions) as CreateTicketWireField[]
  const undescribed = described.find((name) => notOffered.includes(name))
  if (undescribed) throw new Error(`${surface} does not offer ${undescribed}, so it cannot describe it.`)
  return Object.fromEntries(Object.entries(createTicketWireFields)
    .filter(([name]) => !notOffered.includes(name as CreateTicketWireField))
    .map(([name, type]) => {
      const wanted = required.includes(name as CreateTicketWireField)
      const field = wanted && type instanceof z.ZodOptional ? type.unwrap() : type
      const description = descriptions[name as CreateTicketWireField]
      return [name, description === undefined ? field : field.describe(description)]
    }))
}
