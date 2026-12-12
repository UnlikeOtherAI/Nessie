import { z } from 'zod'

// The two Tables shapes every screen handles without opening the section: the
// realtime hint and the pointer a conversation card carries. They are kept
// apart from `api.ts` so the admin's start-up script, which parses realtime
// events and message metadata, carries these and nothing else of Tables.
// docs/standards/build-and-release.md → "Hosted admin delivery and the bundle budget"

/**
 * `table.changed` on the team scope, after a write commits. It carries no
 * content: an open grid refetches what it shows. A hint only — a lost one
 * costs a stale screen until the next focus.
 */
export const TABLE_CHANGED_EVENT = 'table.changed'
export const TableChangedPayloadSchema = z.object({
  tableId: z.string().uuid(),
  seq: z.number().int().positive(),
}).strict()
export type TableChangedPayload = z.infer<typeof TableChangedPayloadSchema>

/**
 * `metadata.tableRef` on a conversation message: a pointer the server writes,
 * rendered for the viewer now. `projectId` when the table is limited to a
 * project, so a viewer who may not read it is told which project it is for.
 */
export const TableCardRefSchema = z.object({
  tableId: z.string().uuid(),
  viewId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
}).strict()
export type TableCardRef = z.infer<typeof TableCardRefSchema>

/** The table card: a message whose metadata is only the pointer. Written by the server, never by a model. */
export const TableCardMessageMetadataSchema = z.object({ tableRef: TableCardRefSchema }).strict()
export type TableCardMessageMetadata = z.infer<typeof TableCardMessageMetadataSchema>

/** The pointer a message carries, or null when it carries none or a malformed one. */
export const readTableCardRef = (metadata: unknown): TableCardRef | null => {
  const parsed = TableCardRefSchema.safeParse((metadata as { tableRef?: unknown } | null | undefined)?.tableRef)
  return parsed.success ? parsed.data : null
}
