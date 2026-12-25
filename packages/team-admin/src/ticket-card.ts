import { Prisma, type PrismaClient } from '@prisma/client'
import { buildEntityPath, TaskTypeSummarySchema, ticketKey, type EntityCard } from '@nessie/schemas'

import { providerName } from './board-source-assignee-writeback.js'
import { uuidList } from './ticket-search-match.js'

/**
 * The one ticket card: what search and every "related" group draw for a
 * ticket (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md §2). The
 * select and the card are written once, so a ticket reads the same wherever it
 * appears.
 *
 * `ticketCardRows` takes the `WHERE` of its caller and adds none: admission is
 * the caller's, decided inside the read that chose these tickets. Never call it
 * with ids that were not admitted.
 */

const TITLE_MAX = 300

export type TicketCardRow = {
  id: string
  title: string | null
  purpose: string | null
  detail: string | null
  status: string
  updated_at: Date
  project_id: string
  project_name: string
  project_abbreviation: string
  number: number | null
  board_name: string | null
  board_is_default: boolean | null
  type_id: string | null
  type_name: string | null
  type_system_name_key: string | null
  type_role: string | null
  type_color: string | null
  type_icon: string | null
  external_key: string | null
  provider: string | null
  field_values: unknown
}

/** The ticket rows, joined to everything a card names, under the caller's admitted `where` on `t`. */
export const ticketCardRows = (prisma: Pick<PrismaClient, '$queryRaw'>, where: Prisma.Sql): Promise<TicketCardRow[]> =>
  prisma.$queryRaw<TicketCardRow[]>(Prisma.sql`
    SELECT t.id, t.title, t.purpose, t.detail, t.status::text AS status, t.updated_at, t.project_id,
           p.name AS project_name, p.abbreviation AS project_abbreviation, t.number, b.name AS board_name, b.is_default AS board_is_default,
           tt.id AS type_id, tt.name AS type_name, tt.system_name_key::text AS type_system_name_key,
           tt.role::text AS type_role, tt.color AS type_color, tt.icon AS type_icon, tel.external_key,
           bs.provider::text AS provider, t.field_values
    FROM tasks t
    JOIN projects p ON p.id = t.project_id
    LEFT JOIN boards b ON b.id = t.board_id
    LEFT JOIN task_types tt ON tt.id = t.type_id
    LEFT JOIN task_external_links tel ON tel.task_id = t.id
    LEFT JOIN board_sources bs ON bs.id = tel.source_id
    WHERE ${where}`)

/** Cards for tickets an owner's admitted read just chose, in the order given; a ticket gone since is absent. */
export const admittedTicketCards = async (
  prisma: Pick<PrismaClient, '$queryRaw'>, ids: readonly string[],
): Promise<EntityCard<'ticket'>[]> => {
  if (ids.length === 0) return []
  const rows = await ticketCardRows(prisma, Prisma.sql`t.id IN (${uuidList(ids)})`)
  const byId = new Map(rows.map((row) => [row.id, ticketCardOf(row)]))
  return ids.flatMap((id) => byId.get(id) ?? [])
}

export const ticketCardOf = (row: TicketCardRow): EntityCard<'ticket'> => {
  const taskType = row.type_id ? TaskTypeSummarySchema.safeParse({
    id: row.type_id, name: row.type_name, systemNameKey: row.type_system_name_key, role: row.type_role,
    color: row.type_color, icon: row.type_icon,
  }) : null
  const board = row.board_name && row.board_is_default === false ? ` · ${row.board_name}` : ''
  // A mirrored ticket says where it comes from, as its card on the board does.
  const source = row.external_key && row.provider ? ` · ${providerName(row.provider)} ${row.external_key}` : ''
  const key = ticketKey(row.project_abbreviation, row.number)
  return {
    ref: { kind: 'ticket', id: row.id },
    title: (row.title ?? '').slice(0, TITLE_MAX),
    context: `${key ? `${key} · ` : ''}${row.project_name}${board}${source}`.slice(0, TITLE_MAX),
    state: row.status,
    updatedAt: row.updated_at.toISOString(),
    destination: buildEntityPath('ticket', { id: row.id, projectId: row.project_id }),
    visual: taskType?.success ? { type: 'ticket_type', taskType: taskType.data } : null,
  }
}
