import { z } from 'zod'

import { ColumnCategorySchema } from './board-lifecycle.js'
import { AgentIdSchema, BoardColumnIdSchema, BoardIdSchema, ProjectIdSchema, UserIdSchema } from '@nessie/executor-protocol/ids'
import { NonEmptyStringSchema, TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

/**
 * Boards, their columns, and the filter that makes a board a *view* over its
 * project's task pool rather than a container of work. The task shape a board
 * read returns lives here too, because the server — not the client — decides
 * which column a task renders in (`resolveBoardPlacement`).
 */

/**
 * External states a column shows and, in `read_write`, writes back to. Empty
 * for an unbound column, which is every column until a source is attached.
 */
export const BoardColumnStateBindingSchema = z
  .object({
    sourceId: z.string().uuid(),
    externalStateId: NonEmptyStringSchema,
  })
  .strict()
export type BoardColumnStateBinding = z.infer<typeof BoardColumnStateBindingSchema>

export const BoardColumnStateBindingsSchema = BoardColumnStateBindingSchema.array()

/**
 * The whole filter vocabulary, deliberately closed. `.strict()` so an unknown
 * key is an error rather than a hook for a query builder nobody designed.
 */
export const BoardFilterSchema = z
  .object({
    // Required rather than defaulted: a filter is edited and sent as a whole
    // document, and a `.default()` here would make the schema's input and
    // output types diverge for every caller that parses a request body.
    // A stored `{}` (every board before a filter was ever set) fails this
    // parse and reads back as `DEFAULT_BOARD_FILTER`.
    sources: z.union([
      z.literal('all'),
      z.literal('native'),
      z.array(z.string().uuid()).min(1),
    ]),
    field: z
      .object({
        fieldId: z.string().uuid(),
        optionIds: z.array(NonEmptyStringSchema).min(1),
      })
      .strict()
      .optional(),
  })
  .strict()
export type BoardFilter = z.infer<typeof BoardFilterSchema>

export const DEFAULT_BOARD_FILTER: BoardFilter = { sources: 'all' }

/**
 * The name a project's first board is created with. "Main board" rather than
 * "Board", so the row does not read as a second copy of the "Boards" section
 * it sits under in the project sidebar.
 */
export const DEFAULT_BOARD_NAME = 'Main board'

export const BoardSystemNameKeySchema = z.enum(['main'])
export type BoardSystemNameKey = z.infer<typeof BoardSystemNameKeySchema>

export const BoardColumnSystemNameKeySchema = z.enum(['todo', 'in_progress', 'review', 'done'])
export type BoardColumnSystemNameKey = z.infer<typeof BoardColumnSystemNameKeySchema>

export const BoardIconEmojiSchema = z.string().trim().min(1).max(32)

export const BoardColumnRecordSchema = z.object({
  id: BoardColumnIdSchema,
  boardId: BoardIdSchema,
  name: NonEmptyStringSchema,
  iconEmoji: BoardIconEmojiSchema.nullable(),
  systemNameKey: BoardColumnSystemNameKeySchema.nullable(),
  category: ColumnCategorySchema,
  position: z.number().int(),
  stateBindings: BoardColumnStateBindingsSchema,
  sourceStateRetired: z.boolean().optional(),
})
export type BoardColumnRecord = z.infer<typeof BoardColumnRecordSchema>

/**
 * A board's own glyph in the Projects sidebar. Emoji only, and `null` for the
 * shared board icon every board wears by default — a board is a saved way of
 * looking at a project's work, so it decorates itself without the upload,
 * crop and attachment lifecycle a project avatar carries.
 */
export const BoardRecordSchema = z.object({
  managedSourceId: z.string().uuid().nullable().optional(),
  id: BoardIdSchema,
  projectId: ProjectIdSchema,
  name: NonEmptyStringSchema,
  systemNameKey: BoardSystemNameKeySchema.nullable(),
  iconEmoji: BoardIconEmojiSchema.nullable(),
  isDefault: z.boolean(),
  archivedAt: TimestampSchema.nullable().optional(),
  position: z.number().int(),
  filter: BoardFilterSchema,
  columns: BoardColumnRecordSchema.array(),
  /**
   * When the board was made. A team's starting set tells its boards apart by
   * age (`findTeamLists`), so a screen needs it from the same read. Optional so
   * a reply from an older replica, or a board snapshot cached by the previous
   * build, still parses.
   */
  createdAt: TimestampSchema.optional(),
})
export type BoardRecord = z.infer<typeof BoardRecordSchema>

// ─── Bodies ───────────────────────────────────────────────────────────────

export const CreateBoardBodySchema = z
  .object({
    name: NonEmptyStringSchema.max(120),
    /** Absent or `null` leaves the board on the shared board icon. */
    iconEmoji: BoardIconEmojiSchema.nullable().optional(),
    /** Start from this board's columns instead of the four defaults. */
    copyColumnsFromBoardId: z.string().uuid().optional(),
  })
  .strict()

export const UpdateBoardBodySchema = z
  .object({
    name: NonEmptyStringSchema.max(120).optional(),
    /** `null` clears it, back to the shared board icon. */
    iconEmoji: BoardIconEmojiSchema.nullable().optional(),
    filter: BoardFilterSchema.optional(),
    position: z.number().int().nonnegative().optional(),
    /** Only `true` is meaningful: a board is demoted by promoting another. */
    isDefault: z.literal(true).optional(),
  })
  .strict()

export const CreateBoardColumnBodySchema = z
  .object({
    name: NonEmptyStringSchema.max(80),
    iconEmoji: BoardIconEmojiSchema.nullable().optional(),
    category: ColumnCategorySchema,
    position: z.number().int().nonnegative().optional(),
    stateBindings: BoardColumnStateBindingsSchema.optional(),
  })
  .strict()

export const UpdateBoardColumnBodySchema = z
  .object({
    name: NonEmptyStringSchema.max(80).optional(),
    iconEmoji: BoardIconEmojiSchema.nullable().optional(),
    category: ColumnCategorySchema.optional(),
    position: z.number().int().nonnegative().optional(),
    stateBindings: BoardColumnStateBindingsSchema.optional(),
  })
  .strict()

/**
 * The board read is capped rather than paginated: a board renders cards, and a
 * person scanning one is not paging through thousands. The cap is visible in
 * the response so the surface can say so instead of quietly lying.
 */
export const BOARD_TASK_LIMIT = 500

/**
 * A board watcher: exactly one of `userId` / `agentId`, mirroring the CHECK on
 * the row. A union rather than two optional fields, so a caller cannot express
 * "both" or "neither" and have the server discover it.
 */
export const BoardWatcherSchema = z.union([
  z.object({ kind: z.literal('user'), id: UserIdSchema }),
  z.object({ kind: z.literal('agent'), id: AgentIdSchema }),
])
export type BoardWatcher = z.infer<typeof BoardWatcherSchema>

export const BoardWatcherRecordSchema = z.object({
  id: z.string().uuid(),
  boardId: z.string().uuid(),
  kind: z.enum(['user', 'agent']),
  /** The user or agent id, whichever `kind` names. */
  recipientId: z.string().uuid(),
  /** For the chip, so the list renders without a second round trip. */
  displayName: z.string().nullable(),
  addedByUserId: UserIdSchema,
  createdAt: TimestampSchema,
})
export type BoardWatcherRecord = z.infer<typeof BoardWatcherRecordSchema>

/**
 * The whole list, replaced at once. A watcher list is short and edited as a
 * document — sending a diff would mean two orderings of the same edit and a
 * merge nobody asked for.
 */
export const SetBoardWatchersBodySchema = z.object({
  watchers: BoardWatcherSchema.array().max(50),
})
export type SetBoardWatchersBody = z.infer<typeof SetBoardWatchersBodySchema>

/** No implicit ticket disposition: old DELETE callers fail closed. */
export const RemoveBoardBodySchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('delete'),
    confirmed: z.literal(true),
    newDefaultBoardId: z.string().uuid().optional(),
  }).strict(),
  z.object({
    action: z.literal('archive'),
    newDefaultBoardId: z.string().uuid().optional(),
  }).strict(),
  z.object({
    action: z.literal('move'),
    targetBoardId: z.string().uuid(),
    newDefaultBoardId: z.string().uuid().optional(),
  }).strict(),
])
export type RemoveBoardBody = z.infer<typeof RemoveBoardBodySchema>
export const BoardListQuerySchema = z.object({
  archived: z.enum(['true', 'false']).optional(),
}).strict()
export const BoardRouteParamsSchema = z.object({
  projectId: z.string().uuid(),
  boardId: z.string().uuid(),
})

/** A chosen column emoji travels with its name in every human or agent read. */
export const boardColumnDisplayName = (column: { name: string; iconEmoji?: string | null }): string =>
  column.iconEmoji ? `${column.iconEmoji} ${column.name}` : column.name
