import { TableCardMessageMetadataSchema, type TableCardRef } from '@nessie/schemas'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { postPointerCard } from './pointer-card.js'

/**
 * The table card (docs/plans/2026-11-17-team-databases/access-and-agents.md →
 * "In the conversation"): after `table_create` or `table_view_save`, one
 * message carrying only `metadata.tableRef`, like the Outbox's request card.
 * The admin renders it from `GET /api/v1/tables/:tableId` for the viewer right
 * now, so its name and row count are never a snapshot.
 */
export const postTableCard = (
  context: BuiltinToolRuntimeContext,
  ref: TableCardRef,
  words: { table: string; view?: string },
): Promise<{ messageId: string } | null> => postPointerCard(context, {
  content: words.view
    ? `The view “${words.view}” of the table “${words.table}” is saved in Tables.`
    : `The table “${words.table}” is ready in Tables.`,
  metadata: TableCardMessageMetadataSchema.parse({ tableRef: ref }),
})
