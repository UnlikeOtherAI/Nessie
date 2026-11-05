import { z } from 'zod'

import { LabelColorSchema } from './task-labels.js'
import { NonEmptyStringSchema } from '@nessie/executor-protocol/schema-primitives'

/**
 * Ticket types: what a ticket is on its board — Bug, Feature, Epic, or
 * whatever the board calls its own (docs/standards/ticket-types-and-epics.md).
 * A type belongs to one board, exactly as a label does: unique there by
 * normalised name (`normalizeLabelName`), and a ticket's type is its home
 * board's. The same name on two boards is two types.
 *
 * `role` is the only part the platform acts on: an `epic` ticket may hold
 * other tickets. It is fixed when the type is made — the update body has no
 * `role` key, so a change is refused as an unknown key, the precedent of a
 * custom field's `type`.
 */

export const TASK_TYPE_ROLES = ['standard', 'epic'] as const
export const TaskTypeRoleSchema = z.enum(TASK_TYPE_ROLES)
export type TaskTypeRole = z.infer<typeof TaskTypeRoleSchema>

/** A seeded type's stable identity, translated for each viewer until renamed. */
export const TASK_TYPE_SYSTEM_KEYS = ['bug', 'feature', 'epic'] as const
export const TaskTypeSystemKeySchema = z.enum(TASK_TYPE_SYSTEM_KEYS)
export type TaskTypeSystemKey = z.infer<typeof TaskTypeSystemKeySchema>

/**
 * The closed set of marks a type may wear. They are meanings, not drawings:
 * the admin maps each one to a drawing in its icon library, in one exhaustive
 * table, so a meaning survives a change of drawing and this package never
 * names a drawing.
 */
export const TASK_TYPE_ICONS = [
  'bug',
  'feature',
  'epic',
  'task',
  'story',
  'chore',
  'improvement',
  'question',
  'risk',
  'research',
  'design',
  'release',
] as const
export const TaskTypeIconSchema = z.enum(TASK_TYPE_ICONS)
export type TaskTypeIcon = z.infer<typeof TaskTypeIconSchema>

export const TASK_TYPE_NAME_MAX_CHARS = 40
/** A name a person or an agent gives a type. */
export const TaskTypeNameSchema = NonEmptyStringSchema.max(TASK_TYPE_NAME_MAX_CHARS)

/**
 * What a ticket record carries. The name is read back without the input
 * ceiling: a type that followed a ticket from another board may carry that
 * board's name as a suffix (`rehomeTaskType`), and a read must never refuse
 * a row the writer made.
 */
export const TaskTypeSummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  /** Set while a seeded type keeps its built-in name; the admin translates it. */
  systemNameKey: TaskTypeSystemKeySchema.nullable(),
  role: TaskTypeRoleSchema,
  color: LabelColorSchema,
  icon: TaskTypeIconSchema,
})
export type TaskTypeSummary = z.infer<typeof TaskTypeSummarySchema>

/** The settings read: a board's types in order, each with how many tickets carry it. */
export const TaskTypeRecordSchema = TaskTypeSummarySchema.extend({
  /** The board the type belongs to; its name is unique on that board. */
  boardId: z.string().uuid(),
  position: z.number().int().nonnegative(),
  taskCount: z.number().int().nonnegative(),
  /**
   * The settings read, of an epic type: how many of its epics hold tickets.
   * Only another epic type can replace it for those (H6), so the delete
   * dialog offers nothing else while any do.
   */
  epicsHoldingTickets: z.number().int().nonnegative().optional(),
})
export type TaskTypeRecord = z.infer<typeof TaskTypeRecordSchema>

/**
 * A new type. `role` is what it is — a standard ticket, or an epic that can
 * hold other tickets — and it is chosen here, once: absent is `standard`, and
 * no update can change it.
 */
export const CreateTaskTypeBodySchema = z
  .object({
    name: TaskTypeNameSchema,
    role: TaskTypeRoleSchema.optional(),
    color: LabelColorSchema.optional(),
    icon: TaskTypeIconSchema,
  })
  .strict()
export type CreateTaskTypeBody = z.infer<typeof CreateTaskTypeBodySchema>

/** Rename, recolour, re-mark or reorder. No `role`: it never changes. */
export const UpdateTaskTypeBodySchema = z
  .object({
    name: TaskTypeNameSchema.optional(),
    color: LabelColorSchema.optional(),
    icon: TaskTypeIconSchema.optional(),
    position: z.number().int().nonnegative().optional(),
  })
  .strict()
export type UpdateTaskTypeBody = z.infer<typeof UpdateTaskTypeBodySchema>

/**
 * Deleting a type re-points its tickets first, to another type of the same
 * board or to none. The choice is required, never defaulted: `null` is a
 * decision, an absent key is not.
 */
export const DeleteTaskTypeBodySchema = z
  .object({
    replacementTypeId: z.string().uuid().nullable(),
  })
  .strict()
export type DeleteTaskTypeBody = z.infer<typeof DeleteTaskTypeBodySchema>

/**
 * Every refusal a type write can answer, worded by the client beside the
 * field it names — never shown as a code.
 */
export const TASK_TYPE_ERROR_CODES = [
  'TYPE_NAME_TAKEN',
  'TYPE_NOT_FOUND',
  'TYPE_NOT_ON_BOARD',
  'TYPE_REPLACEMENT_INVALID',
] as const
export type TaskTypeErrorCode = (typeof TASK_TYPE_ERROR_CODES)[number]
