import { TABLE_CHANGED_EVENT, TableChangedPayloadSchema, type WsScope } from '@nessie/schemas'
import { teamScope } from '@nessie/team-admin'

// `table.changed` `{ tableId, seq }` on the team scope, after a write commits.
// It carries no content: an open grid refetches what it shows, and that read
// is the access check. A hint only — the write is in the team's database and
// the notification in the main one, so a lost one costs a stale screen until
// the next focus, never data.
//
// Inert to the previous build: it travels through `publishWs` in the existing
// `{ kind: 'ws', eventId, message, scopes }` envelope with a populated team
// scope, which every older listener reads without throwing; an older admin
// drops an event its `WsServerMessageSchema` does not know.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "API"

/** Publish after a successful write; nothing when the write changed nothing (`seq` null). */
export const publishTableChanged = async (
  hub: { publishWs: (scopes: WsScope[], input: { event: string; data: unknown }) => Promise<unknown> },
  scope: { organizationId: string; teamId: string },
  change: { tableId: string; seq: number | null },
): Promise<void> => {
  if (change.seq === null) return
  await hub.publishWs([teamScope(scope.organizationId, scope.teamId)], {
    event: TABLE_CHANGED_EVENT,
    data: TableChangedPayloadSchema.parse({ tableId: change.tableId, seq: change.seq }),
  })
}
